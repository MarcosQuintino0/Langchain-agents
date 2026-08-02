"""Offline integrity validation for completed or interrupted runs."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from qa_agents.artifacts import ArtifactStore
from qa_agents.observability import LocalTraceWriter
from qa_agents.schemas.base import ArtifactRef
from qa_agents.tools.security import scan_tree_for_secrets, secure_tree_hash


def validate_run(run_id: str, metadata: dict[str, Any]) -> dict[str, Any]:
    run_dir = Path(metadata["run_dir"]).resolve(strict=True)
    failures: list[dict[str, str]] = []
    checkpoint = run_dir / "checkpoints.sqlite"
    if not checkpoint.is_file():
        failures.append({"code": "checkpoint_missing", "message": "checkpoints.sqlite is missing"})
    for path in run_dir.rglob("*.json"):
        if "skill-snapshot" in path.parts:
            continue
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            failures.append({"code": "invalid_json", "message": path.relative_to(run_dir).as_posix()})
    state_summary = metadata.get("checkpoint_values", {})
    store = ArtifactStore(run_dir)
    for key, value in state_summary.items() if isinstance(state_summary, dict) else []:
        if key.endswith("_ref") and isinstance(value, str):
            try:
                ArtifactRef.model_validate_json(value)
                store.resolve_ref(value)
            except Exception as error:
                failures.append({"code": "artifact_invalid", "message": f"{key}: {type(error).__name__}"})
    backend = Path(metadata["backend_path"])
    expected = state_summary.get("backend_hash") if isinstance(state_summary, dict) else None
    if expected and secure_tree_hash(backend) != expected:
        failures.append({"code": "backend_drift", "message": "Backend hash differs from the checkpoint"})
    try:
        LocalTraceWriter(run_dir, run_id)
    except ValueError as error:
        failures.append({"code": "trajectory_invalid", "message": str(error)})
    for finding in scan_tree_for_secrets(run_dir, max_file_bytes=1_048_576):
        failures.append({"code": "secret_scan", "message": finding})
    vault_paths = [path for path in run_dir.rglob("*") if "vault" in path.name.lower()]
    if vault_paths:
        failures.append({"code": "vault_path", "message": "Run contains a forbidden vault path"})
    return {"run_id": run_id, "valid": not failures, "failures": failures}
