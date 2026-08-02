from __future__ import annotations

from pathlib import Path

import pytest
import yaml

from qa_agents.nodes.inventory import (
    CapacityExceededError,
    ShardAggregationError,
    build_discovery_queue,
    build_endpoint_inventory,
    build_planning_queue,
    discovery_sha256,
    inventory_from_discovery,
    inventory_sha256,
    reduce_discovery_shards,
    reduce_planning_shards,
    shard_task_sha256,
)
from qa_agents.schemas.base import SourceRef
from qa_agents.schemas.coverage import (
    Category,
    CoverageManifestEndpoint,
    CoverageTarget,
    EndpointCoverage,
    Oracle,
    TargetStatus,
)
from qa_agents.schemas.discovery import (
    DiscoveryReport,
    EndpointDiscovery,
    ResponseShape,
    SecuritySurface,
)
from qa_agents.schemas.sharding import (
    DiscoveryShardResult,
    DiscoveryShardTask,
    PlanningShardResult,
    PlanningShardTask,
)


def _write_openapi(path: Path, indices: list[int]) -> None:
    paths = {
        f"/resource-{index // 4}/items/{index}": {
            "get": {
                "operationId": f"get_item_{index}",
                "tags": [f"resource-{index // 4}"],
                "responses": {"200": {"description": "ok"}},
            }
        }
        for index in indices
    }
    path.write_text(
        yaml.safe_dump({"openapi": "3.1.0", "info": {"title": "stress", "version": "1"}, "paths": paths}),
        encoding="utf-8",
    )


def _inventory(tmp_path: Path) -> tuple[Path, Path]:
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "service.py").write_text("# public backend fixture\n", encoding="utf-8")
    contract = tmp_path / "openapi.yaml"
    _write_openapi(contract, list(reversed(range(28))))
    return backend, contract


def _discovered(item: object) -> EndpointDiscovery:
    inventory_item = item
    source = inventory_item.sources[0]
    return EndpointDiscovery(
        endpoint_id=inventory_item.endpoint_id,
        resource=inventory_item.resource,
        method=inventory_item.method,
        route=inventory_item.route,
        handler=inventory_item.handler or inventory_item.endpoint_id,
        handler_source=source,
        route_source=source,
        response=ResponseShape(status_codes=[200], fields=["id"], sources=[source]),
        security=SecuritySurface(authentication="public contract", sources=[source]),
    )


def _discovery_results(queue: object) -> list[DiscoveryShardResult]:
    results: list[DiscoveryShardResult] = []
    for task in queue.tasks:
        assert isinstance(task, DiscoveryShardTask)
        results.append(
            DiscoveryShardResult(
                shard_id=task.shard_id,
                task_sha256=shard_task_sha256(task),
                inventory_sha256=task.inventory_sha256,
                endpoints=[_discovered(item) for item in task.endpoints],
            )
        )
    return results


def _oracle(endpoint_id: str, category: Category) -> Oracle:
    return Oracle(
        expected_behavior=f"{endpoint_id} satisfies {category.value}",
        detectable_defect=f"a {category.value} contract deviation",
        response_proof="status and body assertions",
        state_proof="independent API observation",
        executor_identity="authorized fixture user",
        observer_identity="authorized fixture observer",
        initial_state="isolated seeded state",
        test_data="unique deterministic payload",
        cleanup="delete data through the public API",
    )


def _planning_results(
    discovery: DiscoveryReport,
    queue: object,
) -> list[PlanningShardResult]:
    endpoints = {item.endpoint_id: item for item in discovery.endpoints}
    digest = discovery_sha256(discovery)
    results: list[PlanningShardResult] = []
    for task in queue.tasks:
        assert isinstance(task, PlanningShardTask)
        endpoint = endpoints[task.endpoint_id]
        source = endpoint.route_source
        targets = [
            CoverageTarget(
                target_id=f"{task.endpoint_id}:{category.value}",
                endpoint_id=task.endpoint_id,
                resource=task.resource,
                category=category,
                subject=f"{category.value} contract",
                status=TargetStatus.PLANNED,
                source=source,
                oracle=_oracle(task.endpoint_id, category),
                spec_path=task.spec_path,
            )
            for category in Category
        ]
        results.append(
            PlanningShardResult(
                shard_id=task.shard_id,
                task_sha256=shard_task_sha256(task),
                discovery_sha256=digest,
                endpoint=EndpointCoverage(endpoint_id=task.endpoint_id, targets=targets),
                manifest_endpoint=CoverageManifestEndpoint(
                    endpoint=f"{endpoint.method} {endpoint.route}",
                    cats=list(Category),
                    schemaEntrada=(
                        "public contract request schema"
                        if endpoint.method in {"POST", "PUT", "PATCH"}
                        else None
                    ),
                ),
            )
        )
    return results


def test_openapi_inventory_and_queues_are_deterministic_and_bounded(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    first = build_endpoint_inventory(backend, contract_paths=[contract])

    _write_openapi(contract, list(range(28)))
    second = build_endpoint_inventory(backend, contract_paths=[contract])

    assert first == second
    assert len(first.endpoints) == 28
    assert len({(item.method, item.route) for item in first.endpoints}) == 28
    assert first.endpoints == sorted(
        first.endpoints,
        key=lambda item: (item.route, item.method, item.endpoint_id),
    )

    queue = build_discovery_queue(first, max_endpoints_per_shard=2)

    assert queue.input_sha256 == inventory_sha256(first)
    assert len(queue.tasks) == 14
    assert max(len(task.endpoints) for task in queue.tasks if isinstance(task, DiscoveryShardTask)) == 2
    assert all(task.capacity.fits for task in queue.tasks)
    assert all(
        len(task.endpoints) < len(first.endpoints)
        for task in queue.tasks
        if isinstance(task, DiscoveryShardTask)
    )
    assert [
        endpoint.endpoint_id
        for task in queue.tasks
        if isinstance(task, DiscoveryShardTask)
        for endpoint in task.endpoints
    ] == [item.endpoint_id for item in first.endpoints]


def test_routes_map_and_framework_annotations_are_combined_without_duplicates(tmp_path: Path) -> None:
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "routes.py").write_text(
        'ROUTES = {("POST", "/users"): "create_user"}\n\n'
        '@app.get("/health")\n'
        "def health():\n"
        '    return {"ok": True}\n',
        encoding="utf-8",
    )

    inventory = build_endpoint_inventory(backend)

    assert [(item.method, item.route) for item in inventory.endpoints] == [
        ("GET", "/health"),
        ("POST", "/users"),
    ]
    assert next(item for item in inventory.endpoints if item.route == "/users").endpoint_id == "users.create"
    assert all(item.assigned_source_paths == ["routes.py"] for item in inventory.endpoints)


def test_explicit_openapi_is_authoritative_over_unmatched_source_routes(tmp_path: Path) -> None:
    backend = tmp_path / "backend"
    backend.mkdir()
    (backend / "routes.py").write_text(
        'ROUTES = {("GET", "/canonical"): "canonical", ("GET", "/annotation-fragment"): "fragment"}\n',
        encoding="utf-8",
    )
    contract = tmp_path / "openapi.yaml"
    contract.write_text(
        yaml.safe_dump(
            {
                "openapi": "3.1.0",
                "info": {"title": "canonical", "version": "1"},
                "paths": {
                    "/canonical": {
                        "get": {
                            "operationId": "canonical",
                            "responses": {"200": {"description": "ok"}},
                        }
                    }
                },
            }
        ),
        encoding="utf-8",
    )

    inventory = build_endpoint_inventory(backend, contract_paths=[contract])

    assert [(item.method, item.route) for item in inventory.endpoints] == [("GET", "/canonical")]
    assert inventory.endpoints[0].assigned_source_paths == ["routes.py"]
    assert inventory.endpoints[0].sources[0].sha256 is not None


def test_inventory_hash_detects_contract_drift_without_route_changes(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    first = build_endpoint_inventory(backend, contract_paths=[contract])
    value = yaml.safe_load(contract.read_text(encoding="utf-8"))
    value["info"]["description"] = "contract bytes changed during a paused run"
    contract.write_text(yaml.safe_dump(value), encoding="utf-8")

    second = build_endpoint_inventory(backend, contract_paths=[contract])

    assert [(item.method, item.route) for item in first.endpoints] == [
        (item.method, item.route) for item in second.endpoints
    ]
    assert first.sources_sha256 != second.sources_sha256
    assert inventory_sha256(first) != inventory_sha256(second)


def test_28_endpoint_reducers_produce_exact_336_target_plan(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    inventory = build_endpoint_inventory(backend, contract_paths=[contract])
    discovery_queue = build_discovery_queue(inventory, max_endpoints_per_shard=2)
    discovery = reduce_discovery_shards(
        inventory,
        discovery_queue,
        list(reversed(_discovery_results(discovery_queue))),
        graphify_used=False,
        graphify_blocker="Graphify unavailable in deterministic unit fixture",
    )

    assert len(discovery.endpoints) == 28
    assert [item.endpoint_id for item in discovery.endpoints] == [
        item.endpoint_id for item in inventory.endpoints
    ]
    seeded_inventory = inventory_from_discovery(discovery)
    assert [item.endpoint_id for item in seeded_inventory.endpoints] == [
        item.endpoint_id for item in discovery.endpoints
    ]

    planning_queue = build_planning_queue(discovery)
    planning_results = _planning_results(discovery, planning_queue)
    planning = reduce_planning_shards(discovery, planning_queue, list(reversed(planning_results)))

    assert len(planning_queue.tasks) == 28
    assert all(task.capacity.fits for task in planning_queue.tasks)
    assert len(planning.coverage_plan.endpoints) == 28
    assert len(planning.coverage_plan.targets) == 336
    assert len({target.target_id for target in planning.coverage_plan.targets}) == 336
    assert {target.category for target in planning.coverage_plan.targets} == set(Category)
    assigned = [target_id for unit in planning.work_units.units for target_id in unit.target_ids]
    assert len(assigned) == 336
    assert len(set(assigned)) == 336
    assert len(planning.work_units.units) == 28
    assert max(len(unit.target_ids) for unit in planning.work_units.units) == 12
    owned_paths = [path for unit in planning.work_units.units for path in unit.owned_paths]
    assert len(owned_paths) == len(set(owned_paths)) == 28
    assert set(planning.manifests) == {item.resource for item in discovery.endpoints}
    assert {
        endpoint.endpoint for manifest in planning.manifests.values() for endpoint in manifest.endpoints
    } == {f"{item.method} {item.route}" for item in discovery.endpoints}


def test_queue_creation_fails_before_an_oversized_model_call(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    inventory = build_endpoint_inventory(backend, contract_paths=[contract])

    with pytest.raises(CapacityExceededError, match="exceeds shard capacity"):
        build_discovery_queue(
            inventory,
            max_endpoints_per_shard=1,
            context_window_tokens=4_096,
            max_output_tokens=800,
            reasoning_reserve_tokens=400,
            safety_margin_tokens=200,
        )


@pytest.mark.parametrize("mutation", ["missing", "duplicate"])
def test_discovery_reducer_rejects_lost_or_duplicate_partial_results(
    tmp_path: Path,
    mutation: str,
) -> None:
    backend, contract = _inventory(tmp_path)
    inventory = build_endpoint_inventory(backend, contract_paths=[contract])
    queue = build_discovery_queue(inventory, max_endpoints_per_shard=2)
    results = _discovery_results(queue)
    results = results[:-1] if mutation == "missing" else [*results, results[0]]

    with pytest.raises(ShardAggregationError, match="shard result mismatch"):
        reduce_discovery_shards(
            inventory,
            queue,
            results,
            graphify_used=False,
            graphify_blocker="Graphify unavailable in deterministic unit fixture",
        )


def test_planning_reducer_rejects_duplicate_target_across_shards(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    inventory = build_endpoint_inventory(backend, contract_paths=[contract])
    discovery_queue = build_discovery_queue(inventory, max_endpoints_per_shard=2)
    discovery = reduce_discovery_shards(
        inventory,
        discovery_queue,
        _discovery_results(discovery_queue),
        graphify_used=False,
        graphify_blocker="Graphify unavailable in deterministic unit fixture",
    )
    queue = build_planning_queue(discovery)
    results = _planning_results(discovery, queue)
    duplicate_id = results[0].endpoint.targets[0].target_id
    second_targets = list(results[1].endpoint.targets)
    second_targets[0] = second_targets[0].model_copy(update={"target_id": duplicate_id})
    results[1] = results[1].model_copy(
        update={"endpoint": results[1].endpoint.model_copy(update={"targets": second_targets})}
    )

    with pytest.raises(ShardAggregationError, match="globally unique"):
        reduce_planning_shards(discovery, queue, results)


def test_planning_reducer_rejects_manifest_drift(tmp_path: Path) -> None:
    backend, contract = _inventory(tmp_path)
    inventory = build_endpoint_inventory(backend, contract_paths=[contract])
    discovery_queue = build_discovery_queue(inventory, max_endpoints_per_shard=2)
    discovery = reduce_discovery_shards(
        inventory,
        discovery_queue,
        _discovery_results(discovery_queue),
        graphify_used=False,
        graphify_blocker="Graphify unavailable in deterministic unit fixture",
    )
    queue = build_planning_queue(discovery)
    results = _planning_results(discovery, queue)
    invalid_manifest = results[0].manifest_endpoint.model_copy(update={"cats": list(Category)[:-1]})
    results[0] = results[0].model_copy(update={"manifest_endpoint": invalid_manifest})

    with pytest.raises(ShardAggregationError, match="applicable categories differ"):
        reduce_planning_shards(discovery, queue, results)


def test_source_refs_remain_public_and_relative() -> None:
    source = SourceRef(path="src/routes.py", line=7, symbol="handler")
    assert source.path == "src/routes.py"
