from __future__ import annotations

import json
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from jsonschema import Draft202012Validator, FormatChecker
from pydantic import ValidationError

from qa_agents.lab_contracts import (
    LabAvailability,
    LabCategory,
    LabContractError,
    LabMethod,
    LabScenario,
    LabScenarioStatus,
    LabSchemaKind,
    LabSubmission,
    LabUsage,
    MonetaryCost,
    PricingSnapshot,
    build_lab_submission,
    build_lab_usage,
    export_lab_submission,
    export_lab_usage,
    lab_json,
    locate_lab_schema,
    target_status_to_lab,
    validate_public_instance,
    validate_run_id,
)
from qa_agents.models.usage import UsageRecord
from qa_agents.observability.local_trace import TraceEvent
from qa_agents.schemas.coverage import Category, TargetStatus
from tests.scenario_helpers import (
    LabWorkspace,
    base_scenario,
    execution_report,
    passing_analysis,
)

PUBLIC_SCHEMA_ROOT = Path(r"C:\qa-api-agent-lab\public\schemas")


def _canonical_schema(name: str, model: type[LabSubmission] | type[LabUsage]) -> dict[str, Any]:
    source = PUBLIC_SCHEMA_ROOT / name
    if source.is_file():
        value = json.loads(source.read_text(encoding="utf-8"))
        assert isinstance(value, dict)
        return value
    value = model.model_json_schema(by_alias=True)
    value["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    return value


def _install_schema(root: Path, name: str, model: type[LabSubmission] | type[LabUsage]) -> Path:
    target = root / "contract" / "schemas" / name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(
        json.dumps(_canonical_schema(name, model), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return target


def _write_specs(
    lab: LabWorkspace,
    *,
    plan: Any,
    target_ids: set[str],
    dynamic_target: str | None = None,
) -> None:
    by_file: dict[str, list[Any]] = {}
    for target in plan.targets:
        if target.target_id in target_ids:
            assert target.spec_path is not None
            by_file.setdefault(target.spec_path, []).append(target)
    for relative, targets in by_file.items():
        path = lab.cypress / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        lines = ['describe("users API", () => {']
        for target in targets:
            lines.append(f"  // @endpoint POST /users @cat {target.category.value} @alvo {target.target_id}")
            if target.target_id == dynamic_target:
                lines.extend(("  const dynamicTitle = 'not authoritative';", "  it(dynamicTitle, () => {});"))
            else:
                lines.append(f'  it("covers {target.category.value}", () => {{}});')
        lines.append("});")
        path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _usage_record(
    run_id: str,
    call_id: str,
    *,
    role: str = "planner",
    input_tokens: int | None = 100,
    cached_input_tokens: int | None = 10,
    output_tokens: int | None = 50,
    reasoning_tokens: int | None = 20,
    total_tokens: int | None = 150,
) -> UsageRecord:
    return UsageRecord(
        call_id=call_id,
        run_id=run_id,
        agent_role=role,
        phase=role,
        requested_model="requested/model",
        effective_model="effective/model-v1",
        provider="effective-provider",
        reasoning_effort="high",
        input_tokens=input_tokens,
        cached_input_tokens=cached_input_tokens,
        output_tokens=output_tokens,
        reasoning_tokens=reasoning_tokens,
        total_tokens=total_tokens,
        cost=Decimal("0.123"),
        retries=1,
    )


@pytest.mark.parametrize(
    "value",
    ["A-run", "ab", "-abc", "abc_123", "abc/123", "a" * 97, "abc.def"],
)
def test_run_id_rejects_values_outside_the_public_pattern(value: str) -> None:
    with pytest.raises(LabContractError, match="run ID must match"):
        validate_run_id(value)


def test_schema_locator_finds_contract_schemas_and_rejects_conflicts(tmp_path: Path) -> None:
    first = _install_schema(tmp_path, "lab-submission.schema.json", LabSubmission)
    usage = _install_schema(tmp_path, "usage.schema.json", LabUsage)

    located = locate_lab_schema(LabSchemaKind.SUBMISSION, workspace=tmp_path)

    assert located is not None
    assert located.path == first.resolve()

    conflicting = tmp_path / "schemas" / "lab-submission.schema.json"
    conflicting.parent.mkdir(parents=True)
    conflicting.write_text(
        json.dumps(
            {
                "$schema": "https://json-schema.org/draft/2020-12/schema",
                "type": "object",
            }
        ),
        encoding="utf-8",
    )
    with pytest.raises(LabContractError, match="conflicting public lab schemas"):
        locate_lab_schema(LabSchemaKind.SUBMISSION, workspace=tmp_path)
    explicit = locate_lab_schema(LabSchemaKind.SUBMISSION, explicit=first)
    assert explicit is not None and explicit.path == first.resolve()
    sibling = locate_lab_schema(LabSchemaKind.USAGE, explicit=first)
    assert sibling is not None and sibling.path == usage.resolve()


def test_explicit_public_schema_file_locates_the_canonical_sibling() -> None:
    submission_path = PUBLIC_SCHEMA_ROOT / "lab-submission.schema.json"
    usage_path = PUBLIC_SCHEMA_ROOT / "usage.schema.json"
    if not submission_path.is_file() or not usage_path.is_file():
        pytest.skip("canonical sibling schemas are unavailable")

    usage = locate_lab_schema(LabSchemaKind.USAGE, explicit=submission_path)
    submission = locate_lab_schema(LabSchemaKind.SUBMISSION, explicit=usage_path)

    assert usage is not None and usage.path == usage_path.resolve()
    assert submission is not None and submission.path == submission_path.resolve()


def test_public_scenario_conditionals_are_strict() -> None:
    common: dict[str, Any] = {
        "method": LabMethod.GET,
        "route": "/users",
        "category": LabCategory.CAT01,
        "description": "Read one user contract",
        "preconditions": [],
        "primary_oracle": "Status and body match",
    }
    with pytest.raises(ValidationError, match="implemented scenario requires test"):
        LabScenario(**common, status=LabScenarioStatus.IMPLEMENTED)
    with pytest.raises(ValidationError, match="requires notApplicableJustification"):
        LabScenario(**common, status=LabScenarioStatus.NOT_APPLICABLE)
    with pytest.raises(ValidationError, match="requires blockedReason"):
        LabScenario(**common, status=LabScenarioStatus.BLOCKED)
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        LabScenario(
            **common, status=LabScenarioStatus.BLOCKED, blocked_reason="Blocked by fixture", extra=True
        )


def test_public_schema_rejects_additional_properties(tmp_path: Path) -> None:
    schema_path = _install_schema(tmp_path, "lab-submission.schema.json", LabSubmission)
    schema = locate_lab_schema(LabSchemaKind.SUBMISSION, explicit=schema_path)
    assert schema is not None
    instance = {
        "schemaVersion": 1,
        "scenarios": [],
        "unexpected": True,
    }
    with pytest.raises(LabContractError, match="validation failed"):
        validate_public_instance(instance, schema)


def test_submission_is_written_to_authoritative_cypress_path(lab_workspace: LabWorkspace) -> None:
    discovery, planning = base_scenario(lab_workspace)
    implemented = {target.target_id for target in planning.coverage_plan.targets}
    _write_specs(lab_workspace, plan=planning.coverage_plan, target_ids=implemented)
    _install_schema(lab_workspace.root, "lab-submission.schema.json", LabSubmission)

    exported = export_lab_submission(
        run_id="canonical-submission-run",
        workspace=lab_workspace.root,
        cypress_path=lab_workspace.cypress,
        discovery=discovery,
        plan=planning.coverage_plan,
        implemented_target_ids=implemented,
        execution=execution_report(),
        analysis=passing_analysis(),
        require_complete=True,
    )

    assert exported.path == lab_workspace.cypress / "lab-submission.json"
    payload = json.loads(exported.path.read_text(encoding="utf-8"))
    assert payload["runId"] == "canonical-submission-run"
    assert len(payload["scenarios"]) == 12
    assert {item["category"] for item in payload["scenarios"]} == {
        category.value.replace("-", "") for category in Category
    }
    assert all(item["status"] == "implemented" for item in payload["scenarios"])
    assert payload["scenarios"][0]["test"]["title"].startswith("covers CAT-")
    binding = exported.traceability.bindings[0]
    assert binding.suite == ["users API"]
    assert binding.tags == ["@endpoint", "@cat", "@alvo"]
    assert binding.execution_result.value == "passed_scope"


def test_nonexistent_dynamic_title_cannot_be_claimed_as_implemented(
    lab_workspace: LabWorkspace,
) -> None:
    discovery, planning = base_scenario(lab_workspace)
    implemented = {target.target_id for target in planning.coverage_plan.targets}
    dynamic_target = sorted(implemented)[0]
    _write_specs(
        lab_workspace,
        plan=planning.coverage_plan,
        target_ids=implemented,
        dynamic_target=dynamic_target,
    )

    with pytest.raises(LabContractError, match="every applicable target to be traceable"):
        build_lab_submission(
            run_id="dynamic-title-run",
            cypress_path=lab_workspace.cypress,
            discovery=discovery,
            plan=planning.coverage_plan,
            implemented_target_ids=implemented,
            require_complete=True,
        )


def test_status_and_category_conversions_are_canonical() -> None:
    assert [target_status_to_lab(TargetStatus.PLANNED, implemented=True).value] == ["implemented"]
    assert target_status_to_lab(TargetStatus.COVERED, implemented=False).value == "blocked"
    assert target_status_to_lab(TargetStatus.PENDING, implemented=False).value == "blocked"
    assert target_status_to_lab(TargetStatus.BLOCKED, implemented=False).value == "blocked"
    assert target_status_to_lab(TargetStatus.NOT_APPLICABLE, implemented=False).value == "not_applicable"


def test_not_applicable_target_has_justification_and_no_test(lab_workspace: LabWorkspace) -> None:
    discovery, planning = base_scenario(
        lab_workspace,
        false_na=("users", Category.CAT05),
    )
    implemented = {
        target.target_id
        for target in planning.coverage_plan.targets
        if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}
    }
    _write_specs(lab_workspace, plan=planning.coverage_plan, target_ids=implemented)

    submission, _ = build_lab_submission(
        run_id="not-applicable-run",
        cypress_path=lab_workspace.cypress,
        discovery=discovery,
        plan=planning.coverage_plan,
        implemented_target_ids=implemented,
        require_complete=True,
    )
    scenario = next(item for item in submission.scenarios if item.category == LabCategory.CAT05)
    payload = lab_json(scenario)
    assert payload["status"] == "not_applicable"
    assert len(payload["notApplicableJustification"]) >= 10
    assert "test" not in payload


def test_usage_export_is_exact_honest_and_includes_observed_ttft(tmp_path: Path) -> None:
    run_id = "usage-observed-run"
    run_dir = tmp_path / run_id
    run_dir.mkdir()
    (run_dir / "usage.json").write_text("{}\n", encoding="utf-8")
    schema_path = tmp_path / "usage.schema.json"
    schema_path.write_text(
        json.dumps(_canonical_schema("usage.schema.json", LabUsage), indent=2) + "\n",
        encoding="utf-8",
    )
    records = [_usage_record(run_id, "call-1"), _usage_record(run_id, "call-2", role="auditor")]
    events = [
        TraceEvent(
            event_type="llm_start",
            run_id=run_id,
            agent_role="planner",
            metadata={"llm_run_id": "call-1", "prompt": "must be redacted"},
        ),
        TraceEvent(
            event_type="llm_start",
            run_id=run_id,
            agent_role="auditor",
            metadata={"llm_run_id": "call-2"},
        ),
        TraceEvent(event_type="tool_start", run_id=run_id, agent_role="planner"),
        TraceEvent(
            event_type="llm_first_token",
            run_id=run_id,
            agent_role="planner",
            requested_model="requested/model",
            duration_seconds=0.125,
        ),
    ]

    exported = export_lab_usage(
        run_id=run_id,
        run_dir=run_dir,
        records=records,
        trace_events=events,
        explicit_schema=schema_path,
        model_version="effective-model-release-2026-08",
        human_intervention_minutes=0,
    )

    payload = json.loads(exported.path.read_text(encoding="utf-8"))
    assert exported.path == run_dir / "lab-usage.json"
    assert payload["availability"] == "available"
    assert payload["provider"] == "effective-provider"
    assert payload["model"] == "effective/model-v1"
    assert payload["modelVersion"] == "effective-model-release-2026-08"
    assert payload["modelCalls"] == 2
    assert payload["toolCalls"] == 1
    assert payload["inputTokens"] == 200
    assert payload["cachedInputTokens"] == 20
    assert payload["outputTokens"] == 100
    assert payload["reasoningTokens"] == 40
    assert payload["totalTokens"] == 300
    assert payload["humanInterventionMinutes"] == 0
    assert payload["rawReference"] == "usage.json"
    assert "monetaryCost" not in payload
    ttft = next(item for item in payload["events"] if item["type"] == "ttft")
    assert ttft["durationMs"] == 125
    serialized = json.dumps(payload).casefold()
    assert "must be redacted" not in serialized
    assert "prompt" not in serialized


def test_complete_tokens_without_required_public_dimensions_remain_partial(tmp_path: Path) -> None:
    schema_path = PUBLIC_SCHEMA_ROOT / "usage.schema.json"
    if not schema_path.is_file():
        pytest.skip("canonical public usage schema is unavailable")
    run_id = "partial-required-dimensions"
    run_dir = tmp_path / run_id
    run_dir.mkdir()

    exported = export_lab_usage(
        run_id=run_id,
        run_dir=run_dir,
        records=[_usage_record(run_id, "call-1")],
        explicit_schema=schema_path,
    )

    payload = json.loads(exported.path.read_text(encoding="utf-8"))
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(payload)
    assert payload["availability"] == "partial"
    assert payload["inputTokens"] == 100
    assert payload["model"] == "effective/model-v1"
    assert "modelVersion" not in payload
    assert "humanInterventionMinutes" not in payload


def test_zero_observation_usage_export_validates_the_exact_public_schema(tmp_path: Path) -> None:
    schema_path = PUBLIC_SCHEMA_ROOT / "usage.schema.json"
    if not schema_path.is_file():
        pytest.skip("canonical public usage schema is unavailable")
    run_id = "zero-observation-run"
    run_dir = tmp_path / run_id
    run_dir.mkdir()
    (run_dir / "usage.json").write_text("{}\n", encoding="utf-8")

    exported = export_lab_usage(
        run_id=run_id,
        run_dir=run_dir,
        records=[],
        trace_events=[],
        explicit_schema=schema_path,
    )

    payload = json.loads(exported.path.read_text(encoding="utf-8"))
    schema = json.loads(schema_path.read_text(encoding="utf-8"))
    Draft202012Validator(schema, format_checker=FormatChecker()).validate(payload)
    assert payload == {
        "availability": "unavailable",
        "provider": "openrouter",
        "runId": run_id,
        "schemaVersion": 1,
        "unavailableReason": "No provider token metrics were observed for this run",
    }
    forbidden = {
        "model",
        "modelVersion",
        "reasoningEffort",
        "inputTokens",
        "outputTokens",
        "cachedInputTokens",
        "reasoningTokens",
        "totalTokens",
        "modelCalls",
        "toolCalls",
        "retries",
        "humanInterventionMinutes",
        "monetaryCost",
        "events",
        "rawReference",
    }
    assert forbidden.isdisjoint(payload)


def test_partial_and_unavailable_usage_do_not_invent_missing_totals() -> None:
    partial = build_lab_usage(
        run_id="partial-usage-run",
        records=[
            _usage_record(
                "partial-usage-run",
                "call-1",
                output_tokens=None,
                reasoning_tokens=None,
                total_tokens=None,
            )
        ],
    )
    partial_payload = lab_json(partial)
    assert partial.availability == LabAvailability.PARTIAL
    assert partial_payload["inputTokens"] == 100
    assert "outputTokens" not in partial_payload
    assert "totalTokens" not in partial_payload
    assert "monetaryCost" not in partial_payload

    unavailable = build_lab_usage(run_id="unavailable-usage-run", records=[])
    unavailable_payload = lab_json(unavailable)
    assert unavailable.availability == LabAvailability.UNAVAILABLE
    assert unavailable_payload["unavailableReason"]
    assert "inputTokens" not in unavailable_payload
    assert "modelCalls" not in unavailable_payload
    assert "toolCalls" not in unavailable_payload
    assert "events" not in unavailable_payload


def test_calls_without_provider_token_metrics_are_partial_not_invented() -> None:
    run_id = "partial-call-count-run"
    usage = build_lab_usage(
        run_id=run_id,
        records=[
            _usage_record(
                run_id,
                "call-1",
                input_tokens=None,
                cached_input_tokens=None,
                output_tokens=None,
                reasoning_tokens=None,
                total_tokens=None,
            )
        ],
        trace_events=[TraceEvent(event_type="tool_start", run_id=run_id, agent_role="planner")],
    )

    payload = lab_json(usage)
    assert payload["availability"] == "partial"
    assert payload["modelCalls"] == 1
    assert payload["toolCalls"] == 1
    assert "inputTokens" not in payload
    assert "outputTokens" not in payload
    assert "totalTokens" not in payload


def test_invalid_token_subcount_is_omitted_and_marks_usage_partial() -> None:
    usage = build_lab_usage(
        run_id="invalid-subcount-run",
        records=[
            _usage_record(
                "invalid-subcount-run",
                "call-1",
                input_tokens=10,
                cached_input_tokens=11,
            )
        ],
    )

    payload = lab_json(usage)
    assert usage.availability == LabAvailability.PARTIAL
    assert "cachedInputTokens" not in payload
    anomaly = next(item for item in payload["events"] if item["type"] == "usage_anomaly")
    assert anomaly["metadata"]["codes"] == ["cached_input_tokens_exceeds_input"]


def test_cost_requires_explicit_currency_source_and_timestamp() -> None:
    cost = MonetaryCost(
        amount=0.25,
        currency="USD",
        pricing_snapshot=PricingSnapshot(
            captured_at=datetime(2026, 8, 2, tzinfo=UTC),
            source="public provider pricing page",
            input_per_million=1.0,
            output_per_million=2.0,
        ),
    )
    usage = build_lab_usage(run_id="priced-usage-run", records=[], monetary_cost=cost)
    payload = lab_json(usage)
    assert payload["monetaryCost"]["currency"] == "USD"
    assert payload["monetaryCost"]["pricingSnapshot"]["source"] == "public provider pricing page"
    with pytest.raises(ValidationError, match="timezone"):
        PricingSnapshot(captured_at=datetime(2026, 8, 2), source="missing timezone")


def test_usage_rejects_run_id_divergence_and_wrong_run_directory(tmp_path: Path) -> None:
    with pytest.raises(LabContractError, match="record run ID differs"):
        build_lab_usage(
            run_id="canonical-run-id",
            records=[_usage_record("different-run-id", "call-1")],
        )

    wrong = tmp_path / "different-directory"
    wrong.mkdir()
    schema = tmp_path / "usage.schema.json"
    schema.write_text(
        json.dumps(_canonical_schema("usage.schema.json", LabUsage), indent=2),
        encoding="utf-8",
    )
    with pytest.raises(LabContractError, match="directory name differs"):
        export_lab_usage(
            run_id="canonical-run-id",
            run_dir=wrong,
            records=[],
            explicit_schema=schema,
        )
