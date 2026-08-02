"""Graphify adapter that only uses the qa-api snapshot reindex workflow."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any

from pydantic import Field

from qa_agents.artifacts import sha256_file
from qa_agents.exceptions import SecurityViolation
from qa_agents.schemas.base import StrictModel
from qa_agents.schemas.execution import CommandResult
from qa_agents.tools.commands import CommandRunner
from qa_agents.tools.filesystem import PathBoundary, is_within, normalize_relative_path
from qa_agents.tools.security import secure_tree_hash

_WORKSPACE_LOCKS: dict[str, threading.RLock] = {}
_WORKSPACE_LOCKS_GUARD = threading.Lock()


class GraphQueryInput(StrictModel):
    symbol: str = Field(min_length=1, max_length=256)
    budget: int | None = Field(default=None, ge=256, le=20_000)


class GraphAffectedInput(StrictModel):
    entity: str = Field(min_length=1, max_length=256)


class GraphifyService:
    """Validate/reindex through qa-reindex and query its canonical graph lock."""

    STATE_RELATIVE = Path(".agents/state/qa-api")
    GRAPH_RELATIVE = STATE_RELATIVE / "graphify-out" / "graph.json"
    LOCK_RELATIVE = STATE_RELATIVE / "backend-graph.lock.json"

    def __init__(
        self,
        *,
        workspace: Path,
        backend: Path,
        skill_snapshot: Path,
        runner: CommandRunner,
        expected_backend_hash: str,
    ) -> None:
        self.workspace = PathBoundary(workspace)
        self.backend = PathBoundary(backend)
        self.snapshot = PathBoundary(skill_snapshot)
        self.runner = runner
        self.expected_backend_hash = expected_backend_hash
        self.reindex_script = self.snapshot.existing("skills/qa-api/scripts/qa-reindex.mjs")
        self.graphify_manifest = self.snapshot.existing("skills/graphify/manifest.json")
        self.reindex_script_hash = sha256_file(self.reindex_script)
        self.graphify_manifest_hash = sha256_file(self.graphify_manifest)
        self.manifest = self._read_json(self.graphify_manifest, "Graphify manifest")
        if self.manifest.get("command") != "graphify":
            raise SecurityViolation("Snapshot Graphify manifest must expose the graphify command")
        if not isinstance(self.manifest.get("version"), str) or not self.manifest["version"]:
            raise SecurityViolation("Snapshot Graphify manifest has no pinned version")
        args = self.manifest.get("commandArgs", [])
        if not isinstance(args, list) or not all(isinstance(item, str) for item in args):
            raise SecurityViolation("Snapshot Graphify commandArgs must be a string list")
        if any("\x00" in item or "\n" in item or "\r" in item for item in args):
            raise SecurityViolation("Snapshot Graphify commandArgs contain control characters")
        if any(item.casefold() == "extract" for item in args):
            raise SecurityViolation("Snapshot Graphify commandArgs cannot invoke extract")
        self.command_args = tuple(args)
        self._assert_snapshot_inputs()
        self._workspace_lock = self._lock_for(self.workspace.root)

    def check(self) -> dict[str, Any]:
        with self._workspace_lock:
            self._assert_snapshot_inputs()
            self._assert_backend_hash()
            result = self.runner.run(
                ["node", str(self.reindex_script), "--check"],
                cwd=self.workspace.root,
                readonly=True,
            )
            self._assert_backend_hash()
            self._assert_snapshot_inputs()
            payload = self._command_payload(result)
            if result.exit_code == 0:
                payload.update(self._validated_lock_metadata())
            return payload

    def reindex(self) -> dict[str, Any]:
        """Reindex the one confirmed backend; no arbitrary path reaches the command."""

        with self._workspace_lock:
            self._assert_snapshot_inputs()
            self._assert_backend_hash()
            result = self.runner.run(
                ["node", str(self.reindex_script), "--backend", str(self.backend.root)],
                cwd=self.workspace.root,
                readonly=False,
            )
            self._assert_backend_hash()
            self._assert_snapshot_inputs()
            payload = self._command_payload(result)
            if result.exit_code == 0:
                payload.update(self._validated_lock_metadata())
            return payload

    def query(self, values: GraphQueryInput) -> dict[str, Any]:
        self._validate_symbol(values.symbol)
        with self._workspace_lock:
            self._assert_snapshot_inputs()
            self._assert_backend_hash()
            metadata = self._validated_lock_metadata()
            argv = [
                "graphify",
                *self.command_args,
                "query",
                values.symbol,
                "--graph",
                str(self._graph_path()),
            ]
            if values.budget is not None:
                argv.extend(["--budget", str(values.budget)])
            result = self.runner.run(argv, cwd=self.workspace.root, readonly=True)
            self._assert_backend_hash()
            self._assert_snapshot_inputs()
            return {**self._command_payload(result), **metadata}

    def affected(self, values: GraphAffectedInput) -> dict[str, Any]:
        self._validate_symbol(values.entity)
        with self._workspace_lock:
            self._assert_snapshot_inputs()
            self._assert_backend_hash()
            metadata = self._validated_lock_metadata()
            # Deliberately no guessed --relation. The qa-api skill requires the unfiltered
            # depth-one answer first so an unknown edge vocabulary cannot produce false emptiness.
            argv = [
                "graphify",
                *self.command_args,
                "affected",
                values.entity,
                "--depth",
                "1",
                "--graph",
                str(self._graph_path()),
            ]
            result = self.runner.run(argv, cwd=self.workspace.root, readonly=True)
            self._assert_backend_hash()
            self._assert_snapshot_inputs()
            return {**self._command_payload(result), **metadata}

    def _validated_lock_metadata(self) -> dict[str, Any]:
        lock_path = self._lock_path()
        lock = self._read_json(lock_path, "Graphify lock")
        if lock.get("schemaVersion") != 1:
            raise SecurityViolation("Graphify lock schemaVersion must be 1")
        expected_version = self.manifest["version"]
        if (
            lock.get("graphifyVersion") != expected_version
            or lock.get("graphifyExpectedVersion") != expected_version
        ):
            raise SecurityViolation("Graphify lock does not match the snapshot-pinned version")
        graph_path = self._graph_path()
        declared_graph = lock.get("graphJson")
        if not isinstance(declared_graph, str):
            raise SecurityViolation("Graphify lock has no graphJson path")
        if normalize_relative_path(declared_graph).casefold() != self.GRAPH_RELATIVE.as_posix().casefold():
            raise SecurityViolation("Graphify lock graphJson is not the canonical graph path")
        try:
            declared_resolved = (self.workspace.root / declared_graph).resolve(strict=True)
        except OSError as error:
            raise SecurityViolation("Graphify lock graphJson does not exist") from error
        if declared_resolved != graph_path:
            raise SecurityViolation("Graphify lock graphJson is not the canonical graph path")
        declared_backend = lock.get("backendRoot")
        if not isinstance(declared_backend, str):
            raise SecurityViolation("Graphify lock has no backendRoot")
        try:
            backend_resolved = (self.workspace.root / declared_backend).resolve(strict=True)
        except OSError as error:
            raise SecurityViolation("Graphify lock backendRoot does not exist") from error
        if backend_resolved != self.backend.root:
            raise SecurityViolation("Graphify lock points to a different backend")
        digest = sha256_file(graph_path)
        if digest != lock.get("graphSha256"):
            raise SecurityViolation("Canonical Graphify graph hash differs from its lock")
        graph = self._read_json(graph_path, "Graphify graph")
        relations = graph.get("links", graph.get("edges"))
        if not isinstance(graph.get("nodes"), list) or not graph["nodes"] or not isinstance(relations, list):
            raise SecurityViolation("Canonical Graphify graph is structurally invalid")
        return {
            "graph": graph_path.relative_to(self.workspace.root).as_posix(),
            "graph_sha256": digest,
            "lock": lock_path.relative_to(self.workspace.root).as_posix(),
            "lock_sha256": sha256_file(lock_path),
            "graphify_version": expected_version,
            "backend_commit": lock.get("backendCommit"),
        }

    def _lock_path(self) -> Path:
        lexical = self.workspace.root / self.LOCK_RELATIVE
        if lexical.is_symlink() or lexical.is_junction():
            raise SecurityViolation("Canonical Graphify lock cannot be a symbolic link or junction")
        try:
            path = lexical.resolve(strict=True)
            state_root = self.workspace.existing(self.STATE_RELATIVE.as_posix(), files_only=False)
        except OSError as error:
            raise SecurityViolation("Canonical Graphify lock is missing") from error
        if not is_within(state_root, path):
            raise SecurityViolation("Canonical Graphify lock escapes QA state")
        return path

    def _graph_path(self) -> Path:
        lexical = self.workspace.root / self.GRAPH_RELATIVE
        if lexical.is_symlink() or lexical.is_junction():
            raise SecurityViolation("Canonical Graphify graph cannot be a symbolic link or junction")
        try:
            path = lexical.resolve(strict=True)
            state_root = self.workspace.existing(self.STATE_RELATIVE.as_posix(), files_only=False)
        except OSError as error:
            raise SecurityViolation("Canonical Graphify graph is missing") from error
        if not is_within(state_root, path):
            raise SecurityViolation("Canonical Graphify graph escapes QA state")
        return path

    def _assert_backend_hash(self) -> None:
        if secure_tree_hash(self.backend.root) != self.expected_backend_hash:
            raise SecurityViolation("Backend hash changed during a read-only Graphify operation")

    def _assert_snapshot_inputs(self) -> None:
        try:
            if sha256_file(self.reindex_script) != self.reindex_script_hash:
                raise SecurityViolation("Snapshot qa-reindex script changed during the run")
            if sha256_file(self.graphify_manifest) != self.graphify_manifest_hash:
                raise SecurityViolation("Snapshot Graphify manifest changed during the run")
            for candidate in (
                self.workspace.root / ".agents/skills/graphify/manifest.json",
                self.workspace.root / "skills/graphify/manifest.json",
            ):
                if candidate.exists():
                    if candidate.is_symlink() or candidate.is_junction() or not candidate.is_file():
                        raise SecurityViolation("Workspace Graphify manifest shadow is unsafe")
                    if sha256_file(candidate) != self.graphify_manifest_hash:
                        raise SecurityViolation(
                            "Workspace Graphify manifest would shadow the immutable run snapshot"
                        )
        except OSError as error:
            raise SecurityViolation("Immutable Graphify snapshot input is unavailable") from error

    @staticmethod
    def _validate_symbol(value: str) -> None:
        if value.startswith("-") or "\x00" in value or "\n" in value or "\r" in value:
            raise SecurityViolation("Graphify symbol is unsafe")

    @staticmethod
    def _read_json(path: Path, label: str) -> dict[str, Any]:
        try:
            value = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise SecurityViolation(f"{label} is missing or invalid") from error
        if not isinstance(value, dict):
            raise SecurityViolation(f"{label} root must be an object")
        return value

    @staticmethod
    def _command_payload(result: CommandResult) -> dict[str, Any]:
        return result.model_dump(mode="json")

    @staticmethod
    def _lock_for(workspace: Path) -> threading.RLock:
        key = str(workspace).casefold()
        with _WORKSPACE_LOCKS_GUARD:
            return _WORKSPACE_LOCKS.setdefault(key, threading.RLock())
