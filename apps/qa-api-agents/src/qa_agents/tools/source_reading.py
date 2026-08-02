"""Bounded search and text-reading services used by read-only role tools."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from pydantic import Field

from qa_agents.artifacts import sha256_file
from qa_agents.exceptions import SecurityViolation
from qa_agents.schemas.base import StrictModel
from qa_agents.tools.commands import CommandRunner
from qa_agents.tools.filesystem import PathBoundary, normalize_relative_path
from qa_agents.tools.security import sanitize_text


class SourceReadInput(StrictModel):
    path: str = Field(min_length=1, max_length=1024)
    start_line: int = Field(default=1, ge=1, le=100_000)
    max_lines: int = Field(default=200, ge=1, le=1000)


class ContractReadInput(SourceReadInput):
    scope: Literal["workspace", "backend", "task"] = "workspace"


class SearchSourceInput(StrictModel):
    pattern: str = Field(min_length=1, max_length=512)
    path: str | None = Field(default=None, max_length=1024)
    max_results: int | None = Field(default=None, ge=1)


class EmptyInput(StrictModel):
    pass


class SourceAccess:
    """Read only from explicitly supplied public roots."""

    _MIGRATION_MARKERS = ("migration", "migrations", "flyway", "liquibase", "/db/", "/database/")
    _PRIVATE_WORKSPACE_ROOTS = frozenset({".agents", ".git", ".qa-agents", ".venv", "node_modules"})

    def __init__(
        self,
        *,
        workspace: PathBoundary,
        backend: PathBoundary,
        cypress: PathBoundary,
        task_path: Path | None,
        runner: CommandRunner,
        max_read_bytes: int,
        max_search_results: int,
    ) -> None:
        self.workspace = workspace
        self.backend = backend
        self.cypress = cypress
        self.task_path = task_path.resolve(strict=True) if task_path else None
        self.runner = runner
        self.max_read_bytes = max_read_bytes
        self.max_search_results = max_search_results

    def read_backend(self, values: SourceReadInput, *, assigned_paths: tuple[str, ...] | None = None) -> str:
        path = self.backend.existing(values.path, owned_paths=assigned_paths)
        return self._read(path, self.backend, values)

    def read_workspace(self, values: SourceReadInput) -> str:
        normalized = normalize_relative_path(values.path)
        if normalized.split("/", 1)[0].casefold() in self._PRIVATE_WORKSPACE_ROOTS:
            raise SecurityViolation("Workspace metadata and run state are not public contract inputs")
        path = self.workspace.existing(normalized)
        return self._read(path, self.workspace, values)

    def read_cypress(self, values: SourceReadInput, *, owned_paths: tuple[str, ...] | None = None) -> str:
        path = self.cypress.existing(values.path, owned_paths=owned_paths)
        return self._read(path, self.cypress, values)

    def read_contract(self, values: ContractReadInput) -> str:
        if values.scope == "backend":
            return self.read_backend(values)
        if values.scope == "workspace":
            return self.read_workspace(values)
        if self.task_path is None:
            raise SecurityViolation("No public task path was configured")
        if self.task_path.is_file():
            requested = values.path.replace("\\", "/").strip()
            if requested not in {".", self.task_path.name}:
                raise SecurityViolation("Configured task is a file; only that file may be read")
            boundary = PathBoundary(self.task_path.parent)
            path = boundary.existing(self.task_path.name)
            return self._read(path, boundary, values)
        boundary = PathBoundary(self.task_path)
        path = boundary.existing(values.path)
        return self._read(path, boundary, values)

    def read_migration(self, values: SourceReadInput) -> str:
        normalized = normalize_relative_path(values.path)
        lowered = f"/{normalized.casefold()}/"
        if not normalized.casefold().endswith(
            (".sql", ".xml", ".yaml", ".yml", ".py", ".js", ".ts", ".java")
        ):
            raise SecurityViolation("Migration reader accepts only source or migration document formats")
        if not any(marker in lowered for marker in self._MIGRATION_MARKERS):
            raise SecurityViolation("Path does not identify a migration or database schema location")
        return self.read_backend(values)

    def search_backend(self, values: SearchSourceInput) -> str:
        if "\x00" in values.pattern or "\n" in values.pattern or "\r" in values.pattern:
            raise SecurityViolation("Search pattern contains forbidden control characters")
        search_target = "."
        display_scope = "."
        if values.path:
            normalized = normalize_relative_path(values.path)
            self.backend.existing(normalized, files_only=False)
            search_target = normalized
            display_scope = normalized
        maximum = min(values.max_results or self.max_search_results, self.max_search_results)
        command = [
            "rg",
            "--line-number",
            "--column",
            "--no-heading",
            "--color",
            "never",
            "--hidden",
            "--glob",
            "!**/.git/**",
            "--glob",
            "!**/node_modules/**",
            "--glob",
            "!**/.env",
            "--glob",
            "!**/.env.*",
            "--glob",
            "!**/*[Vv][Aa][Uu][Ll][Tt]*/**",
            "--glob",
            "!**/*[Vv][Aa][Uu][Ll][Tt]*",
            "--glob",
            "!**/[Gg][Oo][Ll][Dd]*/**",
            "--glob",
            "!**/[Mm][Uu][Tt][Aa][Nn][Tt]*/**",
            "--regexp",
            values.pattern,
            "--",
            search_target,
        ]
        result = self.runner.run(command, cwd=self.backend.root, readonly=True)
        if result.exit_code not in {0, 1}:
            raise SecurityViolation(f"Source search failed with exit code {result.exit_code}")
        raw_lines = result.stdout.splitlines()
        output_limited = bool(raw_lines and raw_lines[-1] == "[output truncated]")
        if output_limited:
            raw_lines.pop()
        lines = raw_lines[:maximum]
        return json.dumps(
            {
                "scope": display_scope,
                "matches": lines,
                "count": len(lines),
                "truncated": output_limited or len(raw_lines) > maximum,
            },
            ensure_ascii=False,
        )

    def _read(self, path: Path, boundary: PathBoundary, values: SourceReadInput) -> str:
        content: list[str] = []
        used = 0
        line_number = 0
        truncated = False
        try:
            with path.open("r", encoding="utf-8", errors="replace", newline="") as handle:
                for line in handle:
                    line_number += 1
                    if line_number < values.start_line:
                        continue
                    if len(content) >= values.max_lines:
                        truncated = True
                        break
                    rendered = f"{line_number}: {line.rstrip()}\n"
                    encoded = rendered.encode("utf-8")
                    if used + len(encoded) > self.max_read_bytes:
                        remaining = max(0, self.max_read_bytes - used)
                        if remaining:
                            content.append(encoded[:remaining].decode("utf-8", errors="ignore"))
                        truncated = True
                        break
                    content.append(rendered)
                    used += len(encoded)
        except OSError as error:
            raise SecurityViolation(
                f"Could not read allowed source file: {boundary.relative(path)}"
            ) from error
        text = sanitize_text("".join(content))
        return json.dumps(
            {
                "path": boundary.relative(path),
                "sha256": sha256_file(path),
                "start_line": values.start_line,
                "content": text,
                "truncated": truncated,
            },
            ensure_ascii=False,
        )
