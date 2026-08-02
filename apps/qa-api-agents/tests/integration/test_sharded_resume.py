from __future__ import annotations

from typing import Any

import pytest
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.errors import GraphRecursionError

from qa_agents.artifacts import ArtifactStore
from qa_agents.config import AppConfig
from qa_agents.graph import build_graph
from qa_agents.runtime import RunSession
from qa_agents.schemas.base import ArtifactRef
from qa_agents.schemas.coverage import CoveragePlan
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.sharding import (
    DiscoveryShardResult,
    DiscoveryShardTask,
    PlanningShardResult,
    PlanningShardTask,
    ShardIndex,
    ShardQueue,
)
from qa_agents.schemas.work_units import WorkUnits
from tests.scenario_helpers import (
    LabWorkspace,
    SequencedSuiteExecutor,
    base_scenario,
    create_offline_session,
    execution_report,
    offline_scripts,
    static_report,
)

pytestmark = pytest.mark.integration


def _invoke_graph(
    session: RunSession,
    value: dict[str, Any] | None,
    *,
    recursion_limit: int,
) -> dict[str, Any]:
    config = {
        "configurable": {"thread_id": session.run_id},
        "recursion_limit": recursion_limit,
    }
    with SqliteSaver.from_conn_string(str(session.checkpoint_path)) as checkpointer:
        graph = build_graph(session.services, checkpointer=checkpointer)
        return dict(graph.invoke(value, config=config))


def _result_ids(
    store: ArtifactStore,
    references: list[str],
    schema: type[DiscoveryShardResult] | type[PlanningShardResult],
) -> list[str]:
    return [schema.model_validate(store.read_json(reference)).shard_id for reference in references]


def test_sharded_checkpoint_reconstructs_and_resumes_without_duplicate_or_lost_results(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    resources = tuple(f"resource{ordinal:02d}" for ordinal in range(28))
    discovery, planning = base_scenario(lab_workspace, resources=resources)
    scripts = offline_scripts(discovery, plan=planning)
    run_id = "sharded-checkpoint-resume"
    first = create_offline_session(
        app_config,
        lab_workspace,
        run_id=run_id,
        scripts=scripts,
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
        condition="plan",
    )

    with pytest.raises(GraphRecursionError):
        _invoke_graph(first, dict(first.initial_state), recursion_limit=3)

    partial = first.checkpoint_state()
    partial_values = partial["values"]
    assert partial_values["run_id"] == run_id
    assert first.graph_config["configurable"]["thread_id"] == run_id
    assert partial["next"] == ["discovery_shard_agent"]
    assert 0 < partial_values["discovery_cursor"] < partial_values["discovery_shard_count"]
    partial_refs = list(partial_values["discovery_shard_refs"])
    assert len(partial_refs) == partial_values["discovery_cursor"]
    partial_store = ArtifactStore(first.run_dir)
    assert all(partial_store.resolve_ref(reference).is_file() for reference in partial_refs)
    partial_index = ShardIndex.model_validate(partial_store.read_json(partial_values["discovery_index_ref"]))
    assert partial_index.next_ordinal == len(partial_refs)
    assert [item.result_ref for item in partial_index.completed] == [
        ArtifactRef.model_validate_json(reference) for reference in partial_refs
    ]

    reconstructed = create_offline_session(
        app_config,
        lab_workspace,
        run_id=run_id,
        scripts=scripts,
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
        condition="plan",
        existing_run=True,
    )
    assert reconstructed.run_id == first.run_id
    assert reconstructed.graph_config["configurable"]["thread_id"] == run_id

    final = _invoke_graph(reconstructed, None, recursion_limit=64)
    checkpoint = reconstructed.checkpoint_state()
    assert checkpoint["next"] == []
    assert checkpoint["values"]["run_id"] == run_id
    assert final["run_id"] == run_id
    assert final["discovery_cursor"] == final["discovery_shard_count"] == 28
    assert final["planning_cursor"] == final["planning_shard_count"] == 28
    assert final["discovery_shard_refs"][: len(partial_refs)] == partial_refs
    assert final["discovery_index_ref"]
    assert final["planning_index_ref"]

    store = ArtifactStore(reconstructed.run_dir)
    discovery_queue = ShardQueue.model_validate(store.read_json(final["discovery_queue_ref"]))
    planning_queue = ShardQueue.model_validate(store.read_json(final["planning_queue_ref"]))
    expected_discovery = [
        task.shard_id for task in discovery_queue.tasks if isinstance(task, DiscoveryShardTask)
    ]
    expected_planning = [
        task.shard_id for task in planning_queue.tasks if isinstance(task, PlanningShardTask)
    ]
    returned_discovery = _result_ids(
        store,
        final["discovery_shard_refs"],
        DiscoveryShardResult,
    )
    returned_planning = _result_ids(
        store,
        final["planning_shard_refs"],
        PlanningShardResult,
    )
    assert returned_discovery == expected_discovery
    assert returned_planning == expected_planning
    assert len(returned_discovery) == len(set(returned_discovery))
    assert len(returned_planning) == len(set(returned_planning))
    discovery_index = ShardIndex.model_validate(store.read_json(final["discovery_index_ref"]))
    planning_index = ShardIndex.model_validate(store.read_json(final["planning_index_ref"]))
    assert discovery_index.next_ordinal == len(returned_discovery)
    assert planning_index.next_ordinal == len(returned_planning)
    assert all(task.capacity.fits for task in discovery_queue.tasks)
    assert all(task.capacity.fits for task in planning_queue.tasks)

    reduced_discovery = DiscoveryReport.model_validate(store.read_json(final["discovery_ref"]))
    reduced_plan = CoveragePlan.model_validate(store.read_json(final["coverage_plan_ref"]))
    reduced_work_units = WorkUnits.model_validate(store.read_json(final["work_units_ref"]))
    assert {item.endpoint_id for item in reduced_discovery.endpoints} == {
        f"{resource}.create" for resource in resources
    }
    assert len(reduced_plan.endpoints) == 28
    assert len(reduced_plan.targets) == 336
    target_ids = [target.target_id for target in reduced_plan.targets]
    assigned = [target_id for unit in reduced_work_units.units for target_id in unit.target_ids]
    owned_paths = [path for unit in reduced_work_units.units for path in unit.owned_paths]
    assert len(target_ids) == len(set(target_ids)) == 336
    assert len(assigned) == len(set(assigned)) == 336
    assert set(assigned) == set(target_ids)
    assert len(owned_paths) == len(set(owned_paths)) == 28
    shard_usage_keys = [(item["kind"], item["shard_id"]) for item in final["shard_usage"]]
    assert len(shard_usage_keys) == 56
    assert len(set(shard_usage_keys)) == 56
