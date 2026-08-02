"""Deterministic, argv-only process execution and Cypress/qa-api command adapters."""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
import time
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import BinaryIO

from qa_agents.exceptions import SecurityViolation
from qa_agents.schemas.execution import CommandResult
from qa_agents.tools.filesystem import PathBoundary, is_within, normalize_relative_path
from qa_agents.tools.security import assert_no_secrets, reject_sensitive_path, sanitize_text

_DEFAULT_EXECUTABLES = frozenset({"git", "graphify", "node", "npm", "npx", "pnpm", "rg", "uv", "yarn"})
_BASE_ENVIRONMENT = frozenset(
    {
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
    }
)
_ENVIRONMENT_OVERRIDE = re.compile(r"(?i)^(?:CI|NO_COLOR|FORCE_COLOR|TZ|CYPRESS_[A-Z0-9_]+)$")
_SECRET_ENV_MARKERS = ("AUTH", "COOKIE", "KEY", "PASSWORD", "SECRET", "TOKEN")


def _executable_name(value: str) -> str:
    name = Path(value).name.casefold()
    for suffix in (".exe", ".cmd", ".bat", ".ps1"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    return name


class CommandRunner:
    """Run a validated argument vector with bounded output and no shell interpretation."""

    def __init__(
        self,
        *,
        allowed_roots: Sequence[Path],
        timeout_seconds: int,
        max_output_bytes: int,
        allowed_executables: frozenset[str] = _DEFAULT_EXECUTABLES,
    ) -> None:
        if timeout_seconds <= 0 or max_output_bytes <= 0:
            raise SecurityViolation("Command limits must be positive")
        self.allowed_roots = tuple(root.resolve(strict=True) for root in allowed_roots)
        self.timeout_seconds = timeout_seconds
        self.max_output_bytes = max_output_bytes
        self.allowed_executables = allowed_executables

    def run(
        self,
        argv: Sequence[str],
        *,
        cwd: Path,
        timeout_seconds: int | None = None,
        environment: Mapping[str, str] | None = None,
        readonly: bool,
    ) -> CommandResult:
        if not argv or any(not isinstance(item, str) or not item for item in argv):
            raise SecurityViolation("Command must be a non-empty argv list of strings")
        if len(argv) > 128 or sum(len(item.encode("utf-8")) for item in argv) > 32_768:
            raise SecurityViolation("Command argv exceeds deterministic limits")
        if any("\x00" in item or "\n" in item or "\r" in item for item in argv):
            raise SecurityViolation("Command arguments contain forbidden control characters")
        if any(separator in argv[0] for separator in ("/", "\\")) or ":" in argv[0]:
            raise SecurityViolation("Executable must be selected by its allowlisted command name")
        executable = _executable_name(argv[0])
        if executable not in self.allowed_executables:
            raise SecurityViolation(f"Executable is outside the deterministic allowlist: {executable}")
        assert_no_secrets(" ".join(argv), label="command arguments")
        resolved_executable = shutil.which(argv[0])
        if resolved_executable is None and os.name == "nt":
            resolved_executable = shutil.which(f"{executable}.cmd")
        if resolved_executable is None:
            raise SecurityViolation(f"Allowlisted executable is unavailable: {executable}")
        process_argv = [resolved_executable, *argv[1:]]

        resolved_cwd = cwd.resolve(strict=True)
        if not resolved_cwd.is_dir() or not any(is_within(root, resolved_cwd) for root in self.allowed_roots):
            raise SecurityViolation("Command cwd is outside the configured public roots")

        env = {key: value for key, value in os.environ.items() if key.upper() in _BASE_ENVIRONMENT}
        if readonly and environment:
            raise SecurityViolation("Read-only commands cannot receive environment overrides")
        for key, value in (environment or {}).items():
            if not key or "\x00" in key or "=" in key or "\x00" in value:
                raise SecurityViolation("Invalid environment entry for deterministic command")
            if _ENVIRONMENT_OVERRIDE.fullmatch(key) is None:
                raise SecurityViolation(f"Environment override is outside the allowlist: {key}")
            env[key] = value

        started = time.monotonic()
        timed_out = False
        limit = self.timeout_seconds if timeout_seconds is None else timeout_seconds
        if limit <= 0:
            raise SecurityViolation("Command timeout must be positive")
        process = subprocess.Popen(  # noqa: S603 - executable and argv are allowlisted above
            process_argv,
            cwd=resolved_cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            shell=False,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if process.stdout is None or process.stderr is None:
            process.kill()
            raise SecurityViolation("Command output pipes could not be created")
        stdout_buffer = bytearray()
        stderr_buffer = bytearray()
        readers = (
            threading.Thread(
                target=self._drain_bounded,
                args=(process.stdout, stdout_buffer, self.max_output_bytes + 1),
                daemon=True,
            ),
            threading.Thread(
                target=self._drain_bounded,
                args=(process.stderr, stderr_buffer, self.max_output_bytes + 1),
                daemon=True,
            ),
        )
        for reader in readers:
            reader.start()
        try:
            exit_code = process.wait(timeout=limit)
        except subprocess.TimeoutExpired:
            timed_out = True
            process.kill()
            exit_code = process.wait()
        duration = time.monotonic() - started
        for reader in readers:
            reader.join(timeout=2)
        process.stdout.close()
        process.stderr.close()
        for reader in readers:
            reader.join(timeout=0.1)
        stdout_raw = bytes(stdout_buffer)
        remaining = max(0, self.max_output_bytes - min(len(stdout_raw), self.max_output_bytes))
        stderr_raw = bytes(stderr_buffer[: remaining + 1])

        secret_values = tuple(
            value
            for key, value in (environment or {}).items()
            if value and any(marker in key.upper() for marker in _SECRET_ENV_MARKERS)
        )
        stdout = sanitize_text(
            self._bounded_decode(stdout_raw, self.max_output_bytes),
            secret_values=secret_values,
        )
        stdout = self._truncate_text(stdout, self.max_output_bytes)
        stderr_budget = max(0, self.max_output_bytes - len(stdout.encode("utf-8")))
        stderr = sanitize_text(
            self._bounded_decode(stderr_raw, min(remaining, stderr_budget)),
            secret_values=secret_values,
        )
        stderr = self._truncate_text(stderr, stderr_budget)
        safe_command = [sanitize_text(item, secret_values=secret_values) for item in argv]
        return CommandResult(
            command=safe_command,
            exit_code=exit_code,
            duration_seconds=duration,
            stdout=sanitize_text(stdout),
            stderr=sanitize_text(stderr),
            timed_out=timed_out,
        )

    @staticmethod
    def _bounded_decode(value: bytes, maximum: int) -> str:
        if maximum <= 0:
            return ""
        truncated = len(value) > maximum
        if not truncated:
            return value.decode("utf-8", errors="replace")
        marker = b"\n[output truncated]"
        if maximum <= len(marker):
            return marker[:maximum].decode("utf-8", errors="ignore")
        prefix = value[: maximum - len(marker)].decode("utf-8", errors="ignore")
        return f"{prefix}{marker.decode()}"

    @staticmethod
    def _truncate_text(value: str, maximum: int) -> str:
        encoded = value.encode("utf-8")
        if len(encoded) <= maximum:
            return value
        return encoded[:maximum].decode("utf-8", errors="ignore")

    @staticmethod
    def _drain_bounded(stream: BinaryIO, output: bytearray, maximum: int) -> None:
        try:
            while chunk := stream.read(8192):
                remaining = maximum - len(output)
                if remaining > 0:
                    output.extend(chunk[:remaining])
        except (OSError, ValueError):
            return


class QaCommandService:
    """Known-safe command shapes used by deterministic graph nodes and the auditor."""

    def __init__(
        self,
        *,
        runner: CommandRunner,
        workspace: Path,
        cypress: Path,
        run_dir: Path,
        skill_snapshot: Path,
        cypress_timeout_seconds: int,
    ) -> None:
        self.runner = runner
        self.workspace = PathBoundary(workspace)
        self.cypress = PathBoundary(cypress)
        self.run_dir = PathBoundary(run_dir)
        self.snapshot = PathBoundary(skill_snapshot)
        self.cypress_timeout_seconds = cypress_timeout_seconds

    def manifest_gate(
        self,
        resource_path: str,
        *,
        strict: bool = False,
        require_fields: bool = True,
    ) -> CommandResult:
        return self._validator(
            resource_path,
            manifest_only=True,
            strict=strict,
            require_fields=require_fields,
        )

    def structural_gate(
        self,
        resource_path: str,
        *,
        strict: bool = False,
        require_fields: bool = True,
    ) -> CommandResult:
        return self._validator(
            resource_path,
            manifest_only=False,
            strict=strict,
            require_fields=require_fields,
        )

    def coverage_report(
        self,
        specs_path: str,
        *,
        report_path: str | None = None,
        output_path: str | None = None,
    ) -> CommandResult:
        specs = self.cypress.existing(specs_path, files_only=False)
        script = self._skill_script("qa-cobertura.mjs")
        argv = ["node", str(script), str(specs), "--json"]
        if report_path is not None:
            report = self.cypress.existing(report_path)
            argv.extend(["--report", str(report)])
        if output_path is not None:
            output = self.run_dir.writable(output_path, owned_paths=(output_path,))
            argv.extend(["--out", str(output)])
        return self.runner.run(argv, cwd=self.workspace.root, readonly=output_path is None)

    def cypress_run(
        self,
        spec_pattern: str,
        *,
        environment: Mapping[str, str] | None = None,
    ) -> CommandResult:
        normalized = spec_pattern.replace("\\", "/")
        parts = normalized.split("/")
        if (
            not normalized
            or normalized.startswith(("/", "//"))
            or ".." in parts
            or "," in normalized
            or any(":" in part for part in parts)
            or any("\x00" in part or "\n" in part or "\r" in part for part in parts)
        ):
            raise SecurityViolation("Cypress spec pattern must stay within the Cypress project")
        reject_sensitive_path(normalized)
        if not normalized.casefold().endswith(
            (".cy.js", ".cy.cjs", ".cy.jsx", ".cy.mjs", ".cy.ts", ".cy.tsx")
        ):
            raise SecurityViolation("Cypress spec pattern must select Cypress spec files")
        static_parts: list[str] = []
        for part in parts:
            if any(marker in part for marker in "*?[]{}"):
                break
            static_parts.append(part)
        if not static_parts:
            raise SecurityViolation("Cypress spec pattern must have a bounded directory prefix")
        static_prefix = normalize_relative_path("/".join(static_parts))
        self.cypress.existing(static_prefix, files_only=False)
        local_cli = self.cypress.root / "node_modules" / "cypress" / "bin" / "cypress"
        if local_cli.is_file():
            argv = ["node", str(local_cli), "run", "--spec", normalized, "--reporter", "json"]
        else:
            argv = ["npx", "--no-install", "cypress", "run", "--spec", normalized, "--reporter", "json"]
        return self.runner.run(
            argv,
            cwd=self.cypress.root,
            timeout_seconds=self.cypress_timeout_seconds,
            environment=environment,
            readonly=False,
        )

    def project_script(
        self,
        script: str,
        *,
        package_manager: str = "npm",
        readonly: bool = False,
    ) -> CommandResult:
        if script not in {"format", "format:check", "lint", "lint:fix", "test:api"}:
            raise SecurityViolation("Project script is outside the deterministic allowlist")
        if package_manager not in {"npm", "pnpm", "yarn"}:
            raise SecurityViolation("Unsupported package manager")
        argv = [package_manager, "run", script]
        return self.runner.run(argv, cwd=self.cypress.root, readonly=readonly)

    def git_diff(self, relative_path: str = ".") -> CommandResult:
        path = "." if relative_path == "." else normalize_relative_path(relative_path)
        argv = ["git", "diff", "--no-ext-diff", "--", path]
        return self.runner.run(argv, cwd=self.workspace.root, readonly=True)

    def node_check(self, relative_path: str) -> CommandResult:
        path = self.cypress.existing(relative_path)
        if path.suffix.casefold() not in {".js", ".cjs", ".mjs"}:
            raise SecurityViolation("node --check accepts JavaScript files only")
        return self.runner.run(["node", "--check", str(path)], cwd=self.cypress.root, readonly=True)

    def _validator(
        self,
        resource_path: str,
        *,
        manifest_only: bool,
        strict: bool,
        require_fields: bool,
    ) -> CommandResult:
        resource = self.cypress.existing(resource_path, files_only=False)
        script = self._skill_script("validar-suite-gerada.mjs")
        argv = ["node", str(script), str(resource), "--json"]
        if manifest_only:
            argv.append("--so-manifesto")
        if require_fields:
            argv.append("--exigir-campos")
        if strict:
            argv.append("--manifesto-estrito")
        return self.runner.run(argv, cwd=self.workspace.root, readonly=True)

    def _skill_script(self, name: str) -> Path:
        return self.snapshot.existing(f"skills/qa-api/scripts/{name}")
