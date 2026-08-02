"""Read-only execution analyst agent definition."""

from typing import ClassVar

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.execution import ExecutionAnalysis


class ExecutionAnalystAgent(RoleAgent[ExecutionAnalysis]):
    role: ClassVar[str] = "execution_analyst"
    schema: ClassVar[type[ExecutionAnalysis]] = ExecutionAnalysis
