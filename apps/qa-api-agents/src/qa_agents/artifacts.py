"""Immutable skill snapshots, hashes, run artifacts, and local run registry."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import stat
import tempfile
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, ClassVar
from uuid import uuid4

from qa_agents.exceptions import ArtifactError, PolicyError, RunNotFoundError, SecurityViolation
from qa_agents.logging import EVENT_FILE_LOCK
from qa_agents.path_safety import reject_sensitive_path
from qa_agents.schemas.base import ArtifactRef

_HASH_EXCLUDES = {
    ".agents",
    ".git",
    ".venv",
    "coverage",
    "node_modules",
    "reports",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
}
_REGISTRY_LOCK = threading.Lock()


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def sha256_tree(root: Path, *, excludes: set[str] | None = None) -> str:
    """Hash path names and file bytes deterministically without following links."""

    resolved = root.resolve(strict=True)
    ignored = _HASH_EXCLUDES | (excludes or set())
    digest = hashlib.sha256()
    files = sorted(
        path
        for path in resolved.rglob("*")
        if path.is_file()
        and not path.is_symlink()
        and not any(part in ignored for part in path.relative_to(resolved).parts)
    )
    for path in files:
        relative = path.relative_to(resolved).as_posix().encode("utf-8")
        digest.update(len(relative).to_bytes(8, "big"))
        digest.update(relative)
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
    return digest.hexdigest()


def atomic_write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary = tempfile.mkstemp(prefix=f".{path.name}.", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def canonical_json(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True) + "\n").encode("utf-8")


class ArtifactStore:
    """Single-writer artifact boundary for one run."""

    OWNERS: ClassVar[dict[str, set[str]]] = {
        "discovery": {
            "discovery.json",
            "endpoint-inventory.json",
            "discovery-queue.json",
            "discovery-shard.json",
            "discovery-index.json",
        },
        "planner": {
            "coverage-plan.json",
            "work-units.json",
            "handlers-proposal.json",
            "manifest-index.json",
            "planning-queue.json",
            "planning-shard.json",
            "planning-index.json",
        },
        "foundation_builder": {"foundation-result.json"},
        "execution": {"static-validation.json", "cypress-execution.json"},
        "execution_analyst": {"execution-analysis.json"},
        "auditor": {"audit-report.json"},
        "repairer": {"repair-report.json"},
        "graph": {
            "cypress-baseline.json",
            "final-report.json",
            "incomplete-report.json",
            "run-summary.json",
            "trajectory.json",
            "usage.json",
            "usage.csv",
            "lab-submission.json",
            "lab-traceability.json",
            "lab-usage.json",
        },
    }

    def __init__(self, run_dir: Path) -> None:
        self.run_dir = run_dir.resolve()
        self.artifacts_dir = self.run_dir / "artifacts"
        self.artifacts_dir.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def write_json(self, owner: str, name: str, value: Any) -> ArtifactRef:
        self._assert_owner(owner, name)
        data = canonical_json(value)
        return self._write(owner, name, data)

    def write_text(self, owner: str, name: str, value: str) -> ArtifactRef:
        self._assert_owner(owner, name)
        return self._write(owner, name, value.encode("utf-8"))

    def write_builder_result(self, work_unit_id: str, value: Any) -> ArtifactRef:
        safe_id = _safe_segment(work_unit_id)
        return self._write("resource_builders", f"{safe_id}.json", canonical_json(value))

    def write_versioned_json(self, owner: str, name: str, version: int, value: Any) -> ArtifactRef:
        self._assert_owner(owner, name)
        if version < 1:
            raise ArtifactError("Artifact version must be positive")
        owner_path = self.artifacts_dir / _safe_segment(owner) / f"v{version}"
        target = owner_path / _safe_segment(name)
        data = canonical_json(value)
        with self._lock:
            atomic_write(target, data)
        return ArtifactRef(
            path=target.relative_to(self.run_dir).as_posix(),
            sha256=sha256_bytes(data),
            version=version,
            creator=owner,
        )

    def read_json(self, ref: str | ArtifactRef) -> Any:
        path = self.resolve_ref(ref)
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise ArtifactError(f"Invalid JSON artifact {path.name}: {error}") from error

    def resolve_ref(self, ref: str | ArtifactRef) -> Path:
        reference = ref if isinstance(ref, ArtifactRef) else ArtifactRef.model_validate_json(ref)
        candidate = (self.run_dir / reference.path).resolve(strict=True)
        if not candidate.is_relative_to(self.run_dir):
            raise SecurityViolation("Artifact reference escapes its run directory")
        if sha256_file(candidate) != reference.sha256:
            raise ArtifactError(f"Artifact hash changed: {reference.path}")
        return candidate

    def append_event(self, event: dict[str, Any]) -> None:
        phase = str(event.get("phase", "graph"))
        status = event.get("status")
        kind = str(event.get("kind", event.get("event_type", "graph_phase")))
        run_id = str(event.get("run_id", self.run_dir.name))
        metadata = {
            key: value
            for key, value in event.items()
            if key not in {"event_type", "kind", "phase", "run_id", "status"}
        }
        payload = (
            json.dumps(
                {
                    "event_id": str(uuid4()),
                    "timestamp": datetime.now(UTC).isoformat(),
                    "event_type": kind,
                    "kind": kind,
                    "run_id": run_id,
                    "phase": phase,
                    "status": str(status) if status is not None else None,
                    "metadata": metadata,
                },
                ensure_ascii=False,
                separators=(",", ":"),
                sort_keys=True,
            ).encode("utf-8")
            + b"\n"
        )
        target = self.run_dir / "events.ndjson"
        with EVENT_FILE_LOCK:
            target.parent.mkdir(parents=True, exist_ok=True)
            with target.open("ab") as handle:
                handle.write(payload)

    def _write(self, owner: str, name: str, data: bytes) -> ArtifactRef:
        target = self.artifacts_dir / _safe_segment(owner) / _safe_segment(name)
        with self._lock:
            atomic_write(target, data)
        reference = ArtifactRef(
            path=target.relative_to(self.run_dir).as_posix(),
            sha256=sha256_bytes(data),
            creator=owner,
        )
        return reference

    def _assert_owner(self, owner: str, name: str) -> None:
        if owner not in self.OWNERS or name not in self.OWNERS[owner]:
            raise ArtifactError(f"Owner {owner!r} cannot write artifact {name!r}")


def serialize_ref(reference: ArtifactRef) -> str:
    return reference.model_dump_json()


class SkillSnapshotManager:
    """Locate, validate, copy, hash, and freeze qa-api plus graphify per run."""

    REQUIRED = ("qa-api", "graphify")

    def __init__(self, fallback_skills_root: Path | None = None) -> None:
        self.fallback_skills_root: Path | None
        if fallback_skills_root is not None:
            reject_sensitive_path(fallback_skills_root)
            resolved_fallback = fallback_skills_root.resolve()
            reject_sensitive_path(resolved_fallback)
            self.fallback_skills_root = resolved_fallback
        else:
            self.fallback_skills_root = None

    def locate(self, workspace: Path, explicit: Path | None = None) -> Path:
        candidates = [explicit, workspace / ".agents" / "skills", self.fallback_skills_root]
        for candidate in candidates:
            if candidate is None:
                continue
            reject_sensitive_path(candidate)
            resolved = candidate.resolve()
            reject_sensitive_path(resolved)
            if all((resolved / skill / "SKILL.md").is_file() for skill in self.REQUIRED):
                return resolved
        raise PolicyError("Could not locate sibling qa-api and graphify skills in the allowed locations")

    def create(self, workspace: Path, run_dir: Path, *, explicit: Path | None = None) -> tuple[Path, str]:
        reject_sensitive_path(workspace)
        reject_sensitive_path(run_dir)
        if explicit is not None:
            reject_sensitive_path(explicit)
        source_root = self.locate(workspace.resolve(), explicit)
        destination = run_dir.resolve() / "skill-snapshot"
        reject_sensitive_path(destination)
        if destination.exists():
            manifest = destination / "snapshot-manifest.json"
            if not manifest.is_file():
                raise PolicyError("Existing skill snapshot lacks its manifest")
            try:
                manifest_value = json.loads(manifest.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError) as error:
                raise PolicyError(f"Existing skill snapshot manifest is invalid: {error}") from error
            actual_hash = sha256_tree(destination, excludes={"snapshot-manifest.json"})
            if manifest_value.get("skill_hash") != actual_hash:
                raise PolicyError("Existing skill snapshot hash does not match its immutable manifest")
            return destination, actual_hash
        destination.mkdir(parents=True, exist_ok=False)
        copied: list[dict[str, str]] = []
        for skill in self.REQUIRED:
            source = source_root / skill
            for path in source.rglob("*"):
                if path.is_symlink() or path.is_junction():
                    raise PolicyError("Skill snapshot rejects symbolic links and junctions")
            target = destination / "skills" / skill
            shutil.copytree(source, target, copy_function=shutil.copy2)
            for path in sorted(item for item in target.rglob("*") if item.is_file()):
                copied.append(
                    {
                        "path": path.relative_to(destination).as_posix(),
                        "sha256": sha256_file(path),
                    }
                )
        skill_hash = sha256_tree(destination)
        manifest_value = {
            "schema_version": 1,
            "source_root": str(source_root),
            "created_at": datetime.now(UTC).isoformat(),
            "skill_hash": skill_hash,
            "files": copied,
        }
        atomic_write(destination / "snapshot-manifest.json", canonical_json(manifest_value))
        self._freeze(destination)
        return destination, skill_hash

    @staticmethod
    def _freeze(root: Path) -> None:
        for path in root.rglob("*"):
            if path.is_file():
                path.chmod(stat.S_IREAD)


class RunRegistry:
    """Local ignored index that lets the CLI find workspace-scoped checkpoints."""

    def __init__(self, root: Path, *, state_home: bool = False) -> None:
        resolved = root.resolve()
        self.path = (resolved if state_home else resolved / ".qa-agents") / "registry.json"

    def register(self, run_id: str, metadata: dict[str, Any]) -> None:
        with _REGISTRY_LOCK:
            values = self._read()
            values[run_id] = {"updated_at": datetime.now(UTC).isoformat(), **metadata}
            atomic_write(self.path, canonical_json(values))

    def update(self, run_id: str, **metadata: Any) -> None:
        current = self.get(run_id)
        self.register(run_id, {**current, **metadata})

    def get(self, run_id: str) -> dict[str, Any]:
        values = self._read()
        if run_id not in values:
            raise RunNotFoundError(f"Run not found: {run_id}")
        return dict(values[run_id])

    def list(self) -> dict[str, dict[str, Any]]:
        return {key: dict(value) for key, value in self._read().items()}

    def _read(self) -> dict[str, dict[str, Any]]:
        if not self.path.exists():
            return {}
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as error:
            raise ArtifactError(f"Run registry is invalid: {error}") from error
        if not isinstance(raw, dict):
            raise ArtifactError("Run registry root must be an object")
        return {str(key): dict(value) for key, value in raw.items() if isinstance(value, dict)}


def _safe_segment(value: str) -> str:
    if not value or value in {".", ".."} or any(character in value for character in ("/", "\\", ":")):
        raise SecurityViolation(f"Unsafe artifact segment: {value!r}")
    return value
