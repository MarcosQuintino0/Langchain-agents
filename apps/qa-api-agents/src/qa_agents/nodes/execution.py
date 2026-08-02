"""Deterministic formatting, static gates, and real Cypress execution."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
from urllib.parse import parse_qsl, unquote, urlsplit

from qa_agents.artifacts import sha256_file
from qa_agents.config import LimitsConfig
from qa_agents.logging import sanitize_text
from qa_agents.nodes.preflight import sanitize_execution_url
from qa_agents.schemas.execution import (
    CommandResult,
    CypressExecutionReport,
    ExecutionScope,
    StaticValidationReport,
)
from qa_agents.tools.filesystem import path_is_owned
from qa_agents.tools.security import secure_tree_hash, secure_tree_inventory

_FORBIDDEN = {
    "focused test (.only)": re.compile(r"\.(?:only)\s*\("),
    "skipped test (.skip)": re.compile(r"\.(?:skip)\s*\("),
    "fixed wait": re.compile(r"\bcy\.wait\s*\(\s*\d+\s*\)"),
    "empty test": re.compile(r"\bit\s*\(\s*['\"][^'\"]*['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)"),
    "Cypress process execution": re.compile(r"\bcy\.exec\s*\("),
    "Cypress Node task bridge": re.compile(r"\bcy\.task\s*\("),
    "Cypress filesystem access": re.compile(r"\bcy\.(?:readFile|writeFile)\s*\("),
    "Node child process": re.compile(r"(?i)(?:node:)?child_process|\b(?:execFile|spawn|fork)Sync\s*\("),
    "Node filesystem module": re.compile(
        r"(?i)(?:from\s*['\"](?:node:)?fs(?:/promises)?['\"]|"
        r"require\s*\(\s*['\"](?:node:)?fs|import\s*\(\s*['\"](?:node:)?fs)"
    ),
}
_SECRET = re.compile(r"(?:sk-or-v1-[A-Za-z0-9_-]{12,}|OPENROUTER_API_KEY\s*=\s*\S+)")


class SuiteExecutor(Protocol):
    def validate(
        self,
        *,
        cypress_path: Path,
        backend_path: Path,
        expected_backend_hash: str,
        skill_snapshot: Path,
        resources: list[str],
        manifest_hashes: dict[str, str],
        changed_files: list[str],
        run_dir: Path,
        baseline_inventory: dict[str, str] | None = None,
        ownership: dict[str, list[str]] | None = None,
    ) -> StaticValidationReport: ...

    def execute(
        self,
        *,
        cypress_path: Path,
        backend_path: Path,
        backend_hash: str,
        resources: list[str],
        changed_specs: list[str],
        seed: str | None,
        skill_snapshot: Path | None = None,
        run_dir: Path | None = None,
        baseline_inventory: dict[str, str] | None = None,
        allowed_changes: list[str] | None = None,
        manifest_hashes: dict[str, str] | None = None,
        workspace_path: Path | None = None,
    ) -> CypressExecutionReport: ...


@dataclass
class LocalSuiteExecutor:
    limits: LimitsConfig

    def validate(
        self,
        *,
        cypress_path: Path,
        backend_path: Path,
        expected_backend_hash: str,
        skill_snapshot: Path,
        resources: list[str],
        manifest_hashes: dict[str, str],
        changed_files: list[str],
        run_dir: Path,
        baseline_inventory: dict[str, str] | None = None,
        ownership: dict[str, list[str]] | None = None,
    ) -> StaticValidationReport:
        effective_baseline = baseline_inventory or secure_tree_inventory(cypress_path)
        package = _read_package(cypress_path)
        formatter = self._package_check(cypress_path, package, "format:check", "prettier")
        lint = self._package_check(cypress_path, package, "lint", "eslint")
        structural: list[CommandResult] = []
        validator = skill_snapshot / "skills" / "qa-api" / "scripts" / "validar-suite-gerada.mjs"
        api_root = _api_root(cypress_path)
        for resource in sorted(set(resources)):
            resource_path = (api_root / resource).relative_to(cypress_path).as_posix()
            structural.append(
                self._run(
                    [
                        "node",
                        str(validator),
                        resource_path,
                        "--exigir-campos",
                        "--manifesto-estrito",
                        "--json",
                    ],
                    cypress_path,
                    self.limits.command_timeout_seconds,
                )
            )
        coverage_script = skill_snapshot / "skills" / "qa-api" / "scripts" / "qa-cobertura.mjs"
        coverage_out = run_dir / "coverage.html"
        coverage_result = self._run(
            ["node", str(coverage_script), str(api_root), "--out", str(coverage_out), "--json"],
            cypress_path,
            self.limits.command_timeout_seconds,
        )
        structural.append(coverage_result)
        coverage_complete = _coverage_complete(coverage_result)

        forbidden_patterns: list[str] = []
        secrets: list[str] = []
        for path in _executable_source_paths(cypress_path, api_root, changed_files):
            if not path.is_file() or path.suffix.lower() not in {".js", ".ts", ".json", ".mjs", ".cjs"}:
                continue
            text = path.read_text(encoding="utf-8", errors="replace")
            relative = path.relative_to(cypress_path).as_posix()
            for label, pattern in _FORBIDDEN.items():
                if pattern.search(text):
                    forbidden_patterns.append(f"{relative}: {label}")
            if _SECRET.search(text):
                secrets.append(f"{relative}: potential credential")

        manifest_unchanged = True
        for resource, expected in manifest_hashes.items():
            path = api_root / resource / "_support" / "cobertura.json"
            if not path.is_file() or sha256_file(path) != expected:
                manifest_unchanged = False

        backend_unchanged = secure_tree_hash(backend_path) == expected_backend_hash
        allocated = [path for paths in (ownership or {}).values() for path in paths]
        claimed_changes_valid = all(
            _is_relative_safe(path) and (not allocated or path_is_owned(path, allocated))
            for path in changed_files
        )
        current_inventory = secure_tree_inventory(cypress_path)
        actual_changes = _inventory_changes(effective_baseline, current_inventory)
        manifest_paths = {
            (api_root / resource / "_support" / "cobertura.json").relative_to(cypress_path).as_posix()
            for resource in manifest_hashes
        }
        expected_changes = {path.replace("\\", "/").strip("/") for path in changed_files}
        expected_changes.update(manifest_paths)
        ownership_valid = claimed_changes_valid and actual_changes.issubset(expected_changes)
        commands = [*formatter, *lint, *structural]
        passed = (
            bool(formatter)
            and bool(lint)
            and all(result.exit_code == 0 and not result.timed_out for result in commands)
            and not forbidden_patterns
            and not secrets
            and backend_unchanged
            and ownership_valid
            and manifest_unchanged
            and coverage_complete
        )
        return StaticValidationReport(
            formatter=formatter,
            lint=lint,
            structural=structural,
            forbidden_patterns=forbidden_patterns,
            backend_unchanged=backend_unchanged,
            ownership_valid=ownership_valid,
            manifest_unchanged=manifest_unchanged,
            coverage_complete=coverage_complete,
            secrets_found=secrets,
            passed=passed,
        )

    def execute(
        self,
        *,
        cypress_path: Path,
        backend_path: Path,
        backend_hash: str,
        resources: list[str],
        changed_specs: list[str],
        seed: str | None,
        skill_snapshot: Path | None = None,
        run_dir: Path | None = None,
        baseline_inventory: dict[str, str] | None = None,
        allowed_changes: list[str] | None = None,
        manifest_hashes: dict[str, str] | None = None,
        workspace_path: Path | None = None,
    ) -> CypressExecutionReport:
        workspace_root = (workspace_path or cypress_path.parent).resolve(strict=True)
        workspace_before = secure_tree_inventory(workspace_root)
        report_baseline = _cypress_report_snapshot(cypress_path)
        package = _read_package(cypress_path)
        scopes: list[ExecutionScope] = []
        base = self._cypress_command(package)
        if not base:
            current_backend_hash = secure_tree_hash(backend_path)
            return CypressExecutionReport(
                backend_hash=current_backend_hash,
                environment=_safe_environment(),
                seed=seed,
                scopes=[],
                backend_available=False,
                backend_unchanged=current_backend_hash == backend_hash,
                executed=False,
                blocker="Cypress is not configured in the consumer workspace",
            )
        if changed_specs:
            specs = sorted(set(changed_specs))
            command = [*base, "--spec", ",".join(specs)]
            result = self._run(command, cypress_path, self.limits.cypress_timeout_seconds)
            scopes.append(_scope("changed", result, specs))
        relative_api_root = _api_root(cypress_path).relative_to(cypress_path).as_posix()
        for resource in sorted(set(resources)):
            spec = f"{relative_api_root}/{resource}/**/*.cy.{{js,ts}}"
            command = [*base, "--spec", spec]
            result = self._run(command, cypress_path, self.limits.cypress_timeout_seconds)
            scopes.append(_scope("resource", result, [spec]))
        if all(scope.command.exit_code == 0 for scope in scopes):
            result = self._run(base, cypress_path, self.limits.cypress_timeout_seconds)
            scopes.append(_scope("broad", result, []))
        coverage_result: CommandResult | None = None
        coverage_complete: bool | None = None
        if skill_snapshot is not None and run_dir is not None:
            coverage_script = skill_snapshot / "skills" / "qa-api" / "scripts" / "qa-cobertura.mjs"
            coverage_argv = [
                "node",
                str(coverage_script),
                str(_api_root(cypress_path)),
                "--out",
                str(run_dir / "coverage.html"),
                "--json",
            ]
            report_path = _find_cypress_report(cypress_path, report_baseline)
            if report_path is not None:
                coverage_argv.extend(["--report", str(report_path)])
            coverage_result = self._run(
                coverage_argv,
                cypress_path,
                self.limits.command_timeout_seconds,
            )
            coverage_complete = (
                _coverage_complete(coverage_result, require_approved=True)
                if report_path is not None
                else None
            )

        current_backend_hash = secure_tree_hash(backend_path)
        backend_unchanged = current_backend_hash == backend_hash
        current_inventory = secure_tree_inventory(cypress_path)
        actual_changes = _inventory_changes(baseline_inventory or current_inventory, current_inventory)
        exact_changes = {value.replace("\\", "/").strip("/") for value in (allowed_changes or [])}
        ownership_valid = all(_runtime_change_allowed(path, exact_changes) for path in actual_changes)
        api_root = _api_root(cypress_path)
        manifest_unchanged = all(
            (path := api_root / resource / "_support" / "cobertura.json").is_file()
            and sha256_file(path) == expected
            for resource, expected in (manifest_hashes or {}).items()
        )
        workspace_after = secure_tree_inventory(workspace_root)
        external_changes = _workspace_external_changes(
            workspace_root,
            workspace_before,
            workspace_after,
            excluded_roots=(cypress_path, backend_path, run_dir),
        )
        workspace_unchanged = not external_changes
        ownership_valid = ownership_valid and workspace_unchanged
        return CypressExecutionReport(
            backend_hash=current_backend_hash,
            environment=_safe_environment(),
            seed=seed,
            scopes=scopes,
            backend_available=True,
            backend_unchanged=backend_unchanged,
            workspace_unchanged=workspace_unchanged,
            ownership_valid=ownership_valid,
            manifest_unchanged=manifest_unchanged,
            executed=True,
            blocker=(
                "Backend changed during Cypress execution"
                if not backend_unchanged
                else (
                    "Cypress execution changed files outside its runtime allowlist"
                    if not ownership_valid or not manifest_unchanged or not workspace_unchanged
                    else None
                )
            ),
            coverage_report=coverage_result,
            coverage_complete=coverage_complete,
        )

    def _package_check(
        self,
        cwd: Path,
        package: dict[str, object],
        preferred_script: str,
        binary: str,
    ) -> list[CommandResult]:
        del preferred_script
        if _has_dependency(package, binary):
            executable = _known_node_binary(cwd, binary)
            if executable is not None:
                args = ["node", str(executable)]
                args.extend(["--check", "."] if binary == "prettier" else ["."])
                return [self._run(args, cwd, self.limits.command_timeout_seconds)]
        return []

    def _cypress_command(self, package: dict[str, object]) -> list[str]:
        if _has_dependency(package, "cypress"):
            root_value = package.get("__project_root")
            executable = (
                _known_node_binary(Path(root_value), "cypress") if isinstance(root_value, str) else None
            )
            if executable is not None:
                return ["node", str(executable), "run"]
        return []

    def _run(self, argv: list[str], cwd: Path, timeout: int) -> CommandResult:
        if not argv or Path(argv[0]).name.lower() not in {"node", "node.exe"}:
            raise ValueError("Deterministic suite nodes only allow direct Node.js argv commands")
        executable = shutil.which(argv[0])
        if executable is None:
            raise ValueError(f"Required executable is unavailable: {Path(argv[0]).name}")
        resolved_argv = [executable, *argv[1:]]
        started = time.monotonic()
        try:
            completed = subprocess.run(  # noqa: S603
                resolved_argv,
                cwd=cwd,
                env=_subprocess_environment(),
                text=True,
                encoding="utf-8",
                errors="replace",
                capture_output=True,
                timeout=timeout,
                check=False,
                shell=False,
            )
            return CommandResult(
                command=argv,
                exit_code=completed.returncode,
                duration_seconds=time.monotonic() - started,
                stdout=_sanitize_process_output(
                    completed.stdout,
                    limit=self.limits.max_command_output_bytes,
                ),
                stderr=_sanitize_process_output(
                    completed.stderr,
                    limit=self.limits.max_command_output_bytes,
                ),
            )
        except subprocess.TimeoutExpired as error:
            return CommandResult(
                command=argv,
                exit_code=124,
                duration_seconds=time.monotonic() - started,
                stdout=_sanitize_process_output(
                    _to_text(error.stdout),
                    limit=self.limits.max_command_output_bytes,
                ),
                stderr=_sanitize_process_output(
                    _to_text(error.stderr),
                    limit=self.limits.max_command_output_bytes,
                ),
                timed_out=True,
            )


@dataclass
class ScriptedSuiteExecutor:
    """No-network executor used by tests; all evidence is explicit fixture data."""

    validation_report: StaticValidationReport
    execution_report: CypressExecutionReport

    def validate(self, **_: object) -> StaticValidationReport:
        return self.validation_report.model_copy(deep=True)

    def execute(self, **_: object) -> CypressExecutionReport:
        return self.execution_report.model_copy(deep=True)


def _read_package(root: Path) -> dict[str, object]:
    path = root / "package.json"
    if not path.is_file():
        return {}
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return {}
    if isinstance(value, dict):
        value["__project_root"] = str(root)
        return value
    return {}


def _has_dependency(package: dict[str, object], name: str) -> bool:
    for section in ("dependencies", "devDependencies"):
        values = package.get(section, {})
        if isinstance(values, dict) and name in values:
            return True
    return False


def _known_node_binary(project_root: Path, name: str) -> Path | None:
    candidates = {
        "prettier": ("node_modules/prettier/bin/prettier.cjs", "node_modules/prettier/bin-prettier.js"),
        "eslint": ("node_modules/eslint/bin/eslint.js",),
        "cypress": ("node_modules/cypress/bin/cypress",),
    }.get(name, ())
    root = project_root.resolve(strict=True)
    for relative in candidates:
        candidate = root / relative
        if not candidate.is_file() or candidate.is_symlink() or candidate.is_junction():
            continue
        resolved = candidate.resolve(strict=True)
        if resolved.is_relative_to(root):
            return resolved
    return None


def _executable_source_paths(
    cypress_path: Path,
    api_root: Path,
    changed_files: list[str],
) -> list[Path]:
    """Return every model-authored or Cypress-loaded source that must pass the denylist."""

    candidates: set[Path] = set()
    if api_root.exists():
        candidates.update(api_root.rglob("*"))
    for name in ("cypress.config.js", "cypress.config.cjs", "cypress.config.mjs", "cypress.config.ts"):
        candidates.add(cypress_path / name)
    for relative_root in ("cypress/support", "cypress/plugins", "support", "plugins"):
        root = cypress_path / relative_root
        if root.exists():
            candidates.update(root.rglob("*"))
    for relative in changed_files:
        candidates.add(cypress_path / relative.replace("\\", "/").strip("/"))
    result: list[Path] = []
    root = cypress_path.resolve(strict=True)
    for path in candidates:
        if (
            not path.is_file()
            or path.is_symlink()
            or path.is_junction()
            or path.suffix.casefold() not in {".js", ".ts", ".json", ".mjs", ".cjs", ".jsx", ".tsx"}
        ):
            continue
        resolved = path.resolve(strict=True)
        if resolved.is_relative_to(root):
            result.append(resolved)
    return sorted(set(result))


def _workspace_external_changes(
    workspace: Path,
    before: dict[str, str],
    after: dict[str, str],
    *,
    excluded_roots: tuple[Path | None, ...],
) -> set[str]:
    excluded: list[str] = []
    for root in excluded_roots:
        if root is None:
            continue
        resolved = root.resolve(strict=False)
        if resolved == workspace:
            return set()
        if resolved.is_relative_to(workspace):
            excluded.append(resolved.relative_to(workspace).as_posix().casefold())
    return {
        path
        for path in _inventory_changes(before, after)
        if not any(
            path.casefold() == prefix or path.casefold().startswith(f"{prefix}/") for prefix in excluded
        )
    }


def _api_root(cypress_path: Path) -> Path:
    direct = cypress_path / "cypress" / "e2e" / "apis"
    return (
        direct
        if direct.parent.exists() or not (cypress_path / "e2e" / "apis").exists()
        else cypress_path / "e2e" / "apis"
    )


def _safe_environment() -> dict[str, str]:
    result = {key: value for key in ("CI", "NODE_ENV") if (value := os.getenv(key))}
    if base_url := os.getenv("CYPRESS_BASE_URL"):
        result["CYPRESS_BASE_URL"] = sanitize_execution_url(base_url)
    return result


def _scope(name: str, result: CommandResult, specs: list[str]) -> ExecutionScope:
    counts = _parse_counts(f"{result.stdout}\n{result.stderr}")
    return ExecutionScope(name=name, command=result, specs=specs, **counts)


def _parse_counts(output: str) -> dict[str, int | None]:
    patterns = {
        "passed": re.compile(r"(?i)\b(\d+)\s+pass(?:ed|ing)?\b"),
        "failed": re.compile(r"(?i)\b(\d+)\s+fail(?:ed|ing)?\b"),
        "skipped": re.compile(r"(?i)\b(\d+)\s+(?:skip(?:ped)?|pending)\b"),
    }
    return {
        name: int(match.group(1)) if (match := pattern.search(output)) else None
        for name, pattern in patterns.items()
    }


def _coverage_complete(result: CommandResult, *, require_approved: bool = False) -> bool:
    """Interpret qa-cobertura JSON because that reporting CLI intentionally exits zero on gaps."""

    if result.exit_code != 0 or result.timed_out or result.stderr.strip():
        return False
    try:
        value = json.loads(result.stdout)
    except json.JSONDecodeError:
        return False
    if not isinstance(value, dict):
        return False
    required_counts = (
        "endpoints",
        "esperadas",
        "declaradas",
        "aprovadas",
        "lacunas",
        "falhas",
        "semTag",
        "tagsForaDoManifesto",
        "integridade",
    )
    if any(not isinstance(value.get(key), int) for key in required_counts):
        return False
    if value["endpoints"] <= 0 or value["esperadas"] <= 0:
        return False
    if value["declaradas"] != value["esperadas"]:
        return False
    if require_approved and value["aprovadas"] != value["esperadas"]:
        return False
    failures = (
        "lacunas",
        "falhas",
        "semTag",
        "tagsForaDoManifesto",
        "integridade",
        "lacunasDeCampo",
        "camposPendentes",
    )
    return all(value.get(key, 0) == 0 for key in failures)


def _subprocess_environment() -> dict[str, str]:
    allowed = {
        "APPDATA",
        "COMSPEC",
        "HOME",
        "HOMEDRIVE",
        "HOMEPATH",
        "LOCALAPPDATA",
        "PATH",
        "PATHEXT",
        "SYSTEMDRIVE",
        "SYSTEMROOT",
        "TEMP",
        "TMP",
        "USERPROFILE",
        "WINDIR",
        "CI",
        "NODE_ENV",
    }
    return {
        key: value
        for key, value in os.environ.items()
        if key.upper() in allowed
        or (
            re.fullmatch(r"CYPRESS_[A-Z0-9_]+", key.upper()) is not None
            and "OPENROUTER" not in key.upper()
            and "LANGSMITH" not in key.upper()
        )
    }


def _sanitize_process_output(value: str, *, limit: int) -> str:
    secret_markers = ("AUTH", "COOKIE", "KEY", "PASSWORD", "SECRET", "TOKEN")
    result = value
    for key, secret in os.environ.items():
        if secret and any(marker in key.upper() for marker in secret_markers):
            result = result.replace(secret, "[REDACTED]")
    if base_url := os.getenv("CYPRESS_BASE_URL"):
        result = result.replace(base_url, sanitize_execution_url(base_url))
        for secret in _execution_url_secret_values(base_url):
            result = result.replace(secret, "[REDACTED]")
    return sanitize_text(result, limit=limit)


def _execution_url_secret_values(value: str) -> list[str]:
    """Extract only credential-like URL components so partial echoes are also redacted."""

    try:
        parsed = urlsplit(value)
    except ValueError:
        return []
    candidates = [parsed.username, parsed.password, parsed.fragment]
    candidates.extend(item for _, item in parse_qsl(parsed.query, keep_blank_values=False))
    candidates.extend(
        pair.partition("=")[2] for pair in parsed.query.split("&") if "=" in pair and pair.partition("=")[2]
    )
    secrets: set[str] = set()
    for candidate in candidates:
        if not candidate:
            continue
        secrets.add(candidate)
        decoded = unquote(candidate)
        if decoded:
            secrets.add(decoded)
    return sorted(secrets, key=len, reverse=True)


def _cypress_report_candidates(cypress_path: Path) -> list[Path]:
    return [
        cypress_path / relative
        for relative in (
            "cypress/logs/report.json",
            "logs/report.json",
            "cypress/reports/report.json",
            "reports/report.json",
        )
    ]


def _cypress_report_snapshot(cypress_path: Path) -> dict[str, str]:
    return {
        candidate.relative_to(cypress_path).as_posix(): sha256_file(candidate)
        for candidate in _cypress_report_candidates(cypress_path)
        if candidate.is_file() and not candidate.is_symlink() and not candidate.is_junction()
    }


def _find_cypress_report(cypress_path: Path, baseline: dict[str, str]) -> Path | None:
    for candidate in _cypress_report_candidates(cypress_path):
        if candidate.is_file() and not candidate.is_symlink() and not candidate.is_junction():
            relative = candidate.relative_to(cypress_path).as_posix()
            if baseline.get(relative) != sha256_file(candidate):
                return candidate.resolve(strict=True)
    return None


def _inventory_changes(before: dict[str, str], after: dict[str, str]) -> set[str]:
    return {path for path in set(before) | set(after) if before.get(path) != after.get(path)}


def _runtime_change_allowed(path: str, exact: set[str]) -> bool:
    if path in exact:
        return True
    prefixes = (
        "cypress/screenshots/",
        "cypress/videos/",
        "cypress/logs/",
        "logs/",
        "reports/",
    )
    return path.startswith(prefixes)


def _is_relative_safe(value: str) -> bool:
    path = Path(value)
    return not path.is_absolute() and ".." not in path.parts and ".env" not in path.parts


def _to_text(value: bytes | str | None) -> str:
    if value is None:
        return ""
    return value.decode("utf-8", errors="replace") if isinstance(value, bytes) else value
