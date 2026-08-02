"""Coverage planner agent definition."""

from typing import ClassVar

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.sharding import PlanningShardResult
from qa_agents.schemas.work_units import PlanningResult


class PlannerAgent(RoleAgent[PlanningResult]):
    role: ClassVar[str] = "planner"
    schema: ClassVar[type[PlanningResult]] = PlanningResult


class PlannerShardAgent(RoleAgent[PlanningShardResult]):
    """One-endpoint coverage shard using the same planner role and policies."""

    role: ClassVar[str] = "planner"
    schema: ClassVar[type[PlanningShardResult]] = PlanningShardResult
