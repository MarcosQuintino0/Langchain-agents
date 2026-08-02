from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator, FormatChecker

from qa_agents.artifacts import ArtifactStore
from qa_agents.config import AppConfig
from qa_agents.schemas.final import FinalReport
from tests.scenario_helpers import (
    LabWorkspace,
    SequencedSuiteExecutor,
    approved_audit,
    base_scenario,
    builder_outputs,
    create_offline_session,
    execution_report,
    offline_scripts,
    passing_analysis,
    static_report,
)

PUBLIC_SUBMISSION_SCHEMA = Path(r"C:\qa-api-agent-lab\public\schemas\lab-submission.schema.json")
PUBLIC_USAGE_SCHEMA = Path(r"C:\qa-api-agent-lab\public\schemas\usage.schema.json")


def _install_public_submission_schema(lab: LabWorkspace) -> tuple[Path, dict[str, Any]]:
    if not PUBLIC_SUBMISSION_SCHEMA.is_file():
        pytest.skip("canonical public lab-submission schema is unavailable")
    target = lab.root / "contract" / "schemas" / "lab-submission.schema.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(PUBLIC_SUBMISSION_SCHEMA, target)
    value = json.loads(target.read_text(encoding="utf-8"))
    assert isinstance(value, dict)
    return target, value


def _install_public_usage_schema(lab: LabWorkspace) -> tuple[Path, dict[str, Any]]:
    if not PUBLIC_USAGE_SCHEMA.is_file():
        pytest.skip("canonical public usage schema is unavailable")
    target = lab.root / "contract" / "schemas" / "usage.schema.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(PUBLIC_USAGE_SCHEMA, target)
    value = json.loads(target.read_text(encoding="utf-8"))
    assert isinstance(value, dict)
    return target, value


def _approved_session(
    app_config: AppConfig,
    lab: LabWorkspace,
    *,
    run_id: str,
    corrupt_traceability: bool = False,
):
    discovery, plan = base_scenario(lab)
    builders = builder_outputs(plan)
    if corrupt_traceability:
        resource_result = next(item for item in builders if item.mode == "resource")
        assert resource_result.files
        original = resource_result.files[0]
        changed = original.content.replace(
            "@alvo users.create:CAT-01",
            "@alvo unknown-target",
        )
        assert changed != original.content
        resource_result.files[0] = original.model_copy(update={"content": changed})
    executor = SequencedSuiteExecutor(
        validation_reports=[static_report()],
        execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
    )
    session = create_offline_session(
        app_config,
        lab,
        run_id=run_id,
        scripts=offline_scripts(
            discovery,
            plan=plan,
            builders=builders,
            analyses=[passing_analysis()],
            audits=[approved_audit()],
        ),
        executor=executor,
    )
    return session


@pytest.mark.integration
def test_present_public_schema_writes_authoritative_submission_for_approved_run(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    _, schema = _install_public_submission_schema(lab_workspace)
    _, usage_schema = _install_public_usage_schema(lab_workspace)
    session = _approved_session(
        app_config,
        lab_workspace,
        run_id="lab-submission-success",
    )

    state = session.invoke()

    authoritative = lab_workspace.cypress / "lab-submission.json"
    assert state["status"] == "approved"
    assert state["decision"] == "final"
    assert authoritative.is_file()
    payload = json.loads(authoritative.read_text(encoding="utf-8"))
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(payload)
    assert payload["runId"] == session.run_id
    assert len(payload["scenarios"]) == 12
    assert all(item["status"] == "implemented" for item in payload["scenarios"])
    artifact = ArtifactStore(session.run_dir).read_json(state["lab_submission_ref"])
    assert artifact == payload
    authoritative_usage = session.run_dir / "lab-usage.json"
    assert authoritative_usage.is_file()
    usage_payload = json.loads(authoritative_usage.read_text(encoding="utf-8"))
    Draft202012Validator(usage_schema, format_checker=FormatChecker()).validate(usage_payload)
    assert usage_payload["runId"] == session.run_id
    assert usage_payload["availability"] == "partial"
    usage_artifact = ArtifactStore(session.run_dir).read_json(state["lab_usage_ref"])
    assert usage_artifact == usage_payload
    final = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert final.status == "approved"
    assert final.approved is True
    event = next(item for item in state["events"] if item.get("phase") == "final_report")
    assert event["lab_submission"] == "created"
    assert event["lab_usage"] == "created"


@pytest.mark.integration
def test_present_invalid_usage_schema_blocks_approval_and_leaves_no_partial_export(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    _install_public_submission_schema(lab_workspace)
    usage_path, usage_schema = _install_public_usage_schema(lab_workspace)
    required = usage_schema.setdefault("required", [])
    assert isinstance(required, list)
    required.append("intentionallyMissing")
    usage_path.write_text(json.dumps(usage_schema, indent=2) + "\n", encoding="utf-8")
    session = _approved_session(
        app_config,
        lab_workspace,
        run_id="lab-usage-gate-failure",
    )

    state = session.invoke()

    blockers = [item for item in state["blockers"] if item.get("code") == "LAB-USAGE-INVALID"]
    assert state["status"] == "blocked"
    assert state["decision"] == "incomplete"
    assert len(blockers) == 1
    assert blockers[0]["material"] is True
    assert (lab_workspace.cypress / "lab-submission.json").is_file()
    assert not (session.run_dir / "lab-usage.json").exists()
    assert not state.get("lab_usage_ref")
    final = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert final.approved is False
    assert any(item.get("code") == "LAB-USAGE-INVALID" for item in final.blockers)
    event = next(item for item in state["events"] if item.get("phase") == "final_report")
    assert event["lab_submission"] == "created"
    assert event["lab_usage"] == "validation_failed"


@pytest.mark.integration
def test_present_public_schema_blocks_approval_when_submission_cannot_be_produced(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    _install_public_submission_schema(lab_workspace)
    session = _approved_session(
        app_config,
        lab_workspace,
        run_id="lab-submission-gate-failure",
        corrupt_traceability=True,
    )

    state = session.invoke()

    blockers = [item for item in state["blockers"] if item.get("code") == "LAB-SUBMISSION-INVALID"]
    assert state["status"] == "blocked"
    assert state["decision"] == "incomplete"
    assert len(blockers) == 1
    blocker = blockers[0]
    assert blocker["material"] is True
    assert blocker["message"] == "Canonical public lab submission could not be produced and validated"
    detail = str(blocker["detail"])
    assert "complete submission requires every applicable target to be traceable" in detail
    assert "unknown-target" not in detail
    assert "sk-or-" not in detail.casefold()
    assert "vault" not in detail.casefold()
    assert not (lab_workspace.cypress / "lab-submission.json").exists()
    final = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert final.status == "blocked"
    assert final.approved is False
    assert any(item.get("code") == "LAB-SUBMISSION-INVALID" for item in final.blockers)
    event = next(item for item in state["events"] if item.get("phase") == "final_report")
    assert event["lab_submission"] == "validation_failed"


@pytest.mark.integration
def test_invalid_usage_schema_is_persisted_on_an_early_terminal_path(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
) -> None:
    usage_path, usage_schema = _install_public_usage_schema(lab_workspace)
    required = usage_schema.setdefault("required", [])
    assert isinstance(required, list)
    required.append("intentionallyMissing")
    usage_path.write_text(json.dumps(usage_schema, indent=2) + "\n", encoding="utf-8")
    limits = app_config.limits.model_copy(update={"max_llm_calls": 1})
    constrained = app_config.model_copy(update={"limits": limits})
    discovery, plan = base_scenario(lab_workspace)
    session = create_offline_session(
        constrained,
        lab_workspace,
        run_id="lab-usage-early-terminal",
        scripts=offline_scripts(discovery, plan=plan),
        executor=SequencedSuiteExecutor(
            validation_reports=[static_report()],
            execution_reports=[execution_report(backend_hash=discovery.backend_hash_after)],
        ),
        condition="plan",
    )

    state = session.invoke()

    blockers = [item for item in state["blockers"] if item.get("code") == "LAB-USAGE-INVALID"]
    assert state["status"] == "blocked"
    assert state["decision"] == "incomplete"
    assert len(blockers) == 1
    assert not (session.run_dir / "lab-usage.json").exists()
    assert not state.get("lab_usage_ref")
    final = FinalReport.model_validate(ArtifactStore(session.run_dir).read_json(state["final_report_ref"]))
    assert final.status == "blocked"
    assert any(item.get("code") == "LAB-USAGE-INVALID" for item in final.blockers)
    event = next(item for item in state["events"] if item.get("phase") == "incomplete_report")
    assert event["lab_usage"] == "validation_failed"
