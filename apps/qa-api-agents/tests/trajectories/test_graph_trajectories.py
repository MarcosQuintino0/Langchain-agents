from __future__ import annotations

import json
from pathlib import Path

import pytest

from qa_agents.artifacts import ArtifactStore
from qa_agents.config import AppConfig
from tests.scenario_helpers import (
    LabWorkspace,
    SequencedSuiteExecutor,
    approved_audit,
    base_scenario,
    builder_outputs,
    create_offline_session,
    execution_report,
    failing_analysis,
    offline_scripts,
    passing_analysis,
    repair_report,
    repairable_audit,
    static_report,
)

pytestmark = pytest.mark.trajectory


def _started_phases(run_dir: Path) -> list[str]:
    path = run_dir / "events.ndjson"
    records = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines()]
    return [
        str(record["phase"])
        for record in records
        if record["event_type"] == "graph_phase" and record["status"] == "started"
    ]


def test_approved_trajectory_uses_the_fixed_topology(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="approved-trajectory",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[approved_audit()],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    state = session.invoke()

    assert state["status"] == "approved"
    assert _started_phases(session.run_dir) == [
        "preflight",
        "endpoint_inventory",
        "discovery_shard_agent",
        "reduce_discovery",
        "discovery_gate",
        "prepare_planning",
        "planner_shard_agent",
        "reduce_planning",
        "manifest_gate",
        "foundation_builder",
        "shard_work",
        "resource_builder",
        "merge_gate",
        "format_and_lint",
        "structural_gate",
        "cypress_execution",
        "execution_analyst",
        "independent_auditor",
        "decision_gate",
        "final_report",
    ]


def test_two_resource_fanout_joins_once_in_stable_work_unit_order(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace, resources=("users", "accounts"))
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="fanout-trajectory",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[approved_audit()],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "approved"
    builder_events = [event for event in state["events"] if event["phase"] == "resource_builder"]
    assert [event["work_unit_id"] for event in builder_events] == ["build-accounts", "build-users"]
    results = sorted(state["builder_results"], key=lambda item: item["work_unit_id"])
    assert [item["work_unit_id"] for item in results] == ["build-accounts", "build-users"]
    assert all(ArtifactStore(session.run_dir).resolve_ref(item["artifact_ref"]).is_file() for item in results)
    phases = _started_phases(session.run_dir)
    assert phases.count("resource_builder") == 2
    assert phases.count("merge_gate") == 1
    assert phases.index("merge_gate") > max(
        index for index, phase in enumerate(phases) if phase == "resource_builder"
    )
    assert len(executor.validation_calls) == 1
    changed = set(executor.validation_calls[0]["changed_files"])
    assert changed == {
        "cypress/support/api/generated.js",
        "cypress/e2e/apis/accounts/accounts.cy.js",
        "cypress/e2e/apis/users/users.cy.js",
    }


def test_two_repair_rounds_repeat_only_the_post_build_validation_cycle(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="repair-trajectory",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(), failing_analysis(), passing_analysis()],
            audits=[
                repairable_audit(finding_id="repair-1"),
                repairable_audit(finding_id="repair-2"),
                approved_audit(),
            ],
            repairs=[
                repair_report(1, finding_id="repair-1"),
                repair_report(2, finding_id="repair-2"),
            ],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report(), static_report(), static_report()],
            execution_reports=[
                execution_report(passed=False, backend_hash=discovery.backend_hash_after),
                execution_report(passed=False, backend_hash=discovery.backend_hash_after),
                execution_report(backend_hash=discovery.backend_hash_after),
            ],
        ),
    )

    state = session.invoke()

    assert state["status"] == "approved"
    phases = _started_phases(session.run_dir)
    for phase in (
        "preflight",
        "endpoint_inventory",
        "discovery_shard_agent",
        "reduce_discovery",
        "discovery_gate",
        "prepare_planning",
        "planner_shard_agent",
        "reduce_planning",
        "manifest_gate",
        "foundation_builder",
        "shard_work",
        "resource_builder",
        "merge_gate",
    ):
        assert phases.count(phase) == 1
    for phase in (
        "format_and_lint",
        "structural_gate",
        "cypress_execution",
        "execution_analyst",
        "independent_auditor",
        "decision_gate",
    ):
        assert phases.count(phase) == 3
    assert phases.count("repair_agent") == 2
    assert phases[-1] == "final_report"
