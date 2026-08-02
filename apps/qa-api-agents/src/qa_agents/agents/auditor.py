"""Independent, fresh-context semantic auditor definition."""

from __future__ import annotations

from typing import Any, ClassVar

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.audit import AuditReport


class AuditorAgent(RoleAgent[AuditReport]):
    role: ClassVar[str] = "auditor"
    schema: ClassVar[type[AuditReport]] = AuditReport

    def audit(self, payload: dict[str, Any]) -> AuditReport:
        """Always start a new create_agent graph; builder history is never forwarded."""

        forbidden = {"builder_reasoning", "builder_defense", "gold", "mutants", "private_evaluation", "vault"}
        leaked = forbidden.intersection(payload)
        if leaked:
            raise ValueError(f"Auditor payload contains forbidden private context: {sorted(leaked)}")
        return self.invoke(payload, fresh=True)
