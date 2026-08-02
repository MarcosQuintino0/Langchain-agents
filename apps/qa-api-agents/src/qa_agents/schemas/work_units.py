"""Builder ownership and patch contracts."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, field_validator, model_validator

from qa_agents.schemas.base import NonEmptyText, StrictModel, normalize_public_relative_path
from qa_agents.schemas.coverage import Category, CoverageManifest, CoveragePlan


def _relative_owned_path(value: str) -> str:
    return normalize_public_relative_path(value)


class WorkUnit(StrictModel):
    work_unit_id: NonEmptyText
    resource: NonEmptyText
    target_ids: list[str] = Field(min_length=1, max_length=96)
    owned_paths: list[str] = Field(min_length=1, max_length=32)
    assigned_source_paths: list[str] = Field(default_factory=list, max_length=128)

    @field_validator("owned_paths", "assigned_source_paths")
    @classmethod
    def safe_paths(cls, values: list[str]) -> list[str]:
        return [_relative_owned_path(value) for value in values]


class WorkUnits(StrictModel):
    schema_version: Literal[1] = 1
    foundation_owned_paths: list[str] = Field(default_factory=list, max_length=128)
    units: list[WorkUnit] = Field(min_length=1, max_length=4096)

    @field_validator("foundation_owned_paths")
    @classmethod
    def safe_foundation_paths(cls, values: list[str]) -> list[str]:
        return [_relative_owned_path(value) for value in values]

    @model_validator(mode="after")
    def owners_do_not_overlap(self) -> WorkUnits:
        identifiers = [unit.work_unit_id for unit in self.units]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("work_unit_id values must be unique")
        owners: list[tuple[str, str]] = [("foundation", path) for path in self.foundation_owned_paths]
        for unit in self.units:
            owners.extend((unit.work_unit_id, path) for path in unit.owned_paths)
        for index, (left_owner, left) in enumerate(owners):
            for right_owner, right in owners[index + 1 :]:
                if left_owner == right_owner:
                    continue
                if left == right or left.startswith(f"{right}/") or right.startswith(f"{left}/"):
                    raise ValueError(f"builder path collision: {left_owner}:{left} <-> {right_owner}:{right}")
        return self


class FilePatch(StrictModel):
    path: str
    content: str
    operation: Literal["create", "replace"] = "create"

    @field_validator("path")
    @classmethod
    def safe_path(cls, value: str) -> str:
        return _relative_owned_path(value)


class PlanChangeRequest(StrictModel):
    target_id: NonEmptyText
    endpoint_id: NonEmptyText
    category: Category
    spec_path: str
    reason: NonEmptyText
    normative_effect: NonEmptyText
    evidence: NonEmptyText
    requires_replan: bool = False

    @field_validator("spec_path")
    @classmethod
    def spec_path_is_safe(cls, value: str) -> str:
        return _relative_owned_path(value)


class PlanChangeApproval(StrictModel):
    action: Literal["approve_plan_change"]
    target_ids: list[NonEmptyText] = Field(min_length=1)
    approved_by: NonEmptyText | None = None

    @field_validator("target_ids")
    @classmethod
    def target_ids_are_unique(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("plan-change approval target_ids must be unique")
        return values


class BuilderResult(StrictModel):
    schema_version: Literal[1] = 1
    mode: Literal["foundation", "resource"]
    work_unit_id: str | None = None
    files: list[FilePatch] = Field(default_factory=list)
    implemented_target_ids: list[str] = Field(default_factory=list)
    plan_change_requests: list[PlanChangeRequest] = Field(default_factory=list)
    success: bool = True
    errors: list[str] = Field(default_factory=list)

    @model_validator(mode="after")
    def resource_has_assignment(self) -> BuilderResult:
        if self.mode == "resource" and not self.work_unit_id:
            raise ValueError("resource builder result requires work_unit_id")
        return self


class PlanningResult(StrictModel):
    """One validated planner response, later persisted as separate owned artifacts."""

    schema_version: Literal[1] = 1
    coverage_plan: CoveragePlan
    work_units: WorkUnits
    manifests: dict[str, CoverageManifest]
    handlers_manifest: dict[str, object] | None = None

    @model_validator(mode="after")
    def work_units_cover_every_planned_target(self) -> PlanningResult:
        assigned = [target_id for unit in self.work_units.units for target_id in unit.target_ids]
        if len(assigned) != len(set(assigned)):
            raise ValueError("a target may belong to only one work unit")
        expected = {
            target.target_id
            for target in self.coverage_plan.targets
            if target.status.value in {"planned", "coberta"}
        }
        if set(assigned) != expected:
            missing = sorted(expected - set(assigned))
            extra = sorted(set(assigned) - expected)
            raise ValueError(f"work-unit target mismatch; missing={missing}, extra={extra}")
        unit_by_target = {target_id: unit for unit in self.work_units.units for target_id in unit.target_ids}
        for target in self.coverage_plan.targets:
            if target.target_id not in expected:
                continue
            unit = unit_by_target[target.target_id]
            if unit.resource != target.resource:
                raise ValueError(
                    "work-unit resource differs from its assigned target; "
                    f"target={target.target_id}, unit={unit.work_unit_id}"
                )
            assert target.spec_path is not None
            spec = target.spec_path.casefold()
            owned = [path.casefold() for path in unit.owned_paths]
            if not any(spec == path or spec.startswith(f"{path}/") for path in owned):
                raise ValueError(f"target spec_path is outside its work unit; target={target.target_id}")
        split_endpoints: list[str] = []
        for endpoint in self.coverage_plan.endpoints:
            owners = {
                unit_by_target[target.target_id].work_unit_id
                for target in endpoint.targets
                if target.target_id in expected
            }
            if len(owners) != 1:
                split_endpoints.append(endpoint.endpoint_id)
        if split_endpoints:
            raise ValueError(
                f"every endpoint must resolve to exactly one work unit; endpoints={split_endpoints}"
            )
        resources = {endpoint.targets[0].resource for endpoint in self.coverage_plan.endpoints}
        if resources != set(self.manifests):
            raise ValueError("planner must return exactly one manifest for every planned resource")
        if any(resource != manifest.recurso for resource, manifest in self.manifests.items()):
            raise ValueError("manifest key and recurso must match")
        return self
