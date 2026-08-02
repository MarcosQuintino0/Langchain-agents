"""Planner materialization and single-writer patch enforcement."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

from qa_agents.artifacts import ArtifactStore, atomic_write, canonical_json
from qa_agents.config import LimitsConfig
from qa_agents.exceptions import ArtifactError, SecurityViolation
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.work_units import BuilderResult, PlanningResult
from qa_agents.tools.filesystem import PathBoundary
from qa_agents.tools.filesystem import manifest_hashes as capture_manifest_hashes
from qa_agents.tools.security import assert_no_secrets
from qa_agents.tools.workspace_writing import (
    ApprovedPatchInput,
    ManifestWriteInput,
    OwnedPatchInput,
    PlanArtifactWriteInput,
    WorkspaceWriter,
)


def api_root(cypress_path: Path) -> Path:
    """Return the consumer API spec root without searching outside its explicit root."""

    standard = cypress_path / "cypress" / "e2e" / "apis"
    compact = cypress_path / "e2e" / "apis"
    if compact.exists() and not standard.exists():
        return compact
    return standard


def materialize_planning(
    result: PlanningResult,
    *,
    store: ArtifactStore,
    workspace: Path,
    cypress_path: Path,
    backend_path: Path,
    expected_backend_hash: str,
    limits: LimitsConfig,
    manifest_baseline: Mapping[str, str] | None = None,
) -> dict[str, Any]:
    """Persist planner-owned outputs through the guarded single-writer boundary."""

    baseline_before = dict(
        capture_manifest_hashes(cypress_path) if manifest_baseline is None else manifest_baseline
    )
    writer = WorkspaceWriter(
        cypress=cypress_path,
        backend=backend_path,
        owner_id="planner",
        owned_paths=(),
        ownership={},
        expected_backend_hash=expected_backend_hash,
        max_files_per_patch=limits.max_files_per_patch,
        max_patch_bytes=limits.max_patch_bytes,
        artifact_store=store,
        manifest_baseline=baseline_before,
    )
    plan_ref = writer.write_plan_artifact(
        PlanArtifactWriteInput(
            name="coverage-plan.json", payload=result.coverage_plan.model_dump(mode="json")
        )
    )
    units_ref = writer.write_plan_artifact(
        PlanArtifactWriteInput(name="work-units.json", payload=result.work_units.model_dump(mode="json"))
    )
    manifest_paths: dict[str, str] = {}
    manifest_hashes: dict[str, str] = {}
    previous_hashes: dict[str, str | None] = {}
    root = api_root(cypress_path.resolve())
    for resource, manifest in sorted(result.manifests.items()):
        safe_resource = _safe_resource(resource)
        if manifest.recurso != resource:
            raise ArtifactError(f"Manifest resource mismatch for {resource}")
        path = root / safe_resource / "_support" / "cobertura.json"
        relative = path.relative_to(cypress_path.resolve()).as_posix()
        previous_hashes[resource] = baseline_before.get(relative)
        written = writer.write_manifest(
            ManifestWriteInput(
                path=relative,
                payload=manifest.model_dump(mode="json", exclude_none=True),
            )
        )
        manifest_paths[resource] = str(path)
        manifest_hashes[resource] = str(written["sha256"])

    if result.handlers_manifest is not None:
        relative_handlers = ".agents/config/qa-api/handlers.json"
        handlers_path = PathBoundary(workspace).writable(relative_handlers, owned_paths=(relative_handlers,))
        existing: dict[str, Any] = {}
        if handlers_path.is_file():
            parsed = json.loads(handlers_path.read_text(encoding="utf-8"))
            if not isinstance(parsed, dict):
                raise ArtifactError("Existing handlers.json must contain an object")
            existing = parsed
        merged = _merge_handlers(existing, result.handlers_manifest)
        encoded_handlers = canonical_json(merged)
        assert_no_secrets(encoded_handlers.decode("utf-8"), label="handlers manifest")
        atomic_write(handlers_path, encoded_handlers)
    proposal_ref = writer.write_plan_artifact(
        PlanArtifactWriteInput(
            name="handlers-proposal.json",
            payload={
                "proposals": [
                    proposal.model_dump(mode="json") for proposal in result.coverage_plan.handler_proposals
                ],
                "materialized": result.handlers_manifest is not None,
            },
        )
    )
    index = {
        "manifest_paths": manifest_paths,
        "manifest_hashes": manifest_hashes,
        "previous_hashes": previous_hashes,
    }
    index_ref = writer.write_plan_artifact(PlanArtifactWriteInput(name="manifest-index.json", payload=index))
    return {
        "coverage_plan_ref": plan_ref,
        "work_units_ref": units_ref,
        "manifest_index_ref": index_ref,
        "handlers_proposal_ref": proposal_ref,
        "manifest_baseline": dict(writer.manifest_baseline),
        **index,
    }


def apply_builder_result(
    result: BuilderResult,
    *,
    cypress_path: Path,
    backend_path: Path,
    owner_id: str,
    owned_paths: Sequence[str],
    ownership: Mapping[str, Sequence[str]],
    expected_backend_hash: str,
    manifest_baseline: Mapping[str, str],
    store: ArtifactStore,
    limits: LimitsConfig,
) -> list[str]:
    if not result.files:
        return []
    writer = WorkspaceWriter(
        cypress=cypress_path,
        backend=backend_path,
        owner_id=owner_id,
        owned_paths=owned_paths,
        ownership=ownership,
        expected_backend_hash=expected_backend_hash,
        max_files_per_patch=limits.max_files_per_patch,
        max_patch_bytes=limits.max_patch_bytes,
        artifact_store=store,
        manifest_baseline=manifest_baseline,
    )
    applied = writer.apply_owned(OwnedPatchInput(patches=result.files))
    return [str(item["path"]) for item in applied["files"] if item["changed"]]


def validate_repair_patches(
    finding: ApprovedFinding,
    patches: list[Any],
    *,
    cypress_path: Path,
    backend_path: Path,
    ownership: Mapping[str, Sequence[str]],
    expected_backend_hash: str,
    manifest_baseline: Mapping[str, str],
    store: ArtifactStore,
    limits: LimitsConfig,
) -> list[str]:
    """Validate a complete repair action and return only effective file deltas."""

    writer = WorkspaceWriter(
        cypress=cypress_path,
        backend=backend_path,
        owner_id="repairer",
        owned_paths=(),
        ownership=ownership,
        expected_backend_hash=expected_backend_hash,
        max_files_per_patch=limits.max_files_per_patch,
        max_patch_bytes=limits.max_patch_bytes,
        artifact_store=store,
        manifest_baseline=manifest_baseline,
        approved_findings={finding.finding_id: finding},
    )
    validated = writer.validate_approved(ApprovedPatchInput(finding_id=finding.finding_id, patches=patches))
    changed = [str(item["path"]) for item in validated["files"] if item["changed"]]
    if not changed:
        raise SecurityViolation("Repair action produced no effective file change")
    return changed


def apply_repair_patches(
    finding: ApprovedFinding,
    patches: list[Any],
    *,
    cypress_path: Path,
    backend_path: Path,
    ownership: Mapping[str, Sequence[str]],
    expected_backend_hash: str,
    manifest_baseline: Mapping[str, str],
    store: ArtifactStore,
    limits: LimitsConfig,
) -> list[str]:
    writer = WorkspaceWriter(
        cypress=cypress_path,
        backend=backend_path,
        owner_id="repairer",
        owned_paths=(),
        ownership=ownership,
        expected_backend_hash=expected_backend_hash,
        max_files_per_patch=limits.max_files_per_patch,
        max_patch_bytes=limits.max_patch_bytes,
        artifact_store=store,
        manifest_baseline=manifest_baseline,
        approved_findings={finding.finding_id: finding},
    )
    applied = writer.apply_approved(ApprovedPatchInput(finding_id=finding.finding_id, patches=patches))
    changed = [str(item["path"]) for item in applied["files"] if item["changed"]]
    if not changed:
        raise SecurityViolation("Repair action produced no effective file change")
    return changed


def _safe_resource(value: str) -> str:
    path = Path(value)
    if not value or path.is_absolute() or ".." in path.parts or len(path.parts) != 1:
        raise SecurityViolation(f"Unsafe resource name: {value!r}")
    return value


def _merge_handlers(existing: dict[str, Any], proposed: dict[str, object]) -> dict[str, Any]:
    result = dict(existing)
    old_handlers = result.get("handlers", {})
    new_handlers = proposed.get("handlers", {})
    if not isinstance(old_handlers, dict) or not isinstance(new_handlers, dict):
        raise ArtifactError("handlers.json requires an object named handlers")
    result["handlers"] = {**old_handlers, **new_handlers}
    return result
