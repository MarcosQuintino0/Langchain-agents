"""Workspace validation before any agent receives source context."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import re
import shutil
import subprocess
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from qa_agents.artifacts import SkillSnapshotManager, sha256_file
from qa_agents.exceptions import ConfigurationError, SecurityViolation
from qa_agents.tools.security import secure_tree_hash

_VERSION = re.compile(r"\b(\d+\.\d+\.\d+)\b")
_BASE_URL_KEY = re.compile(r"(?i)(?:\bbaseUrl\b|['\"]baseUrl['\"])\s*:")
_BASE_URL_LITERAL = re.compile(
    r"(?ix)(?:\bbaseUrl\b|['\"]baseUrl['\"])\s*:\s*"
    r'(?:"(?P<double>(?:\\.|[^"\\])*)"|\'(?P<single>(?:\\.|[^\'\\])*)\')'
    r"(?=\s*[,}])"
)
_DYNAMIC_BASE_URL = "[dynamic-base-url]"
_CYPRESS_CONFIG_NAMES = (
    "cypress.config.js",
    "cypress.config.cjs",
    "cypress.config.mjs",
    "cypress.config.ts",
    "cypress.json",
)


def run_preflight(
    state: dict[str, Any],
    *,
    snapshot_manager: SkillSnapshotManager,
    explicit_skills: Path | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    workspace = _safe_root(Path(state["workspace_path"]), "workspace")
    backend = _safe_root(Path(state["backend_path"]), "backend")
    cypress = _safe_root(Path(state["cypress_path"]), "cypress")
    run_dir = Path(state["run_dir"]).resolve()
    if not run_dir.is_relative_to(workspace / ".agents" / "state" / "qa-api-agents"):
        raise SecurityViolation("Run state must stay under workspace/.agents/state/qa-api-agents")
    if backend == cypress or backend.is_relative_to(cypress):
        raise SecurityViolation("Backend and writable Cypress roots must be separate")
    run_dir.mkdir(parents=True, exist_ok=True)

    target_fingerprint = execution_target_fingerprint(cypress)
    issue = execution_target_issue(cypress) if state.get("condition", "run") == "run" else None
    if issue is None and (workspace / ".git").exists():
        for relative in (".env", ".agents/state/qa-api-agents"):
            if not _git_ignored(workspace, relative):
                issue = {
                    "kind": "state_not_ignored",
                    "path": relative,
                    "message": f"{relative} must be ignored before a run can continue",
                }
                break

    snapshot, skill_hash = snapshot_manager.create(workspace, run_dir, explicit=explicit_skills)
    graphify_manifest = snapshot / "skills" / "graphify" / "manifest.json"
    manifest = json.loads(graphify_manifest.read_text(encoding="utf-8"))
    expected_graphify = str(manifest["version"])
    actual_graphify = _graphify_version()
    if issue is None and actual_graphify != expected_graphify:
        issue = {
            "kind": "graphify_version",
            "message": (
                f"Graphify {expected_graphify} is required; active version is {actual_graphify or 'missing'}"
            ),
        }
    backend_hash = secure_tree_hash(backend)
    update = {
        "workspace_path": str(workspace),
        "backend_path": str(backend),
        "cypress_path": str(cypress),
        "skill_snapshot_path": str(snapshot),
        "skill_hash": skill_hash,
        "backend_hash": backend_hash,
        "graphify_lock_hash": _graphify_lock_hash(workspace),
        "execution_target_fingerprint": target_fingerprint,
        "status": "preflight_ready" if issue is None else "human_input_required",
        "events": [{"phase": "preflight", "status": "ready" if issue is None else "interrupted"}],
    }
    return update, issue


def _safe_root(path: Path, label: str) -> Path:
    if any(part.lower() == "vault" or "private-vault" in part.lower() for part in path.parts):
        raise SecurityViolation(f"{label} path refers to a forbidden vault")
    try:
        resolved = path.resolve(strict=True)
    except FileNotFoundError as error:
        raise ConfigurationError(f"{label} does not exist: {path}") from error
    if not resolved.is_dir():
        raise ConfigurationError(f"{label} is not a directory: {path}")
    return resolved


def execution_target_fingerprint(cypress: Path) -> str:
    """Hash the effective URL source without persisting credentials, query data, or fragments."""

    source, values = _execution_target_values(cypress)
    payload = json.dumps(
        {
            "source": source,
            "url_hashes": [hashlib.sha256(value.encode()).hexdigest() for value in values],
            "config_hashes": _execution_config_hashes(cypress),
            "cypress_environment_hashes": {
                key.upper(): hashlib.sha256(value.encode()).hexdigest()
                for key, value in sorted(os.environ.items(), key=lambda item: item[0].upper())
                if key.upper().startswith("CYPRESS_")
            },
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def execution_target_issue(cypress: Path) -> dict[str, Any] | None:
    """Require explicit confirmation for unknown or any non-loopback execution target."""

    source, values = _execution_target_values(cypress)
    if len(values) != 1:
        return {
            "kind": "execution_target_unknown",
            "message": "Cypress execution target is missing or ambiguous and requires explicit confirmation",
            "allowed_actions": ["confirm_non_production", "stop"],
            "target_fingerprint": execution_target_fingerprint(cypress),
        }
    parsed = urlsplit(values[0])
    hostname = (parsed.hostname or "").casefold()
    if parsed.scheme not in {"http", "https"} or not hostname:
        return {
            "kind": "execution_target_unknown",
            "message": "Cypress execution target is not a concrete HTTP(S) URL",
            "allowed_actions": ["confirm_non_production", "stop"],
            "target_fingerprint": execution_target_fingerprint(cypress),
        }
    loopback = hostname == "localhost" or hostname.endswith(".localhost")
    if not loopback:
        try:
            loopback = ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            loopback = False
    if not loopback:
        return {
            "kind": "possible_production",
            "message": (
                "A non-loopback Cypress target requires explicit confirmation of environment and tenant"
            ),
            "allowed_actions": ["confirm_non_production", "stop"],
            "target": sanitize_execution_url(values[0]),
            "target_source": source,
            "target_fingerprint": execution_target_fingerprint(cypress),
        }
    return None


def sanitize_execution_url(value: str) -> str:
    """Return only scheme, host, and port from an execution URL."""

    try:
        parsed = urlsplit(value)
        hostname = parsed.hostname
        if parsed.scheme not in {"http", "https"} or not hostname:
            return "[invalid-url]"
        display_host = f"[{hostname}]" if ":" in hostname else hostname
        port = f":{parsed.port}" if parsed.port is not None else ""
        return f"{parsed.scheme}://{display_host}{port}"
    except ValueError:
        return "[invalid-url]"


def _execution_target_values(cypress: Path) -> tuple[str, list[str]]:
    environment = os.getenv("CYPRESS_BASE_URL", "").strip()
    if environment:
        return "environment", [environment]
    values: list[str] = []
    for name in _CYPRESS_CONFIG_NAMES:
        path = cypress / name
        if not path.is_file() or path.is_symlink() or path.is_junction():
            continue
        try:
            text = path.read_text(encoding="utf-8")
        except (OSError, UnicodeError):
            continue
        if name == "cypress.json":
            try:
                payload = json.loads(text)
            except json.JSONDecodeError:
                continue
            value = payload.get("baseUrl") if isinstance(payload, dict) else None
            if isinstance(value, str) and value.strip():
                values.append(value.strip())
            continue
        uncommented = _strip_javascript_comments(text)
        literal_matches = list(_BASE_URL_LITERAL.finditer(uncommented))
        for match in literal_matches:
            value = match.group("double") if match.group("double") is not None else match.group("single")
            if value is not None and value.strip():
                values.append(value.strip())
        if len(list(_BASE_URL_KEY.finditer(uncommented))) != len(literal_matches):
            values.append(_DYNAMIC_BASE_URL)
    return "cypress_config", sorted(set(value for value in values if value))


def _execution_config_hashes(cypress: Path) -> dict[str, str]:
    """Fingerprint target-bearing files without retaining their possibly sensitive contents."""

    result: dict[str, str] = {}
    for name in _CYPRESS_CONFIG_NAMES:
        path = cypress / name
        if not path.is_file() or path.is_symlink() or path.is_junction():
            continue
        try:
            result[name] = sha256_file(path)
        except OSError:
            result[name] = "unreadable"
    return result


def _strip_javascript_comments(text: str) -> str:
    """Remove JS comments while preserving strings and line positions for conservative parsing."""

    output: list[str] = []
    index = 0
    quote: str | None = None
    escaped = False
    while index < len(text):
        character = text[index]
        following = text[index + 1] if index + 1 < len(text) else ""
        if quote is not None:
            output.append(character)
            if escaped:
                escaped = False
            elif character == "\\":
                escaped = True
            elif character == quote:
                quote = None
            index += 1
            continue
        if character in {"'", '"', "`"}:
            quote = character
            output.append(character)
            index += 1
            continue
        if character == "/" and following == "/":
            output.extend((" ", " "))
            index += 2
            while index < len(text) and text[index] not in {"\r", "\n"}:
                output.append(" ")
                index += 1
            continue
        if character == "/" and following == "*":
            output.extend((" ", " "))
            index += 2
            while index < len(text):
                if index + 1 < len(text) and text[index : index + 2] == "*/":
                    output.extend((" ", " "))
                    index += 2
                    break
                output.append(text[index] if text[index] in {"\r", "\n"} else " ")
                index += 1
            continue
        output.append(character)
        index += 1
    return "".join(output)


def _git_ignored(workspace: Path, relative: str) -> bool:
    git = shutil.which("git")
    if git is None:
        return False
    completed = subprocess.run(  # noqa: S603
        [git, "check-ignore", "-q", "--", relative],
        cwd=workspace,
        capture_output=True,
        check=False,
        shell=False,
    )
    return completed.returncode == 0


def _graphify_version() -> str | None:
    executable = shutil.which("graphify")
    if executable is None:
        return None
    completed = subprocess.run(  # noqa: S603
        [executable, "--version"], capture_output=True, text=True, check=False, shell=False
    )
    match = _VERSION.search(f"{completed.stdout}\n{completed.stderr}")
    return match.group(1) if match and completed.returncode == 0 else None


def _graphify_lock_hash(workspace: Path) -> str | None:
    path = workspace / ".agents" / "state" / "qa-api" / "backend-graph.lock.json"
    return sha256_file(path) if path.is_file() else None
