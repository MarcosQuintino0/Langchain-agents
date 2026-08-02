"""Finding-scoped repair agent definition."""

from __future__ import annotations

from typing import Any, ClassVar

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.repair import RepairReport


class RepairerAgent(RoleAgent[RepairReport]):
    role: ClassVar[str] = "repairer"
    schema: ClassVar[type[RepairReport]] = RepairReport

    def repair(self, payload: dict[str, Any]) -> RepairReport:
        findings = payload.get("approved_findings")
        if not findings:
            raise ValueError("Repairer cannot run without an approved finding")
        return self.invoke(payload, fresh=True)
