"""Backend discovery agent definition."""

from typing import ClassVar

from qa_agents.agents.base import RoleAgent
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.sharding import DiscoveryShardResult


class DiscoveryAgent(RoleAgent[DiscoveryReport]):
    role: ClassVar[str] = "discovery"
    schema: ClassVar[type[DiscoveryReport]] = DiscoveryReport


class DiscoveryShardAgent(RoleAgent[DiscoveryShardResult]):
    """Bounded endpoint-detail shard using the same discovery role and policies."""

    role: ClassVar[str] = "discovery"
    schema: ClassVar[type[DiscoveryShardResult]] = DiscoveryShardResult
