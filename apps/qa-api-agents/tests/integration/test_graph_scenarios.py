from __future__ import annotations

import json

import pytest
from pydantic import SecretStr

from qa_agents.artifacts import ArtifactStore
from qa_agents.config import AppConfig
from qa_agents.exceptions import ConfigurationError
from qa_agents.runtime import create_session
from qa_agents.schemas.audit import AuditReport
from qa_agents.schemas.coverage import Category
from qa_agents.schemas.execution import FailureClassification
from qa_agents.schemas.final import FinalReport
from qa_agents.schemas.repair import RepairReport
from tests.scenario_helpers import (
    LabWorkspace,
    SequencedSuiteExecutor,
    approved_audit,
    base_scenario,
    builder_outputs,
    create_offline_session,
    execution_report,
    failing_analysis,
    false_na_audit,
    offline_scripts,
    passing_analysis,
    planning_result,
    product_defect_audit,
    repair_report,
    repairable_audit,
    static_report,
)


def test_approved_run_completes_fully_offline(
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
        run_id="approved-run",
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
    assert state["decision"] == "final"
    assert state["repair_round"] == 0
    assert state["offline"] is True
    assert state["usage"]["llm_calls"] == 6
    assert len(executor.validation_calls) == 1
    assert len(executor.execution_calls) == 1
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert report.status == "approved"
    assert report.approved is True
    assert report.implemented_complete is True
    assert report.exercised_complete is True
    assert len(report.endpoints) == 1
    assert len(report.coverage_matrix) == 12
    assert all("result" not in item for item in state["builder_results"])
    discovery_artifact = ArtifactStore(session.run_dir).read_json(state["discovery_ref"])
    assert discovery_artifact["graphify_blocker_detail"]
    checkpoint_json = json.dumps(session.checkpoint_state()["values"], sort_keys=True)
    assert 'describe("users"' not in checkpoint_json


def test_online_run_without_openrouter_key_interrupts_before_discovery(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    assert app_config.openrouter.api_key is None
    session = create_session(
        config=app_config,
        workspace=lab_workspace.root,
        backend=lab_workspace.backend,
        cypress=lab_workspace.cypress,
        skills_path=lab_workspace.skills,
        run_id="missing-openrouter-key-run",
        register=False,
    )

    state = session.invoke()

    assert "__interrupt__" in state
    assert state.get("discovery_ref") is None
    assert session.checkpoint_state()["next"] == ["preflight"]


def test_provider_incompatibility_interrupts_and_retries_after_probe(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    capability_error = ValueError("response_format is not supported by this endpoint")
    scripts = offline_scripts(
        discovery,
        plan=plan,
        builders=builder_outputs(plan),
        analyses=[passing_analysis()],
        audits=[approved_audit()],
    )
    scripts["discovery"] = [
        capability_error,
        capability_error,
        capability_error,
        capability_error,
        discovery,
    ]
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="provider-incompatible-run",
        scripts=scripts,
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
    )
    app_config.openrouter.api_key = SecretStr("offline-placeholder")
    session.initial_state["offline"] = False

    interrupted = session.invoke()

    assert "__interrupt__" in interrupted
    assert session.checkpoint_state()["next"] == ["discovery_shard_agent"]
    assert interrupted.get("discovery_ref") is None

    state = session.resume({"action": "retry_after_provider_probe"})

    assert state["status"] == "approved"
    assert state["decision"] == "final"


def test_repairable_cypress_failure_is_repaired_once_and_reaudited(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report(), static_report()],
        execution_reports=[
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
            execution_report(backend_hash=discovery.backend_hash_after),
        ],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="one-repair-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(), passing_analysis()],
            audits=[repairable_audit(finding_id="repair-1"), approved_audit()],
            repairs=[repair_report(1, finding_id="repair-1")],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "approved"
    assert state["decision"] == "final"
    assert state["repair_round"] == 1
    assert len(executor.validation_calls) == 2
    assert len(executor.execution_calls) == 2
    repaired_spec = lab_workspace.cypress / "cypress/e2e/apis/users/users.cy.js"
    assert repaired_spec.read_text(encoding="utf-8").startswith("// repaired round 1")
    assert (
        ArtifactStore(session.run_dir)
        .resolve_ref(state["repair_ref"])
        .as_posix()
        .endswith("/artifacts/repairer/v1/repair-report.json")
    )


@pytest.mark.parametrize(
    ("unresolved", "expected_code"),
    [
        (["repair-1"], "REPAIR-UNRESOLVED-FINDINGS"),
        ([], "REPAIR-ACCOUNTING-REJECTED"),
    ],
)
def test_repairer_cannot_omit_or_leave_an_approved_finding_unresolved(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    unresolved: list[str],
    expected_code: str,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
        ],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id=f"repair-accounting-{expected_code.casefold()}",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis()],
            audits=[repairable_audit(finding_id="repair-1")],
            repairs=[
                RepairReport(
                    round=1,
                    actions=[],
                    unresolved_finding_ids=unresolved,
                    summary="No repair action was applied",
                )
            ],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "blocked"
    assert state["decision"] == "incomplete"
    assert expected_code in {item["code"] for item in state["blockers"]}
    assert state["implemented_plan_change_target_ids"] == []
    assert len(executor.validation_calls) == 1
    assert len(executor.execution_calls) == 1
    spec = lab_workspace.cypress / "cypress/e2e/apis/users/users.cy.js"
    assert not spec.read_text(encoding="utf-8").startswith("// repaired")


def test_product_defect_is_reported_without_entering_repair(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(passed=False, backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="product-defect-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(classification=FailureClassification.PRODUCT_DEFECT)],
            audits=[product_defect_audit()],
        ),
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "product_defect"
    assert state["decision"] == "product_defect"
    assert state["repair_round"] == 0
    assert "repair_ref" not in state
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert report.status == "product_defect"
    assert report.approved is False


def test_false_not_applicable_is_preserved_as_an_auditable_rejection(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, _ = base_scenario(lab_workspace)
    plan = planning_result(discovery, false_na=("users", Category.CAT05))
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="false-na-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[false_na_audit()],
        ),
        executor=executor,
    )

    interrupted = session.invoke()
    assert interrupted["decision"] == "human"
    assert "__interrupt__" in interrupted
    state = session.resume({"action": "stop"})

    assert state["status"] == "incomplete"
    assert state["decision"] == "incomplete"
    audit = AuditReport.model_validate(ArtifactStore(session.run_dir).read_json(state["audit_ref"]))
    assert audit.findings[0].finding_type.value == "false_na"
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    false_na_rows = [row for row in report.coverage_matrix if row["status"] == "naoAplica"]
    assert [row["category"] for row in false_na_rows] == [Category.CAT05.value]
    assert report.approved is False


def test_resume_rejects_a_cypress_target_changed_after_checkpoint(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    discovery, _ = base_scenario(lab_workspace)
    plan = planning_result(discovery, false_na=("users", Category.CAT05))
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="resume-target-drift-run",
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
    monkeypatch.setenv("CYPRESS_BASE_URL", "https://api.example.com")

    with pytest.raises(ConfigurationError, match="changed after the checkpoint"):
        session.resume({"action": "stop"})


def test_nonlocal_target_confirmation_survives_a_later_human_repair_decision(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CYPRESS_BASE_URL", "https://staging.example.test")
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report(), static_report()],
        execution_reports=[
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
            execution_report(backend_hash=discovery.backend_hash_after),
        ],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="persistent-target-confirmation-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(), passing_analysis()],
            audits=[
                repairable_audit(finding_id="confirmed-target-repair", requires_human=True),
                approved_audit(),
            ],
            repairs=[repair_report(1, finding_id="confirmed-target-repair")],
        ),
        executor=executor,
    )

    preflight_interrupt = session.invoke()
    assert "__interrupt__" in preflight_interrupt

    repair_interrupt = session.resume({"action": "confirm_non_production"})
    assert "__interrupt__" in repair_interrupt
    assert repair_interrupt["decision"] == "human"

    state = session.resume({"action": "repair", "approved_by": "offline-test"})

    assert state["status"] == "approved"
    assert state["human_response"]["action"] == "repair"
    assert state["execution_target_confirmed_fingerprint"] == state["execution_target_fingerprint"]
    assert len(executor.execution_calls) == 2


def test_two_repair_rounds_use_versioned_evidence_before_approval(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report(), static_report(), static_report()],
        execution_reports=[
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
            execution_report(backend_hash=discovery.backend_hash_after),
        ],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="two-repair-run",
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
        executor=executor,
    )

    state = session.invoke()

    assert state["status"] == "approved"
    assert state["repair_round"] == 2
    assert len(executor.validation_calls) == 3
    assert len(executor.execution_calls) == 3
    store = ArtifactStore(session.run_dir)
    assert (store.artifacts_dir / "repairer/v1/repair-report.json").is_file()
    assert (store.artifacts_dir / "repairer/v2/repair-report.json").is_file()
    assert (store.artifacts_dir / "execution/v1/cypress-execution.json").is_file()
    assert (store.artifacts_dir / "execution/v2/cypress-execution.json").is_file()
    assert (store.artifacts_dir / "execution/v3/cypress-execution.json").is_file()
    repaired_spec = lab_workspace.cypress / "cypress/e2e/apis/users/users.cy.js"
    assert repaired_spec.read_text(encoding="utf-8").startswith("// repaired round 2")


def test_budget_exhaustion_wins_over_an_otherwise_approved_result(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    app_config.limits.max_total_tokens = 10
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="budget-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[passing_analysis()],
            audits=[approved_audit()],
        ),
        executor=executor,
    )
    session.initial_state["usage"] = {"total_tokens": 10}

    state = session.invoke()

    assert state["decision"] == "budget_exhausted"
    assert state["status"] == "budget_exhausted"
    assert state.get("coverage_plan_ref") is None
    assert executor.validation_calls == []
    assert executor.execution_calls == []
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert report.status == "budget_exhausted"
    assert report.approved is False


def test_material_human_interrupt_resumes_the_same_sqlite_checkpoint(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report(), static_report()],
        execution_reports=[
            execution_report(passed=False, backend_hash=discovery.backend_hash_after),
            execution_report(backend_hash=discovery.backend_hash_after),
        ],
    )
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="human-resume-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(), passing_analysis()],
            audits=[
                repairable_audit(finding_id="human-repair", requires_human=True),
                approved_audit(),
            ],
            repairs=[repair_report(1, finding_id="human-repair")],
        ),
        executor=executor,
    )

    interrupted = session.invoke()

    assert "__interrupt__" in interrupted
    assert interrupted["decision"] == "human"
    assert session.checkpoint_path.is_file()
    checkpoint = session.checkpoint_state()
    assert checkpoint["next"] == ["human_interrupt"]
    assert checkpoint["values"]["run_id"] == session.run_id

    resumed = session.resume({"action": "repair", "approved_by": "offline-test"})

    assert resumed["status"] == "approved"
    assert resumed["repair_round"] == 1
    assert resumed["human_response"] == {"action": "repair", "approved_by": "offline-test"}
    assert session.checkpoint_state()["next"] == []


def test_offline_resume_reconstructs_script_cursors_from_local_trace(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    scripts = offline_scripts(
        discovery,
        plan=plan,
        builders=builder_outputs(plan),
        analyses=[failing_analysis(), passing_analysis()],
        audits=[
            repairable_audit(finding_id="reconstructed-repair", requires_human=True),
            approved_audit(),
        ],
        repairs=[repair_report(1, finding_id="reconstructed-repair")],
    )
    first = create_offline_session(
        app_config,
        lab_workspace,
        run_id="reconstructed-resume-run",
        scripts=scripts,
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(passed=False, backend_hash=discovery.backend_hash_after)],
        ),
    )
    interrupted = first.invoke()
    assert interrupted["decision"] == "human"

    reconstructed = create_offline_session(
        app_config,
        lab_workspace,
        run_id="reconstructed-resume-run",
        scripts=scripts,
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
        existing_run=True,
    )
    final = reconstructed.resume({"action": "repair"})

    assert final["repair_round"] == 1
    assert final["status"] == "approved"


def test_human_accept_product_defect_updates_the_terminal_decision(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    discovery, plan = base_scenario(lab_workspace)
    session = create_offline_session(
        app_config,
        lab_workspace,
        run_id="human-product-defect-run",
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builder_outputs(plan),
            analyses=[failing_analysis(classification=FailureClassification.PRODUCT_DEFECT)],
            audits=[product_defect_audit(requires_human=True)],
        ),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(passed=False, backend_hash=discovery.backend_hash_after)],
        ),
    )

    interrupted = session.invoke()
    assert interrupted["decision"] == "human"

    state = session.resume({"action": "accept_product_defect"})

    assert state["decision"] == "product_defect"
    assert state["status"] == "product_defect"
    report = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert report.status == "product_defect"
    assert report.approved is False
