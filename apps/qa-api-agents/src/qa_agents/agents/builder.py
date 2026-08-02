"""Single builder definition parameterized by foundation or resource mode."""

from __future__ import annotations

from typing import Any, ClassVar, Literal

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.work_units import BuilderResult


class BuilderAgent(RoleAgent[BuilderResult]):
    role: ClassVar[str] = "builder"
    schema: ClassVar[type[BuilderResult]] = BuilderResult

    def build(
        self,
        mode: Literal["foundation", "resource"],
        payload: dict[str, Any],
        *,
        fresh: bool = True,
    ) -> BuilderResult:
        result = self.invoke({"mode": mode, **payload}, fresh=fresh)
        if result.mode != mode:
            raise ValueError(f"Builder returned mode {result.mode!r}, expected {mode!r}")
        return result
