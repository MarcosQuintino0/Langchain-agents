"""Graph-owned final/incomplete reports and optional public lab submission."""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Any

from qa_agents.artifacts import ArtifactStore, serialize_ref
from qa_agents.lab_contracts import (
    LabContractError,
    LabSchemaKind,
    export_lab_submission,
    export_lab_usage,
    lab_json,
    locate_lab_schema,
)
from qa_agents.observability.local_trace import TraceEvent
from qa_agents.schemas.audit import AuditReport
from qa_agents.schemas.coverage import CoveragePlan
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.execution import CypressExecutionReport, ExecutionAnalysis
from qa_agents.schemas.final import FinalReport


def create_final_report(
    *,
    state: dict[str, Any],
    store: ArtifactStore,
    discovery: DiscoveryReport | None,
    plan: CoveragePlan | None,
    audit: AuditReport | None,
    incomplete: bool = False,
) -> tuple[FinalReport, str]:
    decision = state.get("decision")
    if decision == "product_defect":
        status = "product_defect"
    elif decision == "budget_exhausted":
        status = "budget_exhausted"
    elif incomplete:
        status = "blocked" if state.get("blockers") else "incomplete"
    elif state.get("condition") == "plan":
        status = "planned"
    elif audit and audit.approved:
        status = "approved"
    else:
        status = "incomplete"
    inventory = [
        {
            "endpoint_id": endpoint.endpoint_id,
            "method": endpoint.method,
            "route": endpoint.route,
            "handler": endpoint.handler,
            "source": endpoint.handler_source.model_dump(mode="json"),
            "dynamic_route": endpoint.dynamic_route,
        }
        for endpoint in (discovery.endpoints if discovery else [])
    ]
    matrix: list[dict[str, object]] = [
        {
            "target_id": target.target_id,
            "endpoint_id": target.endpoint_id,
            "category": target.category.value,
            "subject": target.subject,
            "status": target.status.value,
            "source": target.source.model_dump(mode="json"),
            "oracle": target.oracle.model_dump(mode="json") if target.oracle else None,
            "spec_path": target.spec_path,
        }
        for target in (plan.targets if plan else [])
    ]
    approved_changes = {
        str(item.get("target_id")): item
        for item in state.get("approved_plan_change_requests", [])
        if item.get("target_id")
    }
    implemented_changes = set(state.get("implemented_plan_change_target_ids", []))
    matrix_by_target = {str(item["target_id"]): item for item in matrix}
    for target_id, change in approved_changes.items():
        if target_id not in implemented_changes:
            continue
        evidence = str(change.get("evidence", "human-approved evidence"))
        effect = str(change.get("normative_effect", "human-approved plan change"))
        existing = matrix_by_target.get(target_id)
        if existing is not None:
            existing["approved_plan_change"] = {
                "normative_effect": effect,
                "evidence": evidence,
            }
            continue
        category = change["category"]
        row: dict[str, object] = {
            "target_id": target_id,
            "endpoint_id": str(change["endpoint_id"]),
            "category": str(category),
            "subject": effect,
            "status": "coberta",
            "source": {"evidence": evidence},
            "oracle": {"normative_effect": effect, "human_approved": True},
            "spec_path": str(change["spec_path"]),
        }
        matrix.append(row)
        matrix_by_target[target_id] = row
    report = FinalReport(
        run_id=state["run_id"],
        profile=state["profile"],
        status=status,
        implemented_complete=audit.implemented_complete if audit else False,
        exercised_complete=audit.exercised_complete if audit else False,
        approved=bool(audit and audit.approved and status == "approved"),
        endpoints=inventory,
        coverage_matrix=matrix,
        blockers=state.get("blockers", []),
        artifact_paths={
            key: value
            for key, value in state.items()
            if key.endswith("_ref") and isinstance(value, str) and value
        },
        summary=(audit.summary if audit else "Planning completed without executing builders.")
        if not incomplete
        else "Run ended honestly with unresolved blockers or findings.",
    )
    name = "incomplete-report.json" if incomplete else "final-report.json"
    reference = store.write_json("graph", name, report.model_dump(mode="json"))
    return report, serialize_ref(reference)


def maybe_create_lab_submission(
    *,
    workspace: Path,
    cypress_path: Path,
    task_path: Path | None,
    explicit_schema: Path | None,
    store: ArtifactStore,
    run_id: str,
    discovery: DiscoveryReport | None,
    plan: CoveragePlan | None,
    implemented_target_ids: set[str],
    execution: CypressExecutionReport | None = None,
    analysis: ExecutionAnalysis | None = None,
    require_complete: bool = False,
) -> dict[str, Any]:
    """Export the exact public contract and retain an internal traceability artifact."""

    try:
        schema = locate_lab_schema(
            LabSchemaKind.SUBMISSION,
            workspace=workspace,
            task_path=task_path,
            explicit=explicit_schema,
        )
    except (LabContractError, OSError, ValueError) as error:
        return {
            "status": "schema_invalid",
            "schema_present": True,
            "error": f"{type(error).__name__}: {error}",
        }
    if schema is None:
        return {"status": "schema_unavailable"}
    if discovery is None or plan is None:
        return {
            "status": "required_artifacts_unavailable",
            "schema_present": True,
            "schema": str(schema.path),
            "error": "Discovery and coverage artifacts are required for the public submission",
        }
    try:
        exported = export_lab_submission(
            run_id=run_id,
            workspace=workspace,
            cypress_path=cypress_path,
            discovery=discovery,
            plan=plan,
            implemented_target_ids=implemented_target_ids,
            task_path=task_path,
            explicit_schema=schema.path,
            execution=execution,
            analysis=analysis,
            require_complete=require_complete,
        )
    except (LabContractError, OSError, ValueError) as error:
        return {
            "status": "validation_failed",
            "schema_present": True,
            "schema": str(schema.path),
            "error": f"{type(error).__name__}: {error}",
        }
    reference = store.write_json("graph", "lab-submission.json", lab_json(exported.submission))
    traceability_ref = store.write_json(
        "graph",
        "lab-traceability.json",
        exported.traceability.model_dump(mode="json", by_alias=True),
    )
    return {
        "status": "created",
        "schema_present": True,
        "schema": str(exported.schema.path),
        "path": str(exported.path),
        "sha256": exported.sha256,
        "ref": serialize_ref(reference),
        "traceability_ref": serialize_ref(traceability_ref),
    }


def maybe_create_lab_usage(
    *,
    workspace: Path,
    task_path: Path | None,
    explicit_schema: Path | None,
    store: ArtifactStore,
    run_id: str,
    trace_events: Sequence[TraceEvent],
) -> dict[str, Any]:
    """Export and retain canonical usage whenever its public schema is present."""

    try:
        schema = locate_lab_schema(
            LabSchemaKind.USAGE,
            workspace=workspace,
            task_path=task_path,
            explicit=explicit_schema,
        )
    except (LabContractError, OSError, ValueError) as error:
        return {
            "status": "schema_invalid",
            "schema_present": True,
            "error": f"{type(error).__name__}: {error}",
        }
    if schema is None:
        return {"status": "schema_unavailable"}
    records = [event.usage for event in trace_events if event.usage is not None]
    try:
        exported = export_lab_usage(
            run_id=run_id,
            run_dir=store.run_dir,
            records=records,
            trace_events=trace_events,
            workspace=workspace,
            task_path=task_path,
            explicit_schema=schema.path,
        )
    except (LabContractError, OSError, ValueError) as error:
        return {
            "status": "validation_failed",
            "schema_present": True,
            "schema": str(schema.path),
            "error": f"{type(error).__name__}: {error}",
        }
    reference = store.write_json("graph", "lab-usage.json", lab_json(exported.usage))
    return {
        "status": "created",
        "schema_present": True,
        "schema": str(exported.schema.path),
        "path": str(exported.path),
        "sha256": exported.sha256,
        "availability": exported.usage.availability.value,
        "ref": serialize_ref(reference),
    }
