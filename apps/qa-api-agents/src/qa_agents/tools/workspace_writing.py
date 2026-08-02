"""Single-writer, ownership-aware mutation boundary for the public Cypress workspace."""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any, Literal

from pydantic import Field

from qa_agents.artifacts import ArtifactStore, atomic_write, canonical_json, serialize_ref, sha256_bytes
from qa_agents.exceptions import SecurityViolation
from qa_agents.schemas.base import StrictModel
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.work_units import FilePatch, PlanChangeRequest
from qa_agents.tools.filesystem import (
    PathBoundary,
    assert_manifest_hashes,
    manifest_hashes,
    normalize_relative_path,
    path_is_owned,
    paths_overlap,
    validate_ownership_map,
)
from qa_agents.tools.security import assert_no_secrets, sanitize_text, secure_tree_hash

_RESERVED_WRITE_ROOTS = frozenset({".agents", ".git", ".venv", "node_modules"})
_CYPRESS_SPEC_SUFFIXES = (".cy.cjs", ".cy.js", ".cy.jsx", ".cy.mjs", ".cy.ts", ".cy.tsx")


def _normalize_writable_path(value: str) -> str:
    normalized = normalize_relative_path(value)
    if normalized.split("/", 1)[0].casefold() in _RESERVED_WRITE_ROOTS:
        raise SecurityViolation("Owned paths cannot include repository metadata or run state")
    return normalized


def _resource_has_specs(root: Path) -> bool:
    return any(
        path.is_file()
        and not path.is_symlink()
        and not path.is_junction()
        and path.name.casefold().endswith(_CYPRESS_SPEC_SUFFIXES)
        for path in root.rglob("*")
    )


class PlanArtifactWriteInput(StrictModel):
    name: Literal["coverage-plan.json", "work-units.json", "handlers-proposal.json", "manifest-index.json"]
    payload: dict[str, Any]


class ManifestWriteInput(StrictModel):
    path: str = Field(min_length=1, max_length=1024)
    payload: dict[str, Any]


class OwnedPatchInput(StrictModel):
    patches: list[FilePatch] = Field(min_length=1)


class PlanChangeInput(PlanChangeRequest):
    pass


class ApprovedPatchInput(StrictModel):
    finding_id: str = Field(min_length=1, max_length=256)
    patches: list[FilePatch] = Field(min_length=1)


class FindingReadInput(StrictModel):
    finding_id: str = Field(min_length=1, max_length=256)


class WorkspaceWriter:
    """Apply complete-file patches only within an exclusive ownership allocation."""

    def __init__(
        self,
        *,
        cypress: Path,
        backend: Path,
        owner_id: str,
        owned_paths: Sequence[str],
        ownership: Mapping[str, Sequence[str]],
        expected_backend_hash: str,
        max_files_per_patch: int,
        max_patch_bytes: int,
        artifact_store: ArtifactStore | None = None,
        manifest_baseline: Mapping[str, str] | None = None,
        approved_findings: Mapping[str, ApprovedFinding] | None = None,
        plan_change_requests: list[PlanChangeRequest] | None = None,
    ) -> None:
        self.cypress = PathBoundary(cypress)
        self.backend = PathBoundary(backend)
        if paths_overlap(self.cypress.root, self.backend.root):
            raise SecurityViolation("Writable Cypress root must not overlap the read-only backend")
        if not owner_id.strip():
            raise SecurityViolation("Writer owner id cannot be empty")
        if max_files_per_patch <= 0 or max_patch_bytes <= 0:
            raise SecurityViolation("Patch limits must be positive")
        if len(expected_backend_hash) != 64 or any(
            character not in "0123456789abcdef" for character in expected_backend_hash
        ):
            raise SecurityViolation("Expected backend hash is invalid")
        self.owner_id = owner_id
        self.owned_paths = tuple(_normalize_writable_path(path) for path in owned_paths)
        self.ownership = {
            owner: tuple(_normalize_writable_path(path) for path in paths)
            for owner, paths in ownership.items()
        }
        validate_ownership_map(self.ownership)
        if (
            self.owned_paths
            and self.owner_id in self.ownership
            and {path.casefold() for path in self.owned_paths}
            != {path.casefold() for path in self.ownership[self.owner_id]}
        ):
            raise SecurityViolation("Writer owned paths do not match the global ownership map")
        self.expected_backend_hash = expected_backend_hash
        self.max_files_per_patch = max_files_per_patch
        self.max_patch_bytes = max_patch_bytes
        self.artifact_store = artifact_store
        self.manifest_baseline = dict(
            manifest_hashes(self.cypress.root) if manifest_baseline is None else manifest_baseline
        )
        self.approved_findings = dict(approved_findings or {})
        if any(key != finding.finding_id for key, finding in self.approved_findings.items()):
            raise SecurityViolation("Approved finding map keys must match finding ids")
        self.plan_change_requests = plan_change_requests if plan_change_requests is not None else []

    def apply_owned(self, values: OwnedPatchInput) -> dict[str, Any]:
        return self._apply(
            values.patches,
            owned_paths=self.owned_paths,
            enforce_current_owner=True,
            dry_run=False,
        )

    def apply_approved(self, values: ApprovedPatchInput) -> dict[str, Any]:
        finding = self.approved_findings.get(values.finding_id)
        if finding is None:
            raise SecurityViolation("Repair patch has no approved finding")
        return self._apply(
            values.patches,
            owned_paths=tuple(finding.owned_paths),
            enforce_current_owner=False,
            dry_run=False,
        )

    def validate_approved(self, values: ApprovedPatchInput) -> dict[str, Any]:
        """Run every repair boundary check without mutating the consumer tree."""

        finding = self.approved_findings.get(values.finding_id)
        if finding is None:
            raise SecurityViolation("Repair patch has no approved finding")
        return self._apply(
            values.patches,
            owned_paths=tuple(finding.owned_paths),
            enforce_current_owner=False,
            dry_run=True,
        )

    def write_manifest(self, values: ManifestWriteInput) -> dict[str, Any]:
        relative = _normalize_writable_path(values.path)
        if not relative.endswith("/_support/cobertura.json"):
            raise SecurityViolation("Planner may write only _support/cobertura.json manifests")
        manifest_owned_paths = self.owned_paths
        if self.owner_id == "planner" and not manifest_owned_paths:
            manifest_owned_paths = (relative,)
        if not path_is_owned(relative, manifest_owned_paths):
            raise SecurityViolation("Manifest is outside planner ownership")
        target = self.cypress.writable(relative, owned_paths=manifest_owned_paths)
        if target.exists() and not target.is_file():
            raise SecurityViolation("Coverage manifest target must be a regular file")
        original = target.read_bytes() if target.is_file() else None
        resource_root = target.parent.parent
        if original is None and resource_root.exists() and _resource_has_specs(resource_root):
            raise SecurityViolation("Coverage manifest must be created before the first resource spec")
        data = canonical_json(values.payload)
        assert_no_secrets(data.decode("utf-8"), label="coverage manifest")
        self._assert_backend_hash()
        try:
            atomic_write(target, data)
            self._assert_backend_hash()
        except Exception:
            self._rollback((target,), {target: original})
            raise
        self.manifest_baseline = manifest_hashes(self.cypress.root)
        return {"path": relative, "sha256": sha256_bytes(data), "bytes": len(data)}

    def write_plan_artifact(self, values: PlanArtifactWriteInput) -> str:
        if self.artifact_store is None:
            raise SecurityViolation("No run artifact store was configured")
        assert_no_secrets(
            canonical_json(values.payload).decode("utf-8"),
            label=f"planner artifact {values.name}",
        )
        reference = self.artifact_store.write_json("planner", values.name, values.payload)
        return serialize_ref(reference)

    def request_plan_change(self, values: PlanChangeInput) -> dict[str, Any]:
        assert_no_secrets(values.model_dump_json(), label="plan change request")
        request = PlanChangeRequest.model_validate(values.model_dump())
        self.plan_change_requests.append(request)
        if self.artifact_store is not None:
            self.artifact_store.append_event(
                {
                    "kind": "plan_change_requested",
                    "owner": self.owner_id,
                    "target_id": request.target_id,
                }
            )
        return {"accepted": True, "target_id": request.target_id}

    def approved_finding(self, values: FindingReadInput) -> str:
        finding = self.approved_findings.get(values.finding_id)
        if finding is None:
            raise SecurityViolation("Finding was not approved for repair")
        return sanitize_text(finding.model_dump_json())

    def verify_guards(self) -> dict[str, bool]:
        self._assert_backend_hash()
        assert_manifest_hashes(self.cypress.root, self.manifest_baseline)
        return {"backend_unchanged": True, "manifest_unchanged": True, "ownership_valid": True}

    def _apply(
        self,
        patches: Sequence[FilePatch],
        *,
        owned_paths: Sequence[str],
        enforce_current_owner: bool,
        dry_run: bool,
    ) -> dict[str, Any]:
        if len(patches) > self.max_files_per_patch:
            raise SecurityViolation("Patch exceeds the configured file count")
        encoded = [patch.content.encode("utf-8") for patch in patches]
        if sum(len(content) for content in encoded) > self.max_patch_bytes:
            raise SecurityViolation("Patch exceeds the configured byte limit")
        normalized = [_normalize_writable_path(patch.path) for patch in patches]
        if len(normalized) != len({path.casefold() for path in normalized}):
            raise SecurityViolation("Patch contains the same path more than once")

        self._assert_backend_hash()
        assert_manifest_hashes(self.cypress.root, self.manifest_baseline)
        prepared: list[tuple[FilePatch, str, Path, bytes, bool]] = []
        for patch, relative, content in zip(patches, normalized, encoded, strict=True):
            if relative.casefold().endswith("/_support/cobertura.json"):
                raise SecurityViolation("Builders and repairers cannot alter the coverage manifest")
            assert_no_secrets(patch.content, label=f"patch {relative}")
            target = self.cypress.writable(relative, owned_paths=owned_paths)
            if enforce_current_owner:
                self._assert_exclusive_owner(relative)
            else:
                self._assert_allocated(relative)
            write_required = True
            if patch.operation == "create" and target.exists():
                if target.is_file() and target.read_bytes() == content:
                    write_required = False
                else:
                    raise SecurityViolation(f"Create patch would overwrite an existing file: {relative}")
            if patch.operation == "replace" and not target.is_file():
                raise SecurityViolation(f"Replace patch target does not exist: {relative}")
            if patch.operation == "replace" and target.read_bytes() == content:
                write_required = False
            prepared.append((patch, relative, target, content, write_required))

        results = [
            {
                "path": relative,
                "sha256": sha256_bytes(content),
                "bytes": len(content),
                "changed": write_required,
            }
            for _, relative, _, content, write_required in prepared
        ]
        if dry_run:
            self._assert_backend_hash()
            assert_manifest_hashes(self.cypress.root, self.manifest_baseline)
            return {"files": results, **self.verify_guards()}

        originals: dict[Path, bytes | None] = {
            target: target.read_bytes() if target.is_file() else None for _, _, target, _, _ in prepared
        }
        written: list[Path] = []
        try:
            for _, relative, target, content, write_required in prepared:
                if write_required:
                    atomic_write(target, content)
                    written.append(target)
                elif not target.is_file() or target.read_bytes() != content:
                    raise SecurityViolation(
                        f"Idempotent create target changed during patch application: {relative}"
                    )
            self._assert_backend_hash()
            assert_manifest_hashes(self.cypress.root, self.manifest_baseline)
        except Exception:
            self._rollback(written, originals)
            raise

        if self.artifact_store is not None:
            self.artifact_store.append_event(
                {
                    "kind": "owned_patch_applied",
                    "owner": self.owner_id,
                    "paths": [str(item["path"]) for item in results if item["changed"]],
                }
            )
        return {"files": results, **self.verify_guards()}

    def _assert_exclusive_owner(self, relative: str) -> None:
        matching = {owner for owner, paths in self.ownership.items() if path_is_owned(relative, paths)}
        if matching and matching != {self.owner_id}:
            raise SecurityViolation("Patch path belongs to another writer")
        if not matching and not path_is_owned(relative, self.owned_paths):
            raise SecurityViolation("Patch path has no ownership allocation")

    def _assert_allocated(self, relative: str) -> None:
        matching = {owner for owner, paths in self.ownership.items() if path_is_owned(relative, paths)}
        if not matching:
            raise SecurityViolation("Repair patch path has no ownership allocation")

    def _assert_backend_hash(self) -> None:
        if secure_tree_hash(self.backend.root) != self.expected_backend_hash:
            raise SecurityViolation("Read-only backend hash changed")

    @staticmethod
    def _rollback(written: Sequence[Path], originals: Mapping[Path, bytes | None]) -> None:
        for path in reversed(written):
            original = originals[path]
            if original is None:
                path.unlink(missing_ok=True)
            else:
                atomic_write(path, original)
