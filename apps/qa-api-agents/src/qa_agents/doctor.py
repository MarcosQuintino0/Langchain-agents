"""Offline-first environment diagnostics used by the CLI and install scripts."""

from __future__ import annotations

import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from qa_agents.config import AppConfig
from qa_agents.models import OpenRouterConfig, build_openrouter_model
from qa_agents.path_safety import reject_sensitive_path


def run_doctor(config: AppConfig, *, workspace: Path | None = None, online: bool = False) -> dict[str, Any]:
    checks: list[dict[str, Any]] = []
    checks.append(_version_check("python", [sys.executable, "--version"], minimum=(3, 12)))
    checks.append(_version_check("uv", ["uv", "--version"], minimum=(0, 6)))
    checks.append(_version_check("node", ["node", "--version"], minimum=(20, 19)))
    checks.append(_version_check("git", ["git", "--version"], minimum=(2, 30)))
    graphify = _version_check("graphify", ["graphify", "--version"], exact="0.9.26")
    checks.append(graphify)

    development_skills = config.project_root.parents[1] / "skills"
    skill_root = next(
        (
            candidate
            for candidate in (
                workspace / ".agents" / "skills" if workspace else None,
                development_skills if config.resource_override is not None else None,
            )
            if candidate is not None
            and all((candidate / name / "SKILL.md").is_file() for name in ("qa-api", "graphify"))
        ),
        None,
    )
    if skill_root is None:
        checks.append(_skipped("skills", "provide workspace .agents/skills or --skills when running"))
        checks.append(_skipped("graphify_manifest", "skills are external runtime inputs"))
    else:
        checks.append(_check("skills", True, {"root": str(skill_root)}))
    manifest_path = skill_root / "graphify" / "manifest.json" if skill_root is not None else None
    lock_ok = False
    if manifest_path is not None and manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            lock_ok = manifest.get("version") == "0.9.26" and manifest.get("pythonPackage") == "graphifyy"
        except json.JSONDecodeError:
            pass
    if manifest_path is not None:
        checks.append(_check("graphify_manifest", lock_ok, {"path": str(manifest_path)}))
    checks.append(
        _check("uv_lock", (config.project_root / "uv.lock").is_file())
        if config.resource_override is not None
        else _skipped("uv_lock", "installed wheel does not require a source lockfile")
    )
    checks.append(_sqlite_check())
    checks.append(_writable_check(config.state_root))
    if config.resource_override is not None:
        checks.append(_git_ignore_check(config.project_root, ".qa-agents/.env", "env_ignored"))
        checks.append(_git_ignore_check(config.project_root, ".qa-agents", "local_state_ignored"))
    else:
        checks.append(_skipped("env_ignored", "credentials live outside the installed package"))
        checks.append(_skipped("local_state_ignored", "state lives outside the installed package"))

    if workspace is not None:
        reject_sensitive_path(workspace)
        workspace = workspace.resolve(strict=True)
        reject_sensitive_path(workspace)
        checks.append(_git_ignore_check(workspace, ".agents/state/qa-api-agents", "run_state_ignored"))
        cypress_package = next(
            (
                path
                for path in (workspace / "package.json", workspace / "cypress" / "package.json")
                if path.is_file()
            ),
            None,
        )
        cypress_ok = False
        if cypress_package:
            try:
                package = json.loads(cypress_package.read_text(encoding="utf-8"))
                dependencies = {**package.get("dependencies", {}), **package.get("devDependencies", {})}
                cypress_ok = "cypress" in dependencies
            except (json.JSONDecodeError, TypeError):
                pass
        checks.append(
            _check("cypress", cypress_ok, {"package": str(cypress_package) if cypress_package else None})
        )

    if online:
        checks.append(_online_check(config))
    else:
        checks.append({"name": "openrouter", "status": "skipped", "details": {"reason": "use --online"}})
    return {"healthy": all(item["status"] in {"pass", "skipped"} for item in checks), "checks": checks}


def _check(name: str, passed: bool, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"name": name, "status": "pass" if passed else "fail", "details": details or {}}


def _skipped(name: str, reason: str) -> dict[str, Any]:
    return {"name": name, "status": "skipped", "details": {"reason": reason}}


def _version_check(
    name: str,
    argv: list[str],
    *,
    minimum: tuple[int, int] | None = None,
    exact: str | None = None,
) -> dict[str, Any]:
    executable = _resolve_executable(argv[0])
    if executable is None:
        return _check(name, False, {"reason": "missing"})
    completed = subprocess.run(  # noqa: S603
        [str(executable), *argv[1:]], capture_output=True, text=True, check=False, shell=False
    )
    output = f"{completed.stdout} {completed.stderr}".strip()
    import re

    match = re.search(r"(\d+)\.(\d+)(?:\.(\d+))?", output)
    version = match.group(0) if match else None
    passed = completed.returncode == 0 and version is not None
    if passed and exact is not None:
        passed = version == exact
    if passed and minimum is not None and match:
        passed = (int(match.group(1)), int(match.group(2))) >= minimum
    return _check(name, passed, {"version": version, "executable": str(executable)})


def _resolve_executable(command: str) -> str | None:
    """Prefer console scripts installed beside the active Python interpreter."""

    if Path(command).is_absolute():
        return command
    environment_scripts = Path(sys.executable).parent
    local = shutil.which(command, path=str(environment_scripts))
    return local or shutil.which(command)


def _sqlite_check() -> dict[str, Any]:
    try:
        with tempfile.TemporaryDirectory(prefix="qa-agents-doctor-") as directory:
            path = Path(directory) / "doctor.sqlite"
            connection = sqlite3.connect(path)
            try:
                connection.execute("CREATE TABLE checkup (value INTEGER NOT NULL)")
                connection.execute("INSERT INTO checkup VALUES (1)")
                value = connection.execute("SELECT value FROM checkup").fetchone()
                connection.commit()
            finally:
                connection.close()
        return _check("sqlite_checkpointer", value == (1,))
    except (OSError, sqlite3.Error) as error:
        return _check("sqlite_checkpointer", False, {"error": type(error).__name__})


def _writable_check(path: Path) -> dict[str, Any]:
    try:
        path.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=path, prefix="doctor-", delete=True):
            pass
        return _check("local_permissions", True, {"path": str(path)})
    except OSError as error:
        return _check("local_permissions", False, {"path": str(path), "error": type(error).__name__})


def _git_ignore_check(root: Path, relative: str, name: str) -> dict[str, Any]:
    git = shutil.which("git")
    if git is None:
        return _check(name, False, {"path": relative, "reason": "git missing"})
    completed = subprocess.run(  # noqa: S603
        [git, "check-ignore", "-q", "--", relative],
        cwd=root,
        capture_output=True,
        check=False,
        shell=False,
    )
    return _check(name, completed.returncode == 0, {"path": relative})


def _online_check(config: AppConfig) -> dict[str, Any]:
    try:
        role = config.role("discovery")
        model = build_openrouter_model(
            OpenRouterConfig(
                model=role.model,
                api_key=config.openrouter.credential,
                base_url=config.openrouter.api_base,
                reasoning_effort="high",
                max_tokens=8,
                app_title=config.openrouter.app_title,
                app_url=config.openrouter.app_url or None,
                provider_only=tuple(config.openrouter.provider_only),
                require_parameters=config.openrouter.require_parameters,
                data_collection=config.openrouter.data_collection,
                zdr=config.openrouter.zdr,
            )
        )
        response = model.invoke("Reply only with ok.")
        return _check("openrouter", bool(str(response.content).strip()), {"model": role.model})
    except Exception as error:
        return _check("openrouter", False, {"error": type(error).__name__, "message": str(error)[:300]})
