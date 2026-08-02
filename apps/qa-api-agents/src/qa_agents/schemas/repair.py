"""Controlled repair contract."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from qa_agents.schemas.base import NonEmptyText, StrictModel
from qa_agents.schemas.work_units import FilePatch


class ApprovedFinding(StrictModel):
    finding_id: NonEmptyText
    owned_paths: list[str] = Field(min_length=1)
    expected_fix: NonEmptyText


class RepairAction(StrictModel):
    finding_id: NonEmptyText
    description: NonEmptyText
    patches: list[FilePatch] = Field(min_length=1)


class RepairReport(StrictModel):
    schema_version: Literal[1] = 1
    round: int = Field(ge=1)
    actions: list[RepairAction] = Field(default_factory=list)
    unresolved_finding_ids: list[str] = Field(default_factory=list)
    summary: NonEmptyText

    @model_validator(mode="after")
    def findings_are_unique(self) -> RepairReport:
        identifiers = [action.finding_id for action in self.actions]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("repair finding may have only one action")
        overlap = set(identifiers).intersection(self.unresolved_finding_ids)
        if overlap:
            raise ValueError("repair finding cannot be both acted on and unresolved")
        if len(self.unresolved_finding_ids) != len(set(self.unresolved_finding_ids)):
            raise ValueError("unresolved repair finding IDs must be unique")
        return self
