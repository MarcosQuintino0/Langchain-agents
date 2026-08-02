"""Static validation, Cypress execution, and triage contracts."""

from __future__ import annotations

from enum import StrEnum
from typing import Literal, Self

from pydantic import Field, model_validator

from qa_agents.schemas.base import NonEmptyText, StrictModel


class CommandResult(StrictModel):
    command: list[str] = Field(min_length=1)
    exit_code: int
    duration_seconds: float = Field(ge=0)
    stdout: str = ""
    stderr: str = ""
    timed_out: bool = False


class StaticValidationReport(StrictModel):
    schema_version: Literal[1] = 1
    formatter: list[CommandResult] = Field(default_factory=list)
    lint: list[CommandResult] = Field(default_factory=list)
    structural: list[CommandResult] = Field(default_factory=list)
    forbidden_patterns: list[str] = Field(default_factory=list)
    backend_unchanged: bool = True
    ownership_valid: bool = True
    manifest_unchanged: bool = True
    coverage_complete: bool = True
    secrets_found: list[str] = Field(default_factory=list)
    passed: bool


class ExecutionScope(StrictModel):
    name: Literal["changed", "resource", "broad"]
    command: CommandResult
    specs: list[str] = Field(default_factory=list)
    passed: int | None = Field(default=None, ge=0)
    failed: int | None = Field(default=None, ge=0)
    skipped: int | None = Field(default=None, ge=0)


class CypressExecutionReport(StrictModel):
    schema_version: Literal[1] = 1
    backend_hash: str = Field(pattern=r"^[a-f0-9]{64}$")
    environment: dict[str, str] = Field(default_factory=dict)
    seed: str | None = None
    scopes: list[ExecutionScope] = Field(default_factory=list)
    backend_available: bool = True
    backend_unchanged: bool = True
    workspace_unchanged: bool = True
    ownership_valid: bool = True
    manifest_unchanged: bool = True
    executed: bool = True
    blocker: str | None = None
    coverage_report: CommandResult | None = None
    coverage_complete: bool | None = None


class FailureClassification(StrEnum):
    TEST_DEFECT = "test_defect"
    INFRASTRUCTURE = "infrastructure"
    ENVIRONMENT = "environment"
    PRODUCT_DEFECT = "product_defect"
    CONTRACT_UNCERTAINTY = "contract_uncertainty"
    INCONCLUSIVE = "inconclusive"


class FailureAnalysis(StrictModel):
    endpoint_id: NonEmptyText
    spec: NonEmptyText
    title: NonEmptyText
    target_id: NonEmptyText
    evidence: NonEmptyText
    expectation: NonEmptyText
    observed: NonEmptyText
    classification: FailureClassification
    confidence: float = Field(ge=0, le=1)
    probable_cause: NonEmptyText
    recommended_action: NonEmptyText
    rerun_required: bool
    may_tag_bug: bool = False

    @model_validator(mode="after")
    def bug_tag_requires_confirmed_product_classification(self) -> Self:
        if self.may_tag_bug and self.classification != FailureClassification.PRODUCT_DEFECT:
            raise ValueError("@bug is allowed only for a confirmed product_defect classification")
        return self


class ExecutionAnalysis(StrictModel):
    schema_version: Literal[1] = 1
    failures: list[FailureAnalysis] = Field(default_factory=list)
    summary: NonEmptyText
