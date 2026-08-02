"""Final run reporting contract."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Literal

from pydantic import Field

from qa_agents.schemas.base import NonEmptyText, StrictModel


class FinalReport(StrictModel):
    schema_version: Literal[1] = 1
    run_id: NonEmptyText
    profile: Literal["C2", "C3"]
    status: Literal["approved", "incomplete", "blocked", "product_defect", "budget_exhausted", "planned"]
    implemented_complete: bool = False
    exercised_complete: bool = False
    approved: bool = False
    endpoints: list[dict[str, object]] = Field(default_factory=list)
    coverage_matrix: list[dict[str, object]] = Field(default_factory=list)
    blockers: list[dict[str, object]] = Field(default_factory=list)
    artifact_paths: dict[str, str] = Field(default_factory=dict)
    summary: NonEmptyText
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
