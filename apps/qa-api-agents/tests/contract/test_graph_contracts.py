from __future__ import annotations

import json
from pathlib import Path

import pytest

from qa_agents.artifacts import ArtifactStore, sha256_tree
from qa_agents.config import AppConfig
from qa_agents.nodes.gates import manifest_gate
from qa_agents.nodes.sharding import dispatch_resource_builders
from qa_agents.schemas.coverage import Category, TargetStatus
from qa_agents.schemas.final import FinalReport
from qa_agents.schemas.repair import RepairAction, RepairReport
from qa_agents.schemas.work_units import (
    BuilderResult,
    FilePatch,
    PlanChangeRequest,
    PlanningResult,
    WorkUnit,
    WorkUnits,
)
from tests.scenario_helpers import (
    LabWorkspace,
    SequencedSuiteExecutor,
    approved_audit,
    base_scenario,
    builder_outputs,
    create_offline_session,
    discovery_report,
    execution_report,
    false_na_audit,
    incomplete_audit,
    missing_target_audit,
    offline_scripts,
    passing_analysis,
    planning_result,
    repair_report,
    repairable_audit,
    static_report,
)

pytestmark = pytest.mark.contract


def test_manifest_gate_rejects_an_entire_discovered_endpoint_omission(tmp_path: Path) -> None:
    discovery = discovery_report("a" * 64, resources=("users", "accounts"))
    plan = planning_result(discovery, resources=("users",))
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(plan.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    problems = manifest_gate(
        plan.coverage_plan,
        plan.work_units,
        discovery,
        {"users": manifest_path},
    )

    codes = {problem["code"] for problem in problems}
    assert "MANIFEST-ENDPOINT-INVENTORY-MISMATCH" in codes
    assert "MANIFEST-RESOURCE-INVENTORY-MISMATCH" in codes


def test_manifest_field_reconciliation_requires_an_explicit_field_token(tmp_path: Path) -> None:
    discovery = discovery_report("a" * 64)
    endpoint = discovery.endpoints[0]
    discovery = discovery.model_copy(
        update={
            "endpoints": [
                endpoint.model_copy(update={"inputs": [endpoint.inputs[0].model_copy(update={"name": "id"})]})
            ]
        }
    )
    planning = planning_result(discovery)
    endpoint_plan = planning.coverage_plan.endpoints[0]
    targets = [
        target.model_copy(update={"subject": f"invalid contract for {target.category.value}"})
        if target.category in {Category.CAT02, Category.CAT03, Category.CAT04}
        else target
        for target in endpoint_plan.targets
    ]
    plan = planning.coverage_plan.model_copy(
        update={"endpoints": [endpoint_plan.model_copy(update={"targets": targets})]}
    )
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(planning.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    problems = manifest_gate(plan, planning.work_units, discovery, {"users": manifest_path})

    field_problems = [item for item in problems if item["code"] == "MANIFEST-FIELD-UNRECONCILED"]
    assert {item["category"] for item in field_problems} == {"CAT-02", "CAT-03", "CAT-04"}


def test_manifest_gate_rejects_cat08_as_entirely_not_applicable(tmp_path: Path) -> None:
    discovery = discovery_report("a" * 64)
    planning = planning_result(discovery)
    endpoint_plan = planning.coverage_plan.endpoints[0]
    targets = [
        target.model_copy(
            update={
                "status": TargetStatus.NOT_APPLICABLE,
                "oracle": None,
                "justification": "No access target was planned",
            }
        )
        if target.category == Category.CAT08
        else target
        for target in endpoint_plan.targets
    ]
    plan = planning.coverage_plan.model_copy(
        update={"endpoints": [endpoint_plan.model_copy(update={"targets": targets})]}
    )
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(planning.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    problems = manifest_gate(plan, planning.work_units, discovery, {"users": manifest_path})

    assert "MANIFEST-CAT08-ALL-NA" in {item["code"] for item in problems}


def test_planning_contract_and_manifest_gate_reject_unowned_target_spec_path(tmp_path: Path) -> None:
    discovery = discovery_report("a" * 64)
    planning = planning_result(discovery)
    endpoint = planning.coverage_plan.endpoints[0]
    targets = [
        target.model_copy(update={"spec_path": "cypress/e2e/apis/orders/orders.cy.js"})
        for target in endpoint.targets
    ]
    invalid_plan = planning.coverage_plan.model_copy(
        update={"endpoints": [endpoint.model_copy(update={"targets": targets})]}
    )
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(planning.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="outside its work unit"):
        PlanningResult(
            coverage_plan=invalid_plan,
            work_units=planning.work_units,
            manifests=planning.manifests,
        )

    problems = manifest_gate(
        invalid_plan,
        planning.work_units,
        discovery,
        {"users": manifest_path},
    )
    assert "MANIFEST-SPEC-PATH-UNOWNED" in {item["code"] for item in problems}


def test_planning_contract_and_manifest_gate_reject_an_endpoint_split_across_work_units(
    tmp_path: Path,
) -> None:
    discovery = discovery_report("a" * 64)
    planning = planning_result(discovery)
    endpoint = planning.coverage_plan.endpoints[0]
    midpoint = len(endpoint.targets) // 2
    left_ids = [target.target_id for target in endpoint.targets[:midpoint]]
    right_ids = [target.target_id for target in endpoint.targets[midpoint:]]
    targets = [
        target.model_copy(
            update={
                "spec_path": (
                    "cypress/e2e/apis/users/users-a.cy.js"
                    if target.target_id in left_ids
                    else "cypress/e2e/apis/users/users-b.cy.js"
                )
            }
        )
        for target in endpoint.targets
    ]
    split_plan = planning.coverage_plan.model_copy(
        update={"endpoints": [endpoint.model_copy(update={"targets": targets})]}
    )
    split_units = WorkUnits(
        foundation_owned_paths=planning.work_units.foundation_owned_paths,
        units=[
            WorkUnit(
                work_unit_id="users-a",
                resource="users",
                target_ids=left_ids,
                owned_paths=["cypress/e2e/apis/users/users-a.cy.js"],
            ),
            WorkUnit(
                work_unit_id="users-b",
                resource="users",
                target_ids=right_ids,
                owned_paths=["cypress/e2e/apis/users/users-b.cy.js"],
            ),
        ],
    )
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(planning.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="exactly one work unit"):
        PlanningResult(
            coverage_plan=split_plan,
            work_units=split_units,
            manifests=planning.manifests,
        )

    problems = manifest_gate(split_plan, split_units, discovery, {"users": manifest_path})
    assert "MANIFEST-ENDPOINT-WORK-UNIT-SPLIT" in {item["code"] for item in problems}


def test_planning_contract_and_manifest_gate_reject_a_mislabeled_work_unit_resource(
    tmp_path: Path,
) -> None:
    discovery = discovery_report("a" * 64)
    planning = planning_result(discovery)
    original = planning.work_units.units[0]
    mislabeled_units = WorkUnits(
        foundation_owned_paths=planning.work_units.foundation_owned_paths,
        units=[original.model_copy(update={"resource": "orders"})],
    )
    manifest_path = tmp_path / "users/_support/cobertura.json"
    manifest_path.parent.mkdir(parents=True)
    manifest_path.write_text(
        json.dumps(planning.manifests["users"].model_dump(mode="json", exclude_none=True)),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="resource differs"):
        PlanningResult(
            coverage_plan=planning.coverage_plan,
            work_units=mislabeled_units,
            manifests=planning.manifests,
        )

    problems = manifest_gate(
        planning.coverage_plan,
        mislabeled_units,
        discovery,
        {"users": manifest_path},
    )
    assert "MANIFEST-WORK-UNIT-RESOURCE-MISMATCH" in {item["code"] for item in problems}


def test_discovery_rejection_stops_before_planning_or_execution(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery = discovery_report(sha256_tree(lab_workspace.backend), rejected=True)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report()],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="discovery-rejected-run",
        scripts=offline_scripts(discovery),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    assert {blocker["code"] for blocker in state["active_blockers"]} == {"DISCOVERY-BACKEND-DRIFT"}
    assert "coverage_plan_ref" not in state
    assert "foundation_result_ref" not in state
    assert executor.validation_calls == []
    assert executor.execution_calls == []
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert report.status == "blocked"
    assert report.coverage_matrix == []


def test_manifest_rejection_stops_before_any_builder(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace, manifest_rejected=True)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report()],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="manifest-rejected-run",
        scripts=offline_scripts(discovery, plan=plan),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    blockers = state["active_blockers"]
    assert {blocker["code"] for blocker in blockers} == {"MANIFEST-FIELD-UNRECONCILED"}
    assert {blocker["category"] for blocker in blockers} == {"CAT-02", "CAT-03", "CAT-04"}
    assert "foundation_result_ref" not in state
    assert list(lab_workspace.cypress.glob("cypress/e2e/apis/**/*.cy.js")) == []
    assert executor.validation_calls == []
    assert executor.execution_calls == []


def test_failed_builder_is_a_blocker_and_short_circuits_downstream_execution(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="builder-failed-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan, failing_resource="users"),
            analyses=[passing_analysis()],
            audits=[incomplete_audit("Builder output was incomplete")],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    blocker_codes = {blocker["code"] for blocker in state["blockers"]}
    assert "BUILDER-FAILED" in blocker_codes
    assert "BUILDER-TARGET-MISMATCH" in blocker_codes
    assert executor.validation_calls == []
    assert executor.execution_calls == []


def test_failed_foundation_is_a_blocker_and_never_dispatches_resources(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="foundation-failed-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=[
                BuilderResult(mode="foundation", success=False, errors=["foundation exploded"]),
                *builder_outputs(plan)[1:],
            ],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    assert {blocker["code"] for blocker in state["blockers"]} == {"FOUNDATION-FAILED"}
    assert state["builder_results"] == []
    assert executor.validation_calls == []
    assert executor.execution_calls == []


def test_human_approved_plan_change_is_implemented_by_the_repairer(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    target_id = "users.create:CAT-13-omitted"
    outputs = builder_outputs(plan)
    resource = outputs[1].model_copy(
        update={
            "plan_change_requests": [
                PlanChangeRequest(
                    target_id=target_id,
                    endpoint_id="users.create",
                    category=Category.CAT05,
                    spec_path="cypress/e2e/apis/users/users.cy.js",
                    reason="Backend evidence conflicts with the normative target",
                    normative_effect="Strengthen the response oracle for the confirmed contract",
                    evidence="src/routes.py:7",
                )
            ]
        }
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="plan-change-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=[outputs[0], resource],
            analyses=[passing_analysis()],
            audits=[approved_audit()],
            repairs=[repair_report(1, finding_id=f"plan-change:{target_id}")],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    interrupted = session.invoke()
    assert "__interrupt__" in interrupted
    assert session.checkpoint_state()["next"] == ["human_interrupt"]

    state = session.resume({"action": "approve_plan_change", "target_ids": [target_id]})

    assert state["decision"] == "final"
    assert state["status"] == "approved"
    assert state["repair_round"] == 1
    assert len(state["plan_change_requests"]) == 1
    assert state["implemented_plan_change_target_ids"] == [target_id]
    assert session.checkpoint_state()["next"] == []


def test_contradictory_foundation_plan_change_is_rejected_before_human_approval(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    outputs = builder_outputs(plan)
    foundation = outputs[0].model_copy(
        update={
            "plan_change_requests": [
                PlanChangeRequest(
                    target_id="users.create:CAT-01",
                    endpoint_id="ghost.create",
                    category=Category.CAT12,
                    spec_path="cypress/e2e/apis/users/users.cy.js",
                    reason="Contradictory scripted request",
                    normative_effect="Replace the real target with a ghost endpoint",
                    evidence="src/routes.py:7",
                )
            ]
        }
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="contradictory-foundation-plan-change",
        scripts=offline_scripts(discovery, plan=plan, builders=[foundation, *outputs[1:]]),
        executor=SequencedSuiteExecutor(validation_reports=[], execution_reports=[]),
    )

    state = session.invoke()

    assert "__interrupt__" not in state
    assert state["status"] == "blocked"
    assert "PLAN-CHANGE-IDENTITY-CONTRADICTION" in {item["code"] for item in state["blockers"]}
    assert state["implemented_plan_change_target_ids"] == []


def test_noop_patch_cannot_mark_an_approved_plan_change_implemented(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    target_id = "users.create:CAT-05:noop"
    outputs = builder_outputs(plan)
    unchanged_content = outputs[1].files[0].content
    resource = outputs[1].model_copy(
        update={
            "plan_change_requests": [
                PlanChangeRequest(
                    target_id=target_id,
                    endpoint_id="users.create",
                    category=Category.CAT05,
                    spec_path="cypress/e2e/apis/users/users.cy.js",
                    reason="A material target was omitted",
                    normative_effect="Add the omitted target and its oracle",
                    evidence="src/routes.py:7",
                )
            ]
        }
    )
    noop = RepairReport(
        round=1,
        actions=[
            RepairAction(
                finding_id=f"plan-change:{target_id}",
                description="Claim implementation without changing bytes",
                patches=[
                    FilePatch(
                        path="cypress/e2e/apis/users/users.cy.js",
                        operation="replace",
                        content=unchanged_content,
                    )
                ],
            )
        ],
        summary="No byte changed",
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="noop-plan-change",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=[outputs[0], resource],
            analyses=[passing_analysis()],
            audits=[approved_audit()],
            repairs=[noop],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    interrupted = session.invoke()
    assert "__interrupt__" in interrupted
    state = session.resume({"action": "approve_plan_change", "target_ids": [target_id]})

    assert state["status"] == "blocked"
    assert "REPAIR-PATCH-REJECTED" in {item["code"] for item in state["blockers"]}
    assert target_id not in state["implemented_plan_change_target_ids"]


def test_audit_finding_cannot_repair_another_endpoints_work_unit(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery = discovery_report(sha256_tree(lab_workspace.backend), resources=("users", "orders"))
    plan = planning_result(discovery, resources=("users", "orders"))
    audit = repairable_audit(resource="users")
    cross_endpoint = audit.findings[0].model_copy(update={"file": "cypress/e2e/apis/orders/orders.cy.js"})
    audit = audit.model_copy(update={"findings": [cross_endpoint]})
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="cross-endpoint-repair",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[audit],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    assert "REPAIR-CONTEXT-REJECTED" in {item["code"] for item in state["blockers"]}
    assert state.get("repair_ref") is None


def test_auditor_missing_target_gets_explicit_human_approval_and_repair(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    synthetic_target_id = "users.create:CAT-05:missing-target-1"
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="auditor-missing-target-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis(), passing_analysis()],
            audits=[missing_target_audit(), approved_audit()],
            repairs=[repair_report(1, finding_id=f"plan-change:{synthetic_target_id}")],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report(), static_report()],
            execution_reports=[
                execution_report(backend_hash=discovery.backend_hash_after),
                execution_report(backend_hash=discovery.backend_hash_after),
            ],
        ),
    )

    interrupted = session.invoke()

    assert "__interrupt__" in interrupted
    assert [item["target_id"] for item in interrupted["plan_change_requests"]] == [synthetic_target_id]

    state = session.resume({"action": "approve_plan_change", "target_ids": [synthetic_target_id]})

    assert state["status"] == "approved"
    assert synthetic_target_id in state["implemented_plan_change_target_ids"]
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    row = next(item for item in report.coverage_matrix if item["target_id"] == synthetic_target_id)
    assert row["category"] == Category.CAT05.value
    assert row["spec_path"] == "cypress/e2e/apis/users/users.cy.js"


def test_false_na_approval_fails_closed_until_planner_owned_replan(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery = discovery_report(sha256_tree(lab_workspace.backend))
    plan = planning_result(discovery, false_na=("users", Category.CAT05))
    target_id = "users.create:CAT-05"
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="false-na-replan-required-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[false_na_audit()],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    interrupted = session.invoke()
    assert "__interrupt__" in interrupted

    state = session.resume({"action": "approve_plan_change", "target_ids": [target_id]})

    assert state["status"] == "blocked"
    assert state["decision"] == "incomplete"
    assert state.get("repair_ref") is None
    assert "PLAN-CHANGE-REPLAN-REQUIRED" in {item["code"] for item in state["blockers"]}
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    row = next(item for item in report.coverage_matrix if item["target_id"] == target_id)
    assert row["status"] == "naoAplica"
    assert row["oracle"] is None
    assert report.approved is False


def test_missing_target_without_a_unique_work_unit_never_offers_unsafe_repair(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="ghost-target-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[missing_target_audit(resource="ghost")],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )

    interrupted = session.invoke()

    assert "__interrupt__" in interrupted
    assert interrupted["plan_change_requests"] == []

    state = session.resume({"action": "stop"})

    assert state["status"] == "incomplete"
    assert state["decision"] == "incomplete"
    assert state.get("repair_ref") is None


def test_offline_session_never_constructs_an_openrouter_model(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[object] = []

    def forbidden_openrouter(*args: object, **kwargs: object) -> None:
        calls.extend((args, kwargs))
        raise AssertionError("offline graph attempted to construct an OpenRouter model")

    monkeypatch.setattr("qa_agents.models.factory.build_openrouter_model", forbidden_openrouter)
    discovery = discovery_report(sha256_tree(lab_workspace.backend), rejected=True)
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="offline-no-openrouter-run",
        scripts=offline_scripts(discovery),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report()],
        ),
    )

    state = session.invoke()

    assert state["offline"] is True
    assert calls == []


def test_fanout_send_payloads_are_sorted_and_branch_scoped() -> None:
    common = {
        "run_id": "fanout",
        "profile": "C2",
        "workspace_path": "workspace",
        "backend_path": "backend",
        "cypress_path": "cypress",
        "skill_snapshot_path": "snapshot",
        "skill_hash": "a" * 64,
        "run_dir": "run",
        "coverage_plan_ref": "ref",
        "offline": True,
        "provider_mode": "balanced",
        "approved_plan_change_requests": [],
        "manifest_baseline": {"cypress/e2e/apis/users/_support/cobertura.json": "a" * 64},
        "owned_paths": {"a-unit": ["a"], "z-unit": ["z"]},
        "task_path": None,
        "pending_work_units": [
            {"work_unit_id": "z-unit", "resource": "z", "target_ids": [], "owned_paths": []},
            {"work_unit_id": "a-unit", "resource": "a", "target_ids": [], "owned_paths": []},
        ],
        "backend_hash": "a" * 64,
        "audit_ref": "must-not-leak",
    }

    sends = dispatch_resource_builders(common)

    assert isinstance(sends, list)
    assert [send.node for send in sends] == ["resource_builder", "resource_builder"]
    assert [send.arg["work_unit"]["work_unit_id"] for send in sends] == ["a-unit", "z-unit"]
    expected_keys = {
        "run_id",
        "profile",
        "workspace_path",
        "backend_path",
        "cypress_path",
        "skill_snapshot_path",
        "skill_hash",
        "run_dir",
        "backend_hash",
        "coverage_plan_ref",
        "manifest_baseline",
        "owned_paths",
        "task_path",
        "offline",
        "provider_mode",
        "approved_plan_change_requests",
        "work_unit",
    }
    assert all(set(send.arg) == expected_keys for send in sends)
    assert all("audit_ref" not in send.arg for send in sends)
