"""Coverage planning and oracle contracts."""

from __future__ import annotations

from enum import StrEnum
from typing import Literal

from pydantic import Field, field_validator, model_validator

from qa_agents.schemas.base import NonEmptyText, SourceRef, StrictModel, normalize_public_relative_path


class Category(StrEnum):
    CAT01 = "CAT-01"
    CAT02 = "CAT-02"
    CAT03 = "CAT-03"
    CAT04 = "CAT-04"
    CAT05 = "CAT-05"
    CAT06 = "CAT-06"
    CAT07 = "CAT-07"
    CAT08 = "CAT-08"
    CAT09 = "CAT-09"
    CAT10 = "CAT-10"
    CAT11 = "CAT-11"
    CAT12 = "CAT-12"


class TargetStatus(StrEnum):
    PLANNED = "planned"
    NOT_APPLICABLE = "naoAplica"
    PENDING = "pendente"
    BLOCKED = "bloqueada"
    COVERED = "coberta"


class Oracle(StrictModel):
    expected_behavior: NonEmptyText
    detectable_defect: NonEmptyText
    response_proof: NonEmptyText
    state_proof: NonEmptyText
    executor_identity: NonEmptyText
    observer_identity: NonEmptyText
    initial_state: NonEmptyText
    test_data: NonEmptyText
    cleanup: NonEmptyText


class CoverageTarget(StrictModel):
    target_id: NonEmptyText
    endpoint_id: NonEmptyText
    resource: NonEmptyText
    category: Category
    subject: NonEmptyText
    status: TargetStatus
    source: SourceRef
    oracle: Oracle | None = None
    justification: str | None = None
    layer_target: Literal["API integrada"] = "API integrada"
    spec_path: str | None = None

    @field_validator("spec_path")
    @classmethod
    def spec_path_is_safe(cls, value: str | None) -> str | None:
        return normalize_public_relative_path(value) if value is not None else None

    @model_validator(mode="after")
    def status_has_required_evidence(self) -> CoverageTarget:
        if self.status in {TargetStatus.PLANNED, TargetStatus.COVERED} and self.oracle is None:
            raise ValueError("applicable target requires an oracle")
        if self.status in {TargetStatus.PLANNED, TargetStatus.COVERED} and self.spec_path is None:
            raise ValueError("applicable target requires a safe spec_path")
        if (
            self.status in {TargetStatus.NOT_APPLICABLE, TargetStatus.PENDING, TargetStatus.BLOCKED}
            and not self.justification
        ):
            raise ValueError("non-planned target requires a specific justification")
        return self


class EndpointCoverage(StrictModel):
    endpoint_id: NonEmptyText
    depth: Literal["completa", "contrato"] = "completa"
    shared_handler: str | None = None
    covered_by: str | None = None
    input_schema: str | None = None
    no_body_reason: str | None = None
    targets: list[CoverageTarget] = Field(min_length=12, max_length=96)

    @model_validator(mode="after")
    def categories_and_depth_are_coherent(self) -> EndpointCoverage:
        categories = {target.category for target in self.targets}
        if set(Category) - categories:
            raise ValueError("every endpoint must account for CAT-01 through CAT-12")
        if self.depth == "contrato" and (not self.shared_handler or not self.covered_by):
            raise ValueError("contract depth requires shared_handler and covered_by")
        cat01 = [target for target in self.targets if target.category == Category.CAT01]
        if any(target.status == TargetStatus.NOT_APPLICABLE for target in cat01):
            raise ValueError("CAT-01 is always applicable")
        cat08 = [target for target in self.targets if target.category == Category.CAT08]
        if cat08 and all(target.status == TargetStatus.NOT_APPLICABLE for target in cat08):
            raise ValueError("CAT-08 cannot be entirely not applicable for a confirmed endpoint")
        return self


class HandlerProposal(StrictModel):
    handler: NonEmptyText
    champion_resource: NonEmptyText
    source: SourceRef


class CoveragePlan(StrictModel):
    schema_version: Literal[1] = 1
    discovery_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    endpoints: list[EndpointCoverage] = Field(min_length=1, max_length=4096)
    handler_proposals: list[HandlerProposal] = Field(default_factory=list, max_length=1024)

    @model_validator(mode="after")
    def identities_are_globally_unique(self) -> CoveragePlan:
        endpoint_ids = [endpoint.endpoint_id for endpoint in self.endpoints]
        target_ids = [target.target_id for endpoint in self.endpoints for target in endpoint.targets]
        if len(endpoint_ids) != len(set(endpoint_ids)):
            raise ValueError("coverage endpoint_id values must be unique")
        if len(target_ids) != len(set(target_ids)):
            raise ValueError("coverage target_id values must be globally unique")
        return self

    @property
    def targets(self) -> list[CoverageTarget]:
        return [target for endpoint in self.endpoints for target in endpoint.targets]


class CoverageManifestEndpoint(StrictModel):
    """Exact `_support/cobertura.json` endpoint contract consumed by qa-api."""

    endpoint: NonEmptyText
    cats: list[Category]
    naoAplica: dict[Category, NonEmptyText] = Field(default_factory=dict)
    schemaEntrada: str | None = None
    semCorpo: str | None = None
    campos: dict[str, str | dict[str, str]] = Field(default_factory=dict)

    @field_validator("cats")
    @classmethod
    def categories_are_unique(cls, values: list[Category]) -> list[Category]:
        if len(values) != len(set(values)):
            raise ValueError("manifest cats must be unique")
        return values

    @model_validator(mode="after")
    def accounts_for_the_catalog(self) -> CoverageManifestEndpoint:
        applicable = set(self.cats)
        inapplicable = set(self.naoAplica)
        if applicable & inapplicable:
            raise ValueError("manifest category cannot be both cats and naoAplica")
        if applicable | inapplicable != set(Category):
            raise ValueError("manifest endpoint must account for CAT-01 through CAT-12")
        if Category.CAT01 not in applicable:
            raise ValueError("CAT-01 must remain applicable in the manifest")
        if Category.CAT08 not in applicable:
            raise ValueError("CAT-08 must include an access target for every confirmed endpoint")
        if any(len(reason.strip()) < 12 for reason in self.naoAplica.values()):
            raise ValueError("naoAplica requires a specific justification")
        method = self.endpoint.split(maxsplit=1)[0].upper()
        if method in {"POST", "PUT", "PATCH"} and not (self.schemaEntrada or self.semCorpo):
            raise ValueError("write endpoint requires schemaEntrada or semCorpo")
        return self


class CoverageManifest(StrictModel):
    """Planner-owned canonical manifest, using the skill's public field names."""

    recurso: NonEmptyText
    endpoints: list[CoverageManifestEndpoint] = Field(min_length=1, max_length=4096)
    profundidade: Literal["completa", "contrato"] = "completa"
    handlerCompartilhado: str | None = None
    handlerCobertoPor: str | None = None
    subDominios: list[dict[str, object]] = Field(default_factory=list)

    @model_validator(mode="after")
    def endpoints_and_depth_are_coherent(self) -> CoverageManifest:
        values = [item.endpoint for item in self.endpoints]
        if len(values) != len(set(values)):
            raise ValueError("manifest endpoints must be unique")
        if self.profundidade == "contrato" and not (self.handlerCompartilhado and self.handlerCobertoPor):
            raise ValueError("contract-depth manifest requires shared handler and champion")
        return self
