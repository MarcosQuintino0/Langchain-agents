"""Deterministic endpoint inventory, shard queues, and pure aggregate reducers."""

from __future__ import annotations

import ast
import json
import os
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast

import yaml

from qa_agents.artifacts import canonical_json, sha256_bytes, sha256_file, sha256_tree
from qa_agents.path_safety import reject_sensitive_path
from qa_agents.schemas.base import SourceRef, normalize_public_relative_path
from qa_agents.schemas.coverage import (
    Category,
    CoverageManifest,
    CoveragePlan,
    TargetStatus,
)
from qa_agents.schemas.discovery import (
    BackendDescriptor,
    DiscoveryReport,
    EndpointDiscovery,
    SharedHandler,
    Uncertainty,
)
from qa_agents.schemas.sharding import (
    MAX_DISCOVERY_ENDPOINTS_PER_SHARD,
    DiscoveryShardResult,
    DiscoveryShardTask,
    EndpointInventory,
    EndpointInventoryItem,
    PlanningShardResult,
    PlanningShardTask,
    ShardCapacity,
    ShardQueue,
)
from qa_agents.schemas.work_units import PlanningResult, WorkUnit, WorkUnits

_METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS")
_METHOD_SET = frozenset(_METHODS)
_OPENAPI_METHODS = frozenset(method.casefold() for method in _METHODS)
_SOURCE_SUFFIXES = frozenset({".py", ".js", ".jsx", ".ts", ".tsx", ".java", ".cs"})
_SKIP_PARTS = frozenset(
    {
        ".agents",
        ".git",
        ".mypy_cache",
        ".pytest_cache",
        ".qa-agents",
        ".venv",
        "__pycache__",
        "canaries",
        "gold",
        "golds",
        "mutant",
        "mutants",
        "node_modules",
        "private",
        "results",
        "runs",
        "vault",
    }
)

DEFAULT_CONTEXT_WINDOW_TOKENS = 131_072
DEFAULT_MAX_OUTPUT_TOKENS = 16_384
DEFAULT_REASONING_RESERVE_TOKENS = 4_096
DEFAULT_SAFETY_MARGIN_TOKENS = 2_048


class CapacityExceededError(ValueError):
    """A single indivisible endpoint cannot fit the configured shard budget."""


class ShardAggregationError(ValueError):
    """Shard results are incomplete, duplicated, inconsistent, or tampered."""


@dataclass(frozen=True, slots=True)
class _Candidate:
    method: str
    route: str
    resource: str
    controller: str | None
    handler: str | None
    source: SourceRef
    assigned_source: str | None
    complexity: int
    priority: int
    language: str | None = None
    framework: str | None = None
    contract_path: str | None = None


def inventory_sha256(inventory: EndpointInventory) -> str:
    return sha256_bytes(canonical_json(inventory.model_dump(mode="json")))


def discovery_sha256(discovery: DiscoveryReport) -> str:
    return sha256_bytes(canonical_json(discovery.model_dump(mode="json")))


def shard_task_sha256(task: DiscoveryShardTask | PlanningShardTask) -> str:
    return sha256_bytes(canonical_json(task.model_dump(mode="json")))


def inventory_from_discovery(discovery: DiscoveryReport) -> EndpointInventory:
    """Create a deterministic queue input from a validated offline discovery fixture.

    This compatibility boundary preserves the endpoint IDs used by scripted tests while
    keeping every later model invocation scoped to a shard.
    """

    items: list[EndpointInventoryItem] = []
    for endpoint in sorted(
        discovery.endpoints,
        key=lambda item: (item.route, item.method, item.endpoint_id),
    ):
        sources = _unique_sources(
            [
                endpoint.route_source,
                endpoint.handler_source,
                *endpoint.response.sources,
                *(source for field in endpoint.inputs for source in field.sources),
            ]
        )
        if len(sources) > 16:
            raise ValueError(f"endpoint {endpoint.endpoint_id} has too many inventory source references")
        assigned = sorted(_endpoint_source_paths(endpoint))
        if len(assigned) > 32:
            raise ValueError(f"endpoint {endpoint.endpoint_id} has too many assigned source paths")
        items.append(
            EndpointInventoryItem(
                endpoint_id=endpoint.endpoint_id,
                method=endpoint.method,
                route=endpoint.route,
                resource=endpoint.resource,
                handler=endpoint.handler,
                sources=sources,
                assigned_source_paths=assigned,
                complexity=min(
                    100,
                    1
                    + len(endpoint.inputs)
                    + len(endpoint.rules)
                    + len(endpoint.relationships)
                    + len(endpoint.effects),
                ),
            )
        )
    evidence = [item.model_dump(mode="json") for item in items]
    return EndpointInventory(
        backend=discovery.backend,
        backend_sha256=discovery.backend_hash_before,
        sources_sha256=sha256_bytes(canonical_json(evidence)),
        endpoints=items,
    )


def build_endpoint_inventory(
    backend_root: Path,
    *,
    contract_paths: Sequence[Path] = (),
) -> EndpointInventory:
    """Build an endpoint inventory without asking a model to enumerate routes.

    Explicit OpenAPI files/directories are combined with supported source declarations:
    Python ``ROUTES`` fixture maps, Python route decorators, common JS/TS router calls,
    Spring mapping annotations, and ASP.NET HTTP attributes.
    """

    reject_sensitive_path(backend_root)
    backend = backend_root.resolve(strict=True)
    if not backend.is_dir():
        raise ValueError("backend_root must be a directory")

    contract_files = _contract_files(contract_paths)
    contract_candidates: list[_Candidate] = []
    for path in contract_files:
        contract_candidates.extend(_openapi_candidates(path))

    source_candidates: list[_Candidate] = []
    source_files = list(_iter_source_files(backend))
    for path in source_files:
        relative = path.relative_to(backend).as_posix()
        if path.suffix.casefold() == ".py":
            source_candidates.extend(_python_candidates(path, relative))
        else:
            source_candidates.extend(_annotation_candidates(path, relative))

    if contract_candidates:
        # An explicitly supplied OpenAPI document is the authoritative public API
        # surface.  Static annotation scans are deliberately conservative and may
        # see method-level paths without their controller prefix; allowing those
        # fragments to create endpoints would inflate the inventory.  Exact matches
        # still enrich the contract endpoint with source evidence.
        contract_routes = {(item.method, item.route) for item in contract_candidates}
        candidates = [
            *contract_candidates,
            *(item for item in source_candidates if (item.method, item.route) in contract_routes),
        ]
    else:
        candidates = source_candidates
    if not candidates:
        raise ValueError("deterministic inventory found no supported endpoint declaration")

    merged: list[EndpointInventoryItem] = []
    used_identifiers: set[str] = set()
    for (method, route), group in sorted(
        _group_candidates(candidates).items(), key=lambda item: (item[0][1], item[0][0])
    ):
        ordered = sorted(
            group,
            key=lambda item: (
                item.priority,
                item.source.path,
                item.source.line or 0,
                item.handler or "",
            ),
        )
        primary = ordered[0]
        sources = _unique_sources(item.source for item in ordered)
        assigned = sorted(
            {
                normalize_public_relative_path(item.assigned_source)
                for item in ordered
                if item.assigned_source is not None
            }
        )
        identifier = _semantic_endpoint_id(method, primary.handler, primary.resource)
        if identifier is None or identifier in used_identifiers:
            identifier = f"ep-{method.casefold()}-{sha256_bytes(f'{method} {route}'.encode())[:16]}"
        used_identifiers.add(identifier)
        merged.append(
            EndpointInventoryItem(
                endpoint_id=identifier,
                method=cast(Any, method),
                route=route,
                resource=primary.resource,
                controller=primary.controller,
                handler=primary.handler,
                sources=sources,
                assigned_source_paths=assigned,
                complexity=min(100, max(item.complexity for item in ordered)),
            )
        )

    languages: Counter[str] = Counter(item.language for item in candidates if item.language)
    frameworks: Counter[str] = Counter(item.framework for item in candidates if item.framework)
    language = _most_common(languages) or _language_from_files(source_files) or "unknown"
    framework = _most_common(frameworks)
    contract_names = sorted({item.contract_path for item in candidates if item.contract_path})
    backend_descriptor = BackendDescriptor(
        framework=framework,
        language=language,
        root=".",
        contract_paths=contract_names,
        route_prefixes=sorted({_route_prefix(item.route) for item in merged}),
    )
    evidence = {
        "endpoints": [
            {
                "method": item.method,
                "route": item.route,
                "resource": item.resource,
                "handler": item.handler,
                "sources": [source.model_dump(mode="json") for source in item.sources],
            }
            for item in merged
        ],
        "contracts": [{"name": path.name, "sha256": sha256_file(path)} for path in contract_files],
    }
    return EndpointInventory(
        backend=backend_descriptor,
        backend_sha256=sha256_tree(backend),
        sources_sha256=sha256_bytes(canonical_json(evidence)),
        endpoints=merged,
    )


def estimate_discovery_capacity(
    endpoints: Sequence[EndpointInventoryItem],
    *,
    context_window_tokens: int = DEFAULT_CONTEXT_WINDOW_TOKENS,
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    reasoning_reserve_tokens: int = DEFAULT_REASONING_RESERVE_TOKENS,
    safety_margin_tokens: int = DEFAULT_SAFETY_MARGIN_TOKENS,
    base_input_tokens: int = 2_000,
) -> ShardCapacity:
    input_tokens = base_input_tokens + _estimated_json_tokens(
        [item.model_dump(mode="json") for item in endpoints]
    )
    output_tokens = 700 + sum(650 + item.complexity * 85 + len(item.sources) * 30 for item in endpoints)
    return ShardCapacity(
        estimated_input_tokens=input_tokens,
        estimated_output_tokens=output_tokens,
        context_window_tokens=context_window_tokens,
        max_output_tokens=max_output_tokens,
        safety_margin_tokens=safety_margin_tokens,
        reasoning_reserve_tokens=reasoning_reserve_tokens,
    )


def estimate_planning_capacity(
    endpoint: EndpointDiscovery,
    *,
    context_window_tokens: int = DEFAULT_CONTEXT_WINDOW_TOKENS,
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    reasoning_reserve_tokens: int = DEFAULT_REASONING_RESERVE_TOKENS,
    safety_margin_tokens: int = DEFAULT_SAFETY_MARGIN_TOKENS,
    base_input_tokens: int = 2_000,
) -> ShardCapacity:
    input_tokens = base_input_tokens + _estimated_json_tokens(endpoint.model_dump(mode="json"))
    field_targets = 3 * len([item for item in endpoint.inputs if not item.server_controlled])
    expected_targets = max(12, 12 + field_targets)
    structural_complexity = len(endpoint.rules) + len(endpoint.relationships) + len(endpoint.effects)
    output_tokens = 1_100 + expected_targets * 520 + structural_complexity * 90
    return ShardCapacity(
        estimated_input_tokens=input_tokens,
        estimated_output_tokens=output_tokens,
        context_window_tokens=context_window_tokens,
        max_output_tokens=max_output_tokens,
        safety_margin_tokens=safety_margin_tokens,
        reasoning_reserve_tokens=reasoning_reserve_tokens,
    )


def build_discovery_queue(
    inventory: EndpointInventory,
    *,
    max_endpoints_per_shard: int = 2,
    context_window_tokens: int = DEFAULT_CONTEXT_WINDOW_TOKENS,
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    reasoning_reserve_tokens: int = DEFAULT_REASONING_RESERVE_TOKENS,
    safety_margin_tokens: int = DEFAULT_SAFETY_MARGIN_TOKENS,
) -> ShardQueue:
    """Partition by controller/resource, then greedily respect cardinality and output capacity."""

    if not 1 <= max_endpoints_per_shard <= MAX_DISCOVERY_ENDPOINTS_PER_SHARD:
        raise ValueError(f"max_endpoints_per_shard must be between 1 and {MAX_DISCOVERY_ENDPOINTS_PER_SHARD}")
    groups: list[list[EndpointInventoryItem]] = []
    current: list[EndpointInventoryItem] = []
    current_scope: str | None = None

    def capacity(items: Sequence[EndpointInventoryItem]) -> ShardCapacity:
        return estimate_discovery_capacity(
            items,
            context_window_tokens=context_window_tokens,
            max_output_tokens=max_output_tokens,
            reasoning_reserve_tokens=reasoning_reserve_tokens,
            safety_margin_tokens=safety_margin_tokens,
        )

    for endpoint in inventory.endpoints:
        scope = (endpoint.controller or endpoint.resource).casefold()
        candidate = [*current, endpoint]
        if current and (
            scope != current_scope or len(candidate) > max_endpoints_per_shard or not capacity(candidate).fits
        ):
            groups.append(current)
            current = []
        if not current and not capacity([endpoint]).fits:
            raise CapacityExceededError(f"discovery endpoint {endpoint.endpoint_id} exceeds shard capacity")
        current.append(endpoint)
        current_scope = scope
    if current:
        groups.append(current)

    digest = inventory_sha256(inventory)
    tasks: list[DiscoveryShardTask] = []
    for ordinal, endpoints in enumerate(groups):
        member_hash = sha256_bytes(canonical_json([item.endpoint_id for item in endpoints]))[:12]
        tasks.append(
            DiscoveryShardTask(
                shard_id=f"discovery-{ordinal:04d}-{member_hash}",
                ordinal=ordinal,
                inventory_sha256=digest,
                endpoints=endpoints,
                capacity=capacity(endpoints),
            )
        )
    return ShardQueue(kind="discovery", input_sha256=digest, tasks=tasks)


def build_planning_queue(
    discovery: DiscoveryReport,
    *,
    context_window_tokens: int = DEFAULT_CONTEXT_WINDOW_TOKENS,
    max_output_tokens: int = DEFAULT_MAX_OUTPUT_TOKENS,
    reasoning_reserve_tokens: int = DEFAULT_REASONING_RESERVE_TOKENS,
    safety_margin_tokens: int = DEFAULT_SAFETY_MARGIN_TOKENS,
) -> ShardQueue:
    """Create exactly one independently measurable planning shard per endpoint."""

    digest = discovery_sha256(discovery)
    tasks: list[PlanningShardTask] = []
    endpoints = sorted(discovery.endpoints, key=lambda item: (item.route, item.method, item.endpoint_id))
    resource_counts = Counter(endpoint.resource for endpoint in endpoints)
    for ordinal, endpoint in enumerate(endpoints):
        capacity = estimate_planning_capacity(
            endpoint,
            context_window_tokens=context_window_tokens,
            max_output_tokens=max_output_tokens,
            reasoning_reserve_tokens=reasoning_reserve_tokens,
            safety_margin_tokens=safety_margin_tokens,
        )
        if not capacity.fits:
            raise CapacityExceededError(f"planning endpoint {endpoint.endpoint_id} exceeds shard capacity")
        endpoint_hash = sha256_bytes(endpoint.endpoint_id.encode())
        resource_slug = _slug(endpoint.resource)
        spec_name = (
            resource_slug
            if resource_counts[endpoint.resource] == 1
            else f"{resource_slug}-{endpoint_hash[:16]}"
        )
        spec_path = f"cypress/e2e/apis/{resource_slug}/{spec_name}.cy.js"
        complexity = min(
            100,
            1
            + len(endpoint.inputs)
            + len(endpoint.rules)
            + len(endpoint.relationships)
            + len(endpoint.effects),
        )
        tasks.append(
            PlanningShardTask(
                shard_id=f"planning-{ordinal:04d}-{endpoint_hash[:12]}",
                ordinal=ordinal,
                discovery_sha256=digest,
                endpoint_id=endpoint.endpoint_id,
                resource=endpoint.resource,
                spec_path=spec_path,
                complexity=complexity,
                capacity=capacity,
            )
        )
    return ShardQueue(kind="planning", input_sha256=digest, tasks=tasks)


def reduce_discovery_shards(
    inventory: EndpointInventory,
    queue: ShardQueue,
    results: Sequence[DiscoveryShardResult],
    *,
    graphify_used: bool,
    graphify_blocker: str | None = None,
    graphify_blocker_detail: str | None = None,
    graphify_lock_hash: str | None = None,
    current_backend_hash: str | None = None,
) -> DiscoveryReport:
    """Validate an exact shard set and produce the canonical discovery artifact."""

    if queue.kind != "discovery":
        raise ShardAggregationError("discovery reducer received a non-discovery queue")
    digest = inventory_sha256(inventory)
    if queue.input_sha256 != digest:
        raise ShardAggregationError("discovery queue does not reference the exact endpoint inventory")
    tasks = _typed_tasks(queue, DiscoveryShardTask)
    ordered_results = _exact_results(tasks, results)
    expected_inventory = {item.endpoint_id: item for item in inventory.endpoints}
    aggregated: dict[str, EndpointDiscovery] = {}
    shared: defaultdict[str, list[SharedHandler]] = defaultdict(list)
    uncertainties: list[Uncertainty] = []
    for task, result in zip(tasks, ordered_results, strict=True):
        if result.task_sha256 != shard_task_sha256(task):
            raise ShardAggregationError(f"discovery shard {task.shard_id} task hash mismatch")
        if result.inventory_sha256 != digest:
            raise ShardAggregationError(f"discovery shard {task.shard_id} inventory hash mismatch")
        expected_ids = {item.endpoint_id for item in task.endpoints}
        actual_ids = {item.endpoint_id for item in result.endpoints}
        if actual_ids != expected_ids or len(result.endpoints) != len(task.endpoints):
            raise ShardAggregationError(
                f"discovery shard {task.shard_id} endpoint mismatch; "
                f"missing={sorted(expected_ids - actual_ids)}, extra={sorted(actual_ids - expected_ids)}"
            )
        for endpoint in result.endpoints:
            inventory_item = expected_inventory[endpoint.endpoint_id]
            if (
                endpoint.method != inventory_item.method
                or endpoint.route != inventory_item.route
                or endpoint.resource != inventory_item.resource
            ):
                raise ShardAggregationError(
                    f"discovery endpoint {endpoint.endpoint_id} differs from deterministic inventory"
                )
            if endpoint.endpoint_id in aggregated:
                raise ShardAggregationError(f"duplicate discovery endpoint {endpoint.endpoint_id}")
            aggregated[endpoint.endpoint_id] = endpoint
        for item in result.shared_handlers:
            shared[item.name].append(item)
        uncertainties.extend(result.uncertainties)
    if set(aggregated) != set(expected_inventory):
        raise ShardAggregationError("discovery aggregation lost or invented endpoints")

    backend_after = current_backend_hash or inventory.backend_sha256
    if backend_after != inventory.backend_sha256:
        raise ShardAggregationError("backend hash changed while discovery shards were running")
    endpoints = [aggregated[item.endpoint_id] for item in inventory.endpoints]
    shared_handlers = _merge_shared_handlers(shared, set(aggregated))
    unique_uncertainties = _unique_uncertainties(uncertainties)
    return DiscoveryReport(
        backend=inventory.backend,
        backend_hash_before=inventory.backend_sha256,
        backend_hash_after=backend_after,
        graphify_used=graphify_used,
        graphify_blocker=graphify_blocker,
        graphify_blocker_detail=graphify_blocker_detail,
        graphify_lock_hash=graphify_lock_hash,
        endpoints=endpoints,
        shared_handlers=shared_handlers,
        dynamic_routes=sorted({item.route for item in endpoints if item.dynamic_route}),
        uncertainties=unique_uncertainties,
    )


def reduce_planning_shards(
    discovery: DiscoveryReport,
    queue: ShardQueue,
    results: Sequence[PlanningShardResult],
    *,
    foundation_owned_paths: Sequence[str] = (),
) -> PlanningResult:
    """Validate all endpoint shards and deterministically build plan, work units, and manifests."""

    if queue.kind != "planning":
        raise ShardAggregationError("planning reducer received a non-planning queue")
    digest = discovery_sha256(discovery)
    if queue.input_sha256 != digest:
        raise ShardAggregationError("planning queue does not reference the exact discovery artifact")
    tasks = _typed_tasks(queue, PlanningShardTask)
    ordered_results = _exact_results(tasks, results)
    discovered = {item.endpoint_id: item for item in discovery.endpoints}
    if {task.endpoint_id for task in tasks} != set(discovered) or len(tasks) != len(discovered):
        raise ShardAggregationError("planning queue must contain every discovered endpoint exactly once")

    endpoint_plans = []
    manifests_by_resource: defaultdict[str, list[tuple[PlanningShardResult, EndpointDiscovery]]] = (
        defaultdict(list)
    )
    handler_proposals = []
    all_target_ids: list[str] = []
    unit_material: list[tuple[PlanningShardTask, EndpointDiscovery, list[Any]]] = []
    for task, result in zip(tasks, ordered_results, strict=True):
        if result.task_sha256 != shard_task_sha256(task):
            raise ShardAggregationError(f"planning shard {task.shard_id} task hash mismatch")
        if result.discovery_sha256 != digest:
            raise ShardAggregationError(f"planning shard {task.shard_id} discovery hash mismatch")
        endpoint = discovered.get(task.endpoint_id)
        if endpoint is None or result.endpoint.endpoint_id != task.endpoint_id:
            raise ShardAggregationError(f"planning shard {task.shard_id} endpoint mismatch")
        _validate_planning_endpoint(task, result, endpoint)
        endpoint_plans.append(result.endpoint)
        manifests_by_resource[task.resource].append((result, endpoint))
        handler_proposals.extend(result.handler_proposals)
        applicable = [
            target
            for target in result.endpoint.targets
            if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}
        ]
        if not applicable:
            raise ShardAggregationError(
                f"endpoint {task.endpoint_id} has no applicable target assignable to a work unit"
            )
        all_target_ids.extend(target.target_id for target in result.endpoint.targets)
        unit_material.append((task, endpoint, applicable))
    duplicates = [item for item, count in Counter(all_target_ids).items() if count != 1]
    if duplicates:
        raise ShardAggregationError(f"planning target IDs must be globally unique: {sorted(duplicates)}")

    order = {item.endpoint_id: index for index, item in enumerate(discovery.endpoints)}
    endpoint_plans.sort(key=lambda item: order[item.endpoint_id])
    manifests: dict[str, CoverageManifest] = {}
    for resource, entries in sorted(manifests_by_resource.items()):
        entries.sort(key=lambda item: order[item[0].endpoint.endpoint_id])
        depths = {item.endpoint.depth for item, _ in entries}
        if len(depths) != 1:
            raise ShardAggregationError(f"resource {resource} mixes complete and contract depths")
        depth = next(iter(depths))
        shared_handler = None
        covered_by = None
        if depth == "contrato":
            handlers = {item.endpoint.shared_handler for item, _ in entries}
            champions = {item.endpoint.covered_by for item, _ in entries}
            if len(handlers) != 1 or len(champions) != 1:
                raise ShardAggregationError(f"resource {resource} has inconsistent contract-depth metadata")
            shared_handler = next(iter(handlers))
            covered_by = next(iter(champions))
        manifests[resource] = CoverageManifest(
            recurso=resource,
            endpoints=[item.manifest_endpoint for item, _ in entries],
            profundidade=depth,
            handlerCompartilhado=shared_handler,
            handlerCobertoPor=covered_by,
        )

    resource_counts = Counter(task.resource for task in tasks)
    units: list[WorkUnit] = []
    for task, endpoint, applicable in sorted(
        unit_material,
        key=lambda item: (item[0].resource, item[0].endpoint_id),
    ):
        resource_slug = _slug(task.resource)
        work_unit_id = (
            f"build-{resource_slug}"
            if resource_counts[task.resource] == 1
            else f"build-{resource_slug}-{sha256_bytes(task.endpoint_id.encode())[:16]}"
        )
        units.append(
            WorkUnit(
                work_unit_id=work_unit_id,
                resource=task.resource,
                target_ids=sorted(target.target_id for target in applicable),
                owned_paths=[task.spec_path],
                assigned_source_paths=sorted(_endpoint_source_paths(endpoint)),
            )
        )
    plan = CoveragePlan(
        discovery_sha256=digest,
        endpoints=endpoint_plans,
        handler_proposals=_unique_handler_proposals(handler_proposals),
    )
    return PlanningResult(
        coverage_plan=plan,
        work_units=WorkUnits(
            foundation_owned_paths=list(foundation_owned_paths),
            units=units,
        ),
        manifests=manifests,
    )


def _validate_planning_endpoint(
    task: PlanningShardTask,
    result: PlanningShardResult,
    discovery: EndpointDiscovery,
) -> None:
    plan = result.endpoint
    for target in plan.targets:
        if target.endpoint_id != task.endpoint_id or target.resource != task.resource:
            raise ShardAggregationError(f"target {target.target_id} has the wrong endpoint or resource")
        if (
            target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}
            and target.spec_path != task.spec_path
        ):
            raise ShardAggregationError(f"target {target.target_id} differs from its deterministic spec path")
    if task.resource != discovery.resource:
        raise ShardAggregationError(f"planning task {task.shard_id} has the wrong resource")
    if result.manifest_endpoint.endpoint != f"{discovery.method} {discovery.route}":
        raise ShardAggregationError(f"manifest endpoint text differs for {task.endpoint_id}")

    targets_by_category: defaultdict[Category, list[Any]] = defaultdict(list)
    for target in plan.targets:
        targets_by_category[target.category].append(target)
    expected_na = {
        category
        for category in Category
        if targets_by_category[category]
        and all(target.status == TargetStatus.NOT_APPLICABLE for target in targets_by_category[category])
    }
    expected_cats = set(Category) - expected_na
    if set(result.manifest_endpoint.cats) != expected_cats:
        raise ShardAggregationError(f"manifest applicable categories differ for {task.endpoint_id}")
    if set(result.manifest_endpoint.naoAplica) != expected_na:
        raise ShardAggregationError(f"manifest not-applicable categories differ for {task.endpoint_id}")


def _exact_results[TaskT: DiscoveryShardTask | PlanningShardTask, ResultT: Any](
    tasks: Sequence[TaskT], results: Sequence[ResultT]
) -> list[ResultT]:
    expected_ids = [task.shard_id for task in tasks]
    returned_ids = [str(result.shard_id) for result in results]
    counts = Counter(returned_ids)
    duplicates = sorted(identifier for identifier, count in counts.items() if count != 1)
    missing = sorted(set(expected_ids) - set(returned_ids))
    extra = sorted(set(returned_ids) - set(expected_ids))
    if duplicates or missing or extra or len(results) != len(tasks):
        raise ShardAggregationError(
            f"shard result mismatch; missing={missing}, extra={extra}, duplicates={duplicates}"
        )
    by_id = {str(result.shard_id): result for result in results}
    return [by_id[identifier] for identifier in expected_ids]


def _typed_tasks[TaskT: DiscoveryShardTask | PlanningShardTask](
    queue: ShardQueue, expected: type[TaskT]
) -> list[TaskT]:
    if not all(isinstance(task, expected) for task in queue.tasks):
        raise ShardAggregationError("queue contains a shard task of the wrong type")
    return cast(list[TaskT], list(queue.tasks))


def _contract_files(paths: Sequence[Path]) -> list[Path]:
    result: list[Path] = []
    for raw in paths:
        reject_sensitive_path(raw)
        path = raw.resolve(strict=True)
        reject_sensitive_path(path)
        if path.is_file():
            result.append(path)
            continue
        if not path.is_dir():
            raise ValueError("contract path must be a file or directory")
        for candidate in _safe_walk(path):
            name = candidate.name.casefold()
            if candidate.suffix.casefold() in {".yaml", ".yml", ".json"} and (
                "openapi" in name or "swagger" in name
            ):
                result.append(candidate)
    return sorted(set(result), key=lambda item: item.as_posix().casefold())


def _openapi_candidates(path: Path) -> list[_Candidate]:
    try:
        text = path.read_text(encoding="utf-8")
        raw = json.loads(text) if path.suffix.casefold() == ".json" else yaml.safe_load(text)
    except (OSError, json.JSONDecodeError, yaml.YAMLError) as error:
        raise ValueError(f"invalid OpenAPI document: {path.name}") from error
    if not isinstance(raw, dict) or not isinstance(raw.get("paths"), dict):
        return []
    if "openapi" not in raw and "swagger" not in raw:
        return []
    display_path = normalize_public_relative_path(path.name)
    document_sha256 = sha256_bytes(text.encode("utf-8"))
    result: list[_Candidate] = []
    for route_value, operations in cast(dict[Any, Any], raw["paths"]).items():
        if not isinstance(route_value, str) or not isinstance(operations, dict):
            continue
        route = _normalize_route(route_value)
        for method_value, operation in operations.items():
            method = str(method_value).upper()
            if method.casefold() not in _OPENAPI_METHODS or not isinstance(operation, dict):
                continue
            tags = operation.get("tags")
            controller = (
                str(tags[0]).strip()[:256]
                if isinstance(tags, list) and tags and isinstance(tags[0], str) and tags[0].strip()
                else None
            )
            handler = operation.get("operationId")
            handler = str(handler).strip()[:256] if isinstance(handler, str) and handler.strip() else None
            resource = _slug(controller) if controller else _resource_from_route(route)
            complexity = 1
            for field in ("parameters", "security"):
                value = operation.get(field)
                if isinstance(value, list):
                    complexity += len(value)
            responses = operation.get("responses")
            if isinstance(responses, dict):
                complexity += len(responses)
            if operation.get("requestBody") is not None:
                complexity += 1
            result.append(
                _Candidate(
                    method=method,
                    route=route,
                    resource=resource,
                    controller=controller,
                    handler=handler,
                    source=SourceRef(
                        path=display_path,
                        line=1,
                        symbol=handler,
                        sha256=document_sha256,
                    ),
                    assigned_source=None,
                    complexity=min(100, complexity),
                    priority=0,
                    framework="OpenAPI",
                    contract_path=display_path,
                )
            )
    return result


def _python_candidates(path: Path, relative: str) -> list[_Candidate]:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(text, filename=relative)
    except (OSError, SyntaxError):
        return []
    result: list[_Candidate] = []
    for node in ast.walk(tree):
        if isinstance(node, (ast.Assign, ast.AnnAssign)):
            targets = node.targets if isinstance(node, ast.Assign) else [node.target]
            value = node.value
            if not any(isinstance(target, ast.Name) and target.id == "ROUTES" for target in targets):
                continue
            if not isinstance(value, ast.Dict):
                continue
            for key, handler_node in zip(value.keys, value.values, strict=True):
                parsed = _routes_key(key)
                if parsed is None:
                    continue
                method, route = parsed
                handler = _ast_name(handler_node)
                result.append(
                    _Candidate(
                        method=method,
                        route=route,
                        resource=_resource_from_route(route),
                        controller="ROUTES",
                        handler=handler,
                        source=SourceRef(
                            path=relative, line=getattr(key, "lineno", node.lineno), symbol=handler
                        ),
                        assigned_source=relative,
                        complexity=1,
                        priority=1,
                        language="Python",
                        framework="ROUTES map",
                    )
                )
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for decorator in node.decorator_list:
            for method, route, controller in _python_decorator(decorator):
                result.append(
                    _Candidate(
                        method=method,
                        route=route,
                        resource=_resource_from_route(route),
                        controller=controller,
                        handler=node.name,
                        source=SourceRef(path=relative, line=decorator.lineno, symbol=node.name),
                        assigned_source=relative,
                        complexity=1 + len(node.args.args),
                        priority=2,
                        language="Python",
                        framework="Python route annotations",
                    )
                )
    return result


def _annotation_candidates(path: Path, relative: str) -> list[_Candidate]:
    try:
        text = path.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return []
    suffix = path.suffix.casefold()
    result: list[_Candidate] = []
    if suffix in {".js", ".jsx", ".ts", ".tsx"}:
        pattern = re.compile(
            r"(?P<controller>[A-Za-z_$][\w$]*)\s*\.\s*"
            r"(?P<method>get|post|put|patch|delete|head|options)\s*\(\s*"
            r"(?P<quote>['\"`])(?P<route>/[^'\"`]*)\3",
            re.IGNORECASE,
        )
        for match in pattern.finditer(text):
            method = match.group("method").upper()
            route = _normalize_route(match.group("route"))
            handler = _handler_after_route(text[match.end() : match.end() + 512])
            result.append(
                _Candidate(
                    method=method,
                    route=route,
                    resource=_resource_from_route(route),
                    controller=match.group("controller")[:256],
                    handler=handler,
                    source=SourceRef(path=relative, line=_line_at(text, match.start()), symbol=handler),
                    assigned_source=relative,
                    complexity=1,
                    priority=2,
                    language="TypeScript" if suffix in {".ts", ".tsx"} else "JavaScript",
                    framework="JavaScript router annotations",
                )
            )
    elif suffix == ".java":
        spring = re.compile(
            r"@(?P<kind>Get|Post|Put|Patch|Delete|Request)Mapping\s*\("
            r"(?P<body>[^)]{0,1024})\)",
            re.IGNORECASE,
        )
        for match in spring.finditer(text):
            body = match.group("body")
            route_match = re.search(r"(?:value|path)\s*=\s*['\"]([^'\"]+)['\"]|['\"]([^'\"]+)['\"]", body)
            if route_match is None:
                continue
            kind = match.group("kind").upper()
            method = kind if kind != "REQUEST" else _spring_request_method(body)
            if method not in _METHOD_SET:
                continue
            route = _normalize_route(route_match.group(1) or route_match.group(2))
            handler = _following_method_name(text[match.end() : match.end() + 1024])
            result.append(
                _Candidate(
                    method=method,
                    route=route,
                    resource=_resource_from_route(route),
                    controller="Spring",
                    handler=handler,
                    source=SourceRef(path=relative, line=_line_at(text, match.start()), symbol=handler),
                    assigned_source=relative,
                    complexity=1,
                    priority=2,
                    language="Java",
                    framework="Spring annotations",
                )
            )
    elif suffix == ".cs":
        dotnet = re.compile(
            r"\[Http(?P<method>Get|Post|Put|Patch|Delete|Head|Options)\s*(?:\(\s*['\"]([^'\"]*)['\"]\s*\))?\]",
            re.IGNORECASE,
        )
        for match in dotnet.finditer(text):
            route = _normalize_route(match.group(2) or "/")
            handler = _following_method_name(text[match.end() : match.end() + 1024])
            result.append(
                _Candidate(
                    method=match.group("method").upper(),
                    route=route,
                    resource=_resource_from_route(route),
                    controller="ASP.NET",
                    handler=handler,
                    source=SourceRef(path=relative, line=_line_at(text, match.start()), symbol=handler),
                    assigned_source=relative,
                    complexity=1,
                    priority=2,
                    language="C#",
                    framework="ASP.NET annotations",
                )
            )
    return result


def _routes_key(node: ast.expr | None) -> tuple[str, str] | None:
    if not isinstance(node, ast.Tuple) or len(node.elts) != 2:
        return None
    method_node, route_node = node.elts
    if not (
        isinstance(method_node, ast.Constant)
        and isinstance(method_node.value, str)
        and isinstance(route_node, ast.Constant)
        and isinstance(route_node.value, str)
    ):
        return None
    method = method_node.value.upper()
    if method not in _METHOD_SET:
        return None
    return method, _normalize_route(route_node.value)


def _python_decorator(node: ast.expr) -> list[tuple[str, str, str | None]]:
    if not isinstance(node, ast.Call):
        return []
    name = _ast_name(node.func)
    if not name:
        return []
    method_name = name.rsplit(".", 1)[-1].casefold()
    controller = name.rsplit(".", 1)[0][:256] if "." in name else None
    route = _first_string(node.args)
    if route is None:
        return []
    if method_name in _OPENAPI_METHODS:
        return [(method_name.upper(), _normalize_route(route), controller)]
    if method_name not in {"route", "api_route"}:
        return []
    methods: list[str] = []
    for keyword in node.keywords:
        if keyword.arg != "methods" or not isinstance(keyword.value, (ast.List, ast.Tuple, ast.Set)):
            continue
        for item in keyword.value.elts:
            if isinstance(item, ast.Constant) and isinstance(item.value, str):
                value = item.value.upper()
                if value in _METHOD_SET:
                    methods.append(value)
    return [(method, _normalize_route(route), controller) for method in sorted(set(methods))]


def _first_string(nodes: Sequence[ast.expr]) -> str | None:
    if not nodes:
        return None
    first = nodes[0]
    return first.value if isinstance(first, ast.Constant) and isinstance(first.value, str) else None


def _ast_name(node: ast.AST) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = _ast_name(node.value)
        return f"{parent}.{node.attr}" if parent else node.attr
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def _group_candidates(candidates: Iterable[_Candidate]) -> dict[tuple[str, str], list[_Candidate]]:
    result: defaultdict[tuple[str, str], list[_Candidate]] = defaultdict(list)
    for item in candidates:
        if item.method in _METHOD_SET:
            result[(item.method, item.route)].append(item)
    return dict(result)


def _merge_shared_handlers(
    groups: dict[str, list[SharedHandler]], endpoint_ids: set[str]
) -> list[SharedHandler]:
    result: list[SharedHandler] = []
    for name, declarations in sorted(groups.items()):
        endpoints = sorted({endpoint for item in declarations for endpoint in item.endpoints})
        unknown = set(endpoints) - endpoint_ids
        if unknown:
            raise ShardAggregationError(
                f"shared handler {name} references unknown endpoints: {sorted(unknown)}"
            )
        sources = _unique_sources(source for item in declarations for source in item.customization_sources)
        result.append(SharedHandler(name=name, endpoints=endpoints, customization_sources=sources))
    return result


def _unique_uncertainties(values: Iterable[Uncertainty]) -> list[Uncertainty]:
    unique: dict[bytes, Uncertainty] = {}
    for value in values:
        key = canonical_json(value.model_dump(mode="json"))
        unique[key] = value
    return [unique[key] for key in sorted(unique)]


def _unique_handler_proposals(values: Iterable[Any]) -> list[Any]:
    unique: dict[tuple[str, str, str, int | None], Any] = {}
    for value in values:
        key = (value.handler, value.champion_resource, value.source.path, value.source.line)
        unique[key] = value
    return [unique[key] for key in sorted(unique)]


def _unique_sources(values: Iterable[SourceRef]) -> list[SourceRef]:
    unique: dict[tuple[str, int | None, str | None, str | None], SourceRef] = {}
    for value in values:
        key = (value.path, value.line, value.symbol, value.sha256)
        unique[key] = value
    return [unique[key] for key in sorted(unique, key=lambda item: (item[0], item[1] or 0, item[2] or ""))]


def _endpoint_source_paths(endpoint: EndpointDiscovery) -> set[str]:
    paths = {endpoint.handler_source.path, endpoint.route_source.path}
    for input_field in endpoint.inputs:
        paths.update(source.path for source in input_field.sources)
    paths.update(source.path for source in endpoint.response.sources)
    for rule in endpoint.rules:
        paths.update(source.path for source in rule.sources)
    for relationship in endpoint.relationships:
        paths.update(source.path for source in relationship.sources)
    for effect in endpoint.effects:
        paths.update(source.path for source in effect.sources)
    return {normalize_public_relative_path(path) for path in paths}


def _safe_walk(root: Path) -> Iterable[Path]:
    for directory, names, files in os.walk(root, topdown=True, followlinks=False):
        base = Path(directory)
        names[:] = sorted(
            name
            for name in names
            if name.casefold() not in _SKIP_PARTS
            and not (base / name).is_symlink()
            and not (base / name).is_junction()
        )
        for name in sorted(files):
            if name.casefold() == ".env" or name.casefold().startswith(".env."):
                continue
            path = base / name
            if path.is_file() and not path.is_symlink():
                yield path


def _iter_source_files(root: Path) -> Iterable[Path]:
    for path in _safe_walk(root):
        if path.suffix.casefold() in _SOURCE_SUFFIXES:
            yield path


def _normalize_route(value: str) -> str:
    route = value.strip().split("?", 1)[0].replace("\\", "/")
    if not route.startswith("/"):
        route = f"/{route}"
    route = re.sub(r"/+", "/", route)
    route = re.sub(r"/:([A-Za-z_][A-Za-z0-9_]*)", r"/{\1}", route)
    if len(route) > 1:
        route = route.rstrip("/")
    if not route or len(route) > 1024:
        raise ValueError("endpoint route is empty or too long")
    return route


def _resource_from_route(route: str) -> str:
    for part in route.strip("/").split("/"):
        if part and not part.startswith(("{", ":")):
            return _slug(part)
    return "root"


def _semantic_endpoint_id(method: str, handler: str | None, resource: str) -> str | None:
    if not handler:
        return None
    normalized_handler = _slug(handler).replace("-", "_")
    resource_names = {resource.replace("-", "_"), resource.rstrip("s").replace("-", "_")}
    actions = {
        "POST": ("create", ("create", "add")),
        "GET": ("read", ("get", "read", "list")),
        "PUT": ("update", ("update", "replace")),
        "PATCH": ("update", ("update", "patch")),
        "DELETE": ("delete", ("delete", "remove")),
    }
    configured = actions.get(method)
    if configured is None:
        return None
    action, prefixes = configured
    for prefix in prefixes:
        marker = f"{prefix}_"
        if (
            normalized_handler.startswith(marker)
            and normalized_handler.removeprefix(marker) in resource_names
        ):
            return f"{resource}.{action}"
    return None


def _route_prefix(route: str) -> str:
    resource = _resource_from_route(route)
    return "/" if resource == "root" else f"/{resource}"


def _slug(value: str | None) -> str:
    normalized = re.sub(r"[^a-z0-9]+", "-", (value or "resource").casefold()).strip("-")
    return (normalized or "resource")[:128]


def _most_common(values: Counter[str]) -> str | None:
    known = [(count, value) for value, count in values.items()]
    return max(known, default=(0, ""), key=lambda item: (item[0], item[1]))[1] or None


def _language_from_files(paths: Sequence[Path]) -> str | None:
    mapping = {
        ".py": "Python",
        ".js": "JavaScript",
        ".jsx": "JavaScript",
        ".ts": "TypeScript",
        ".tsx": "TypeScript",
        ".java": "Java",
        ".cs": "C#",
    }
    counts: Counter[str] = Counter(
        language for path in paths if (language := mapping.get(path.suffix.casefold())) is not None
    )
    return _most_common(counts)


def _estimated_json_tokens(value: Any) -> int:
    encoded = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    return (len(encoded) + 2) // 3


def _line_at(text: str, offset: int) -> int:
    return text.count("\n", 0, offset) + 1


def _handler_after_route(value: str) -> str | None:
    match = re.search(r"^\s*,\s*([A-Za-z_$][\w$]*)", value)
    return match.group(1)[:256] if match else None


def _following_method_name(value: str) -> str | None:
    match = re.search(
        r"\b(?:public|private|protected|static|async|virtual|override|final|synchronized|\s)+"
        r"[A-Za-z_$][\w$<>,.?\[\]]*\s+([A-Za-z_$][\w$]*)\s*\(",
        value,
    )
    return match.group(1)[:256] if match else None


def _spring_request_method(value: str) -> str:
    match = re.search(r"RequestMethod\.(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)", value)
    return match.group(1) if match else ""


__all__ = [
    "DEFAULT_CONTEXT_WINDOW_TOKENS",
    "DEFAULT_MAX_OUTPUT_TOKENS",
    "DEFAULT_REASONING_RESERVE_TOKENS",
    "DEFAULT_SAFETY_MARGIN_TOKENS",
    "CapacityExceededError",
    "ShardAggregationError",
    "build_discovery_queue",
    "build_endpoint_inventory",
    "build_planning_queue",
    "discovery_sha256",
    "estimate_discovery_capacity",
    "estimate_planning_capacity",
    "inventory_from_discovery",
    "inventory_sha256",
    "reduce_discovery_shards",
    "reduce_planning_shards",
    "shard_task_sha256",
]
