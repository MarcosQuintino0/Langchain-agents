"""Independent semantic audit contract."""

from __future__ import annotations

from enum import StrEnum
from pathlib import PurePosixPath, PureWindowsPath
from typing import Literal, Self

from pydantic import Field, field_validator, model_validator

from qa_agents.schemas.base import FindingSeverity, NonEmptyText, SourceRef, StrictModel
from qa_agents.schemas.coverage import Category


class FindingType(StrEnum):
    MISSING_TARGET = "missing_target"
    FALSE_NA = "false_na"
    WEAK_ORACLE = "weak_oracle"
    UNSAFE_DATA = "unsafe_data"
    STRUCTURE = "structure"
    TRACEABILITY = "traceability"
    EXECUTION = "execution"


class AuditFinding(StrictModel):
    finding_id: NonEmptyText
    severity: FindingSeverity
    endpoint_id: NonEmptyText
    category: Category
    file: NonEmptyText
    line: int = Field(ge=1)
    backend_evidence: list[SourceRef] = Field(min_length=1)
    consequence: NonEmptyText
    expected_fix: NonEmptyText
    finding_type: FindingType
    requires_human: bool = False
    approved_for_repair: bool = False

    @field_validator("file")
    @classmethod
    def file_is_public_and_relative(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        if (
            PurePosixPath(normalized).is_absolute()
            or PureWindowsPath(value).is_absolute()
            or ".." in PurePosixPath(normalized).parts
            or any(
                part.casefold() in {"vault", ".env", ".git", ".agents"}
                for part in PurePosixPath(normalized).parts
            )
        ):
            raise ValueError("audit finding file must be a public relative path")
        return normalized

    @model_validator(mode="after")
    def repair_authority_is_unambiguous(self) -> Self:
        if (
            self.finding_type in {FindingType.MISSING_TARGET, FindingType.FALSE_NA}
            and self.approved_for_repair
        ):
            raise ValueError("normative coverage findings require human review")
        return self


class AuditReport(StrictModel):
    schema_version: Literal[1] = 1
    findings: list[AuditFinding] = Field(default_factory=list)
    inventory_revalidated: bool
    implemented_complete: bool
    exercised_complete: bool
    approved: bool
    summary: NonEmptyText

    @model_validator(mode="after")
    def approval_requires_complete_independent_evidence(self) -> Self:
        material = {
            FindingSeverity.CRITICAL,
            FindingSeverity.HIGH,
            FindingSeverity.MEDIUM,
        }
        if self.approved and (
            not self.inventory_revalidated
            or not self.implemented_complete
            or not self.exercised_complete
            or any(finding.severity in material for finding in self.findings)
        ):
            raise ValueError("approved audit requires revalidated, complete evidence and no material finding")
        return self
