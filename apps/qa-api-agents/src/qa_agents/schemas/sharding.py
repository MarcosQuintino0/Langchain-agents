"""Bounded contracts for deterministic discovery and planning shards.

The canonical :class:`~qa_agents.schemas.discovery.DiscoveryReport` and
:class:`~qa_agents.schemas.work_units.PlanningResult` remain aggregate artifacts.
They are deliberately not model-response schemas once sharding is enabled.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator

from qa_agents.schemas.base import ArtifactRef, SourceRef, StrictModel, normalize_public_relative_path
from qa_agents.schemas.coverage import CoverageManifestEndpoint, EndpointCoverage, HandlerProposal
from qa_agents.schemas.discovery import BackendDescriptor, EndpointDiscovery, SharedHandler, Uncertainty

Sha256Text = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
IdentifierText = Annotated[str, Field(min_length=1, max_length=256, pattern=r"^[A-Za-z0-9][A-Za-z0-9._:-]*$")]
ShortText = Annotated[str, Field(min_length=1, max_length=256)]
RouteText = Annotated[str, Field(min_length=1, max_length=1024, pattern=r"^/")]

MAX_DISCOVERY_ENDPOINTS_PER_SHARD = 8
MAX_PLANNING_ENDPOINTS_PER_SHARD = 2
MAX_SHARDS_PER_QUEUE = 4096
MAX_SHARD_JSON_BYTES = 262_144


class EndpointInventoryItem(StrictModel):
    """One endpoint found by deterministic contract/source inspection."""

    endpoint_id: IdentifierText
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
    route: RouteText
    resource: ShortText
    controller: ShortText | None = None
    handler: ShortText | None = None
    sources: list[SourceRef] = Field(min_length=1, max_length=16)
    assigned_source_paths: list[str] = Field(default_factory=list, max_length=32)
    complexity: int = Field(default=1, ge=1, le=100)

    @field_validator("assigned_source_paths")
    @classmethod
    def source_paths_are_safe_and_unique(cls, values: list[str]) -> list[str]:
        normalized = [normalize_public_relative_path(value) for value in values]
        if len(normalized) != len(set(normalized)):
            raise ValueError("assigned source paths must be unique")
        return normalized

    @model_validator(mode="after")
    def sources_are_unique(self) -> EndpointInventoryItem:
        keys = [(item.path, item.line, item.symbol, item.sha256) for item in self.sources]
        if len(keys) != len(set(keys)):
            raise ValueError("inventory sources must be unique")
        return self


class EndpointInventory(StrictModel):
    """Complete deterministic inventory; this object is never an LLM response."""

    schema_version: Literal[1] = 1
    backend: BackendDescriptor
    backend_sha256: Sha256Text
    sources_sha256: Sha256Text
    endpoints: list[EndpointInventoryItem] = Field(min_length=1, max_length=4096)

    @model_validator(mode="after")
    def endpoints_are_exact_and_canonical(self) -> EndpointInventory:
        identifiers = [item.endpoint_id for item in self.endpoints]
        routes = [(item.method, item.route) for item in self.endpoints]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("inventory endpoint IDs must be unique")
        if len(routes) != len(set(routes)):
            raise ValueError("inventory method/route pairs must be unique")
        expected = sorted(self.endpoints, key=lambda item: (item.route, item.method, item.endpoint_id))
        if self.endpoints != expected:
            raise ValueError("inventory endpoints must use canonical route/method order")
        return self


class ShardCapacity(StrictModel):
    """Separate context/input and completion/output capacity estimates."""

    estimated_input_tokens: int = Field(ge=0)
    estimated_output_tokens: int = Field(gt=0)
    context_window_tokens: int = Field(gt=0)
    max_output_tokens: int = Field(gt=0)
    safety_margin_tokens: int = Field(default=0, ge=0)
    reasoning_reserve_tokens: int = Field(default=0, ge=0)

    @property
    def input_fits(self) -> bool:
        return (
            self.estimated_input_tokens + self.max_output_tokens + self.safety_margin_tokens
            <= self.context_window_tokens
        )

    @property
    def output_fits(self) -> bool:
        return self.estimated_output_tokens + self.reasoning_reserve_tokens <= self.max_output_tokens

    @property
    def fits(self) -> bool:
        return self.input_fits and self.output_fits


class DiscoveryShardTask(StrictModel):
    kind: Literal["discovery"] = "discovery"
    schema_version: Literal[1] = 1
    shard_id: IdentifierText
    ordinal: int = Field(ge=0)
    inventory_sha256: Sha256Text
    endpoints: list[EndpointInventoryItem] = Field(
        min_length=1,
        max_length=MAX_DISCOVERY_ENDPOINTS_PER_SHARD,
    )
    capacity: ShardCapacity

    @model_validator(mode="after")
    def task_is_bounded(self) -> DiscoveryShardTask:
        if not self.capacity.fits:
            raise ValueError("discovery shard exceeds configured capacity")
        identifiers = [item.endpoint_id for item in self.endpoints]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("discovery shard endpoint IDs must be unique")
        return self


class PlanningShardTask(StrictModel):
    kind: Literal["planning"] = "planning"
    schema_version: Literal[1] = 1
    shard_id: IdentifierText
    ordinal: int = Field(ge=0)
    discovery_sha256: Sha256Text
    endpoint_id: IdentifierText
    resource: ShortText
    spec_path: str
    complexity: int = Field(default=1, ge=1, le=100)
    discovery_slice_ref: ArtifactRef | None = None
    capacity: ShardCapacity

    @field_validator("spec_path")
    @classmethod
    def spec_path_is_safe(cls, value: str) -> str:
        return normalize_public_relative_path(value)

    @model_validator(mode="after")
    def task_is_bounded(self) -> PlanningShardTask:
        if not self.capacity.fits:
            raise ValueError("planning shard exceeds configured capacity")
        return self


ShardTask = Annotated[DiscoveryShardTask | PlanningShardTask, Field(discriminator="kind")]


class ShardQueue(StrictModel):
    """Immutable, ordered queue persisted as one small coordination artifact."""

    schema_version: Literal[1] = 1
    kind: Literal["discovery", "planning"]
    input_sha256: Sha256Text
    tasks: list[ShardTask] = Field(min_length=1, max_length=MAX_SHARDS_PER_QUEUE)

    @model_validator(mode="after")
    def queue_is_contiguous_and_non_overlapping(self) -> ShardQueue:
        if any(task.kind != self.kind for task in self.tasks):
            raise ValueError("queue kind must match every shard task")
        if [task.ordinal for task in self.tasks] != list(range(len(self.tasks))):
            raise ValueError("shard ordinals must be contiguous and ordered")
        shard_ids = [task.shard_id for task in self.tasks]
        if len(shard_ids) != len(set(shard_ids)):
            raise ValueError("shard IDs must be unique")
        endpoint_ids: list[str] = []
        for task in self.tasks:
            if isinstance(task, DiscoveryShardTask):
                endpoint_ids.extend(item.endpoint_id for item in task.endpoints)
            else:
                endpoint_ids.append(task.endpoint_id)
        if len(endpoint_ids) != len(set(endpoint_ids)):
            raise ValueError("an endpoint may belong to only one shard")
        return self


class DiscoveryShardResult(StrictModel):
    kind: Literal["discovery"] = "discovery"
    schema_version: Literal[1] = 1
    shard_id: IdentifierText
    task_sha256: Sha256Text
    inventory_sha256: Sha256Text
    endpoints: list[EndpointDiscovery] = Field(
        min_length=1,
        max_length=MAX_DISCOVERY_ENDPOINTS_PER_SHARD,
    )
    shared_handlers: list[SharedHandler] = Field(default_factory=list, max_length=32)
    uncertainties: list[Uncertainty] = Field(default_factory=list, max_length=64)

    @model_validator(mode="after")
    def response_is_unique_and_bounded(self) -> DiscoveryShardResult:
        identifiers = [item.endpoint_id for item in self.endpoints]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("discovery shard result endpoint IDs must be unique")
        if _serialized_size(self) > MAX_SHARD_JSON_BYTES:
            raise ValueError("discovery shard result exceeds the serialized output bound")
        return self


class PlanningShardResult(StrictModel):
    kind: Literal["planning"] = "planning"
    schema_version: Literal[1] = 1
    shard_id: IdentifierText
    task_sha256: Sha256Text
    discovery_sha256: Sha256Text
    endpoint: EndpointCoverage
    manifest_endpoint: CoverageManifestEndpoint
    handler_proposals: list[HandlerProposal] = Field(default_factory=list, max_length=16)

    @model_validator(mode="after")
    def response_is_coherent_and_bounded(self) -> PlanningShardResult:
        if any(target.endpoint_id != self.endpoint.endpoint_id for target in self.endpoint.targets):
            raise ValueError("planning shard targets must belong to its endpoint")
        identifiers = [target.target_id for target in self.endpoint.targets]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("planning shard target IDs must be unique")
        if _serialized_size(self) > MAX_SHARD_JSON_BYTES:
            raise ValueError("planning shard result exceeds the serialized output bound")
        return self


class ShardUsage(StrictModel):
    """Known per-shard usage; absent provider measurements remain absent."""

    model_calls: int = Field(default=0, ge=0)
    tool_calls: int = Field(default=0, ge=0)
    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    reasoning_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    cost: Decimal | None = Field(default=None, ge=0)


class ShardCompletion(StrictModel):
    shard_id: IdentifierText
    ordinal: int = Field(ge=0)
    task_sha256: Sha256Text
    result_ref: ArtifactRef
    usage: ShardUsage = Field(default_factory=ShardUsage)


class ShardIndex(StrictModel):
    """Versioned cursor whose entries point to immutable shard results."""

    schema_version: Literal[1] = 1
    kind: Literal["discovery", "planning"]
    queue_sha256: Sha256Text
    next_ordinal: int = Field(ge=0)
    completed: list[ShardCompletion] = Field(default_factory=list, max_length=MAX_SHARDS_PER_QUEUE)

    @model_validator(mode="after")
    def completions_are_contiguous(self) -> ShardIndex:
        if [item.ordinal for item in self.completed] != list(range(len(self.completed))):
            raise ValueError("completed shard ordinals must be contiguous and ordered")
        identifiers = [item.shard_id for item in self.completed]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("completed shard IDs must be unique")
        if self.next_ordinal != len(self.completed):
            raise ValueError("next_ordinal must equal the number of completed shards")
        return self


def _serialized_size(value: StrictModel) -> int:
    payload = value.model_dump(mode="json")
    return len(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))


__all__ = [
    "MAX_DISCOVERY_ENDPOINTS_PER_SHARD",
    "MAX_PLANNING_ENDPOINTS_PER_SHARD",
    "MAX_SHARD_JSON_BYTES",
    "DiscoveryShardResult",
    "DiscoveryShardTask",
    "EndpointInventory",
    "EndpointInventoryItem",
    "PlanningShardResult",
    "PlanningShardTask",
    "ShardCapacity",
    "ShardCompletion",
    "ShardIndex",
    "ShardQueue",
    "ShardTask",
    "ShardUsage",
]
