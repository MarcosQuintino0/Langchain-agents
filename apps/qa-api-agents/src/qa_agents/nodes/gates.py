"""Deterministic graph gates; no LLM is allowed to bypass these checks."""

from __future__ import annotations

import json
import re
from collections import Counter
from pathlib import Path
from typing import Any

from qa_agents.schemas.audit import AuditReport, FindingType
from qa_agents.schemas.base import FindingSeverity
from qa_agents.schemas.coverage import Category, CoveragePlan, TargetStatus
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.execution import CypressExecutionReport, ExecutionAnalysis, StaticValidationReport
from qa_agents.schemas.work_units import BuilderResult, WorkUnits
from qa_agents.tools.filesystem import path_is_owned


def blocker(code: str, message: str, *, material: bool = True, **context: Any) -> dict[str, Any]:
    return {"code": code, "message": message, "material": material, **context}


def discovery_gate(report: DiscoveryReport, current_backend_hash: str) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    if (
        report.backend_hash_before != report.backend_hash_after
        or report.backend_hash_after != current_backend_hash
    ):
        problems.append(blocker("DISCOVERY-BACKEND-DRIFT", "Backend hash changed during discovery"))
    if not report.graphify_used and not report.graphify_blocker:
        problems.append(
            blocker("DISCOVERY-GRAPHIFY", "Graphify was not used and no objective blocker was recorded")
        )
    keys = [(endpoint.method, endpoint.route) for endpoint in report.endpoints]
    for key, count in Counter(keys).items():
        if count > 1:
            problems.append(
                blocker(
                    "DISCOVERY-DUPLICATE-ROUTE", f"Duplicate route without justification: {key}", route=key
                )
            )
    for endpoint in report.endpoints:
        if not endpoint.method or not endpoint.route or not endpoint.handler:
            problems.append(
                blocker("DISCOVERY-ENDPOINT-INCOMPLETE", endpoint.endpoint_id, endpoint=endpoint.endpoint_id)
            )
        if endpoint.writes and not endpoint.inputs:
            problems.append(
                blocker("DISCOVERY-INPUT-MISSING", endpoint.endpoint_id, endpoint=endpoint.endpoint_id)
            )
        if any(relationship.kind == "unknown" for relationship in endpoint.relationships):
            problems.append(
                blocker("DISCOVERY-RELATIONSHIP-UNKNOWN", endpoint.endpoint_id, endpoint=endpoint.endpoint_id)
            )
    if any(uncertainty.treated_as_absence for uncertainty in report.uncertainties):
        problems.append(
            blocker("DISCOVERY-UNCERTAINTY-AS-ABSENCE", "An uncertainty was converted into absence")
        )
    return problems


def manifest_gate(
    plan: CoveragePlan,
    work_units: WorkUnits,
    discovery: DiscoveryReport,
    manifest_paths: dict[str, Path],
    *,
    first_spec_times: dict[str, float] | None = None,
) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    endpoints = {endpoint.endpoint_id: endpoint for endpoint in discovery.endpoints}
    discovered_ids = [endpoint.endpoint_id for endpoint in discovery.endpoints]
    planned_ids = [endpoint.endpoint_id for endpoint in plan.endpoints]
    if len(planned_ids) != len(set(planned_ids)):
        problems.append(blocker("MANIFEST-DUPLICATE-ENDPOINT", "Coverage plan endpoint IDs must be unique"))
    if set(planned_ids) != set(discovered_ids) or len(planned_ids) != len(discovered_ids):
        problems.append(
            blocker(
                "MANIFEST-ENDPOINT-INVENTORY-MISMATCH",
                "Coverage plan must account for every discovered endpoint exactly once",
                missing=sorted(set(discovered_ids) - set(planned_ids)),
                extra=sorted(set(planned_ids) - set(discovered_ids)),
            )
        )
    expected_resources = {endpoint.resource for endpoint in discovery.endpoints}
    if set(manifest_paths) != expected_resources:
        problems.append(
            blocker(
                "MANIFEST-RESOURCE-INVENTORY-MISMATCH",
                "Manifest resources must exactly match discovery",
                missing=sorted(expected_resources - set(manifest_paths)),
                extra=sorted(set(manifest_paths) - expected_resources),
            )
        )
    target_ids: list[str] = []
    for endpoint_plan in plan.endpoints:
        discovered = endpoints.get(endpoint_plan.endpoint_id)
        if discovered is None:
            problems.append(
                blocker(
                    "MANIFEST-UNKNOWN-ENDPOINT", endpoint_plan.endpoint_id, endpoint=endpoint_plan.endpoint_id
                )
            )
            continue
        counts = Counter(target.category for target in endpoint_plan.targets)
        for category in Category:
            if counts[category] == 0:
                problems.append(
                    blocker(
                        "MANIFEST-MISSING-CATEGORY",
                        f"{endpoint_plan.endpoint_id} does not account for {category.value}",
                        endpoint=endpoint_plan.endpoint_id,
                        category=category.value,
                    )
                )
        for target in endpoint_plan.targets:
            target_ids.append(target.target_id)
            if target.endpoint_id != endpoint_plan.endpoint_id:
                problems.append(
                    blocker(
                        "MANIFEST-TARGET-ENDPOINT-MISMATCH",
                        f"{target.target_id} belongs to a different endpoint",
                        target=target.target_id,
                    )
                )
            if target.resource != discovered.resource:
                problems.append(
                    blocker(
                        "MANIFEST-TARGET-RESOURCE-MISMATCH",
                        f"{target.target_id} belongs to a different resource",
                        target=target.target_id,
                    )
                )
            if target.category == Category.CAT01 and target.status == TargetStatus.NOT_APPLICABLE:
                problems.append(blocker("MANIFEST-CAT01-NA", target.target_id, target=target.target_id))
            if not target.source.path:
                problems.append(blocker("MANIFEST-SOURCE-MISSING", target.target_id, target=target.target_id))
            if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED} and target.oracle is None:
                problems.append(blocker("MANIFEST-ORACLE-MISSING", target.target_id, target=target.target_id))
        cat08 = [target for target in endpoint_plan.targets if target.category == Category.CAT08]
        if cat08 and all(target.status == TargetStatus.NOT_APPLICABLE for target in cat08):
            problems.append(
                blocker(
                    "MANIFEST-CAT08-ALL-NA",
                    f"{endpoint_plan.endpoint_id} cannot mark all CAT-08 access targets as not applicable",
                    endpoint=endpoint_plan.endpoint_id,
                    category=Category.CAT08.value,
                )
            )
        field_targets = {
            (target.category, target.subject)
            for target in endpoint_plan.targets
            if target.category in {Category.CAT02, Category.CAT03, Category.CAT04}
        }
        for field in discovered.inputs:
            if field.server_controlled:
                continue
            normalized = _normalize_subject(field.name)
            for category in (Category.CAT02, Category.CAT03, Category.CAT04):
                if not any(
                    cat == category and _subject_mentions_field(subject, normalized)
                    for cat, subject in field_targets
                ):
                    problems.append(
                        blocker(
                            "MANIFEST-FIELD-UNRECONCILED",
                            f"{field.name} lacks {category.value} decision",
                            endpoint=endpoint_plan.endpoint_id,
                            field=field.name,
                            category=category.value,
                        )
                    )
    duplicates = [identifier for identifier, count in Counter(target_ids).items() if count != 1]
    if duplicates:
        problems.append(blocker("MANIFEST-DUPLICATE-TARGET", "Target IDs must be unique", targets=duplicates))

    assigned = [target_id for unit in work_units.units for target_id in unit.target_ids]
    applicable = {
        target.target_id
        for target in plan.targets
        if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}
    }
    if set(assigned) != applicable or len(assigned) != len(set(assigned)):
        problems.append(
            blocker(
                "MANIFEST-WORK-UNIT-MISMATCH",
                "Work units must own every applicable target exactly once",
                missing=sorted(applicable - set(assigned)),
                extra=sorted(set(assigned) - applicable),
            )
        )
    unit_by_target = {target_id: unit for unit in work_units.units for target_id in unit.target_ids}
    for target in plan.targets:
        if target.target_id not in applicable:
            continue
        unit = unit_by_target.get(target.target_id)
        if target.spec_path is None:
            problems.append(
                blocker(
                    "MANIFEST-SPEC-PATH-MISSING",
                    "Applicable target requires a concrete spec path",
                    target=target.target_id,
                )
            )
        elif unit is None or not path_is_owned(target.spec_path, unit.owned_paths):
            problems.append(
                blocker(
                    "MANIFEST-SPEC-PATH-UNOWNED",
                    "Target spec path must belong to its exact work unit",
                    target=target.target_id,
                    spec_path=target.spec_path,
                )
            )
        if unit is not None and unit.resource != target.resource:
            problems.append(
                blocker(
                    "MANIFEST-WORK-UNIT-RESOURCE-MISMATCH",
                    "Work-unit resource must match every assigned target resource",
                    target=target.target_id,
                    work_unit=unit.work_unit_id,
                    expected_resource=target.resource,
                    actual_resource=unit.resource,
                )
            )
    for endpoint in plan.endpoints:
        owners = {
            unit_by_target[target.target_id].work_unit_id
            for target in endpoint.targets
            if target.target_id in applicable and target.target_id in unit_by_target
        }
        if len(owners) != 1:
            problems.append(
                blocker(
                    "MANIFEST-ENDPOINT-WORK-UNIT-SPLIT",
                    "Every endpoint must resolve to exactly one work unit",
                    endpoint=endpoint.endpoint_id,
                    work_units=sorted(owners),
                )
            )
    problems.extend(ownership_collisions(work_units))
    for resource, path in manifest_paths.items():
        if not path.is_file():
            problems.append(
                blocker("MANIFEST-NOT-WRITTEN", f"Manifest missing for {resource}", resource=resource)
            )
            continue
        try:
            raw_manifest = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            problems.append(
                blocker("MANIFEST-INVALID-JSON", f"Manifest is invalid for {resource}", resource=resource)
            )
            continue
        declared_endpoints = {
            str(item.get("endpoint"))
            for item in raw_manifest.get("endpoints", [])
            if isinstance(item, dict) and isinstance(item.get("endpoint"), str)
        }
        expected_endpoints = {
            f"{endpoint.method} {endpoint.route}"
            for endpoint in discovery.endpoints
            if endpoint.resource == resource
        }
        if declared_endpoints != expected_endpoints:
            problems.append(
                blocker(
                    "MANIFEST-ENDPOINT-TEXT-MISMATCH",
                    f"Manifest endpoints differ from discovery for {resource}",
                    resource=resource,
                    missing=sorted(expected_endpoints - declared_endpoints),
                    extra=sorted(declared_endpoints - expected_endpoints),
                )
            )
        first_spec = (first_spec_times or {}).get(resource)
        if first_spec is not None and path.stat().st_mtime > first_spec:
            problems.append(
                blocker(
                    "MANIFEST-LATE", f"Manifest for {resource} was created after a spec", resource=resource
                )
            )
    return problems


def ownership_collisions(work_units: WorkUnits) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    owners: list[tuple[str, str]] = [("foundation", path) for path in work_units.foundation_owned_paths]
    for unit in work_units.units:
        owners.extend((unit.work_unit_id, path) for path in unit.owned_paths)
    for index, (left_owner, left) in enumerate(owners):
        for right_owner, right in owners[index + 1 :]:
            if left_owner == right_owner:
                continue
            if _overlap(left, right):
                problems.append(
                    blocker(
                        "BUILDER-PATH-COLLISION",
                        f"{left_owner}:{left} overlaps {right_owner}:{right}",
                        left_owner=left_owner,
                        right_owner=right_owner,
                    )
                )
    return problems


def merge_gate(
    results: list[BuilderResult],
    work_units: WorkUnits,
    plan: CoveragePlan,
) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    expected_units = {unit.work_unit_id for unit in work_units.units}
    returned_units = {result.work_unit_id for result in results if result.mode == "resource"}
    if returned_units != expected_units:
        problems.append(
            blocker(
                "BUILDER-RESULT-MISMATCH",
                "Every dispatched builder must return exactly once",
                missing=sorted(expected_units - returned_units),
                extra=sorted(returned_units - expected_units),
            )
        )
    for result in results:
        if not result.success:
            problems.append(
                blocker("BUILDER-FAILED", f"Builder {result.work_unit_id} failed", errors=result.errors)
            )
    implemented = [target_id for result in results for target_id in result.implemented_target_ids]
    expected_targets = {
        target.target_id
        for target in plan.targets
        if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}
    }
    if set(implemented) != expected_targets or len(implemented) != len(set(implemented)):
        problems.append(
            blocker(
                "BUILDER-TARGET-MISMATCH",
                "Implemented targets differ from the plan",
                missing=sorted(expected_targets - set(implemented)),
                extra=sorted(set(implemented) - expected_targets),
            )
        )
    return problems


def structural_gate(report: StaticValidationReport) -> list[dict[str, Any]]:
    problems: list[dict[str, Any]] = []
    if not report.passed:
        problems.append(blocker("STRUCTURAL-COMMAND-FAILED", "One or more deterministic checks failed"))
    if not report.backend_unchanged:
        problems.append(blocker("STRUCTURAL-BACKEND-WRITE", "Backend was modified"))
    if not report.ownership_valid:
        problems.append(blocker("STRUCTURAL-OWNERSHIP", "A builder wrote outside its allowlist"))
    if not report.manifest_unchanged:
        problems.append(blocker("STRUCTURAL-MANIFEST-DRIFT", "A manifest changed after specs were created"))
    if not report.coverage_complete:
        problems.append(
            blocker("STRUCTURAL-COVERAGE-GAP", "qa-cobertura reported missing or invalid coverage")
        )
    if report.secrets_found:
        problems.append(blocker("STRUCTURAL-SECRET", "Potential secrets found", matches=report.secrets_found))
    if report.forbidden_patterns:
        problems.append(
            blocker(
                "STRUCTURAL-FORBIDDEN-PATTERN",
                "Forbidden Cypress patterns found",
                matches=report.forbidden_patterns,
            )
        )
    return problems


def choose_decision(
    *,
    condition: str,
    static_report: StaticValidationReport,
    execution: CypressExecutionReport,
    analysis: ExecutionAnalysis,
    audit: AuditReport,
    repair_round: int,
    max_repair_rounds: int,
    plan_change_requests: list[dict[str, Any]],
    approved_plan_changes_pending: bool = False,
    budget_exhausted: bool = False,
) -> str:
    if condition == "plan":
        return "final"
    if budget_exhausted:
        return "budget_exhausted"
    if plan_change_requests or any(finding.requires_human for finding in audit.findings):
        return "human"
    if approved_plan_changes_pending:
        return "repair" if repair_round < max_repair_rounds else "incomplete"
    if any(
        finding.finding_type in {FindingType.MISSING_TARGET, FindingType.FALSE_NA}
        for finding in audit.findings
    ):
        return "human"
    execution_real = bool(
        execution.executed
        and execution.backend_available
        and execution.backend_unchanged
        and execution.workspace_unchanged
        and execution.ownership_valid
        and execution.manifest_unchanged
        and execution.scopes
    )
    execution_green = bool(
        execution_real
        and execution.coverage_complete is True
        and all(
            scope.command.exit_code == 0
            and not scope.command.timed_out
            and scope.passed is not None
            and scope.failed == 0
            for scope in execution.scopes
        )
    )
    execution_failed = bool(
        execution_real
        and any(
            scope.command.exit_code != 0
            or scope.command.timed_out
            or (scope.failed is not None and scope.failed > 0)
            for scope in execution.scopes
        )
    )
    if execution_failed and static_report.passed and confirmed_product_defect(execution, analysis, audit):
        return "product_defect"
    if audit.approved and static_report.passed and execution_green:
        return "final"
    repairable = any(finding.approved_for_repair for finding in audit.findings)
    if repairable and repair_round < max_repair_rounds:
        return "repair"
    return "incomplete"


def confirmed_product_defect(
    execution: CypressExecutionReport,
    analysis: ExecutionAnalysis,
    audit: AuditReport,
) -> bool:
    """Require independent, high-confidence evidence before assigning product ownership."""

    real_failed_execution = bool(
        execution.executed
        and execution.backend_available
        and execution.backend_unchanged
        and execution.workspace_unchanged
        and execution.ownership_valid
        and execution.manifest_unchanged
        and execution.scopes
        and any(
            scope.command.exit_code != 0
            or scope.command.timed_out
            or (scope.failed is not None and scope.failed > 0)
            for scope in execution.scopes
        )
    )
    product_failures = [
        failure
        for failure in analysis.failures
        if failure.classification.value == "product_defect"
        and failure.confidence >= 0.8
        and failure.may_tag_bug
    ]
    material = {FindingSeverity.CRITICAL, FindingSeverity.HIGH, FindingSeverity.MEDIUM}
    confirmed_endpoints = {
        finding.endpoint_id
        for finding in audit.findings
        if finding.finding_type == FindingType.EXECUTION and finding.severity in material
    }
    contrary_material = any(
        finding.severity in material and finding.finding_type != FindingType.EXECUTION
        for finding in audit.findings
    )
    return bool(
        real_failed_execution
        and product_failures
        and {failure.endpoint_id for failure in product_failures}.issubset(confirmed_endpoints)
        and not contrary_material
        and audit.inventory_revalidated
        and audit.implemented_complete
        and audit.exercised_complete
    )


def _normalize_subject(value: str) -> str:
    return "".join(character.lower() for character in value if character.isalnum() or character in "._-")


def _subject_mentions_field(subject: str, normalized_field: str) -> bool:
    """Match an explicit field token, never an incidental substring such as ``id`` in ``invalid``."""

    tokens = re.findall(r"[a-z0-9]+(?:[._-][a-z0-9]+)*", subject.casefold())
    return any(
        token == normalized_field or ("." not in normalized_field and token.endswith(f".{normalized_field}"))
        for token in tokens
    )


def _overlap(left: str, right: str) -> bool:
    return (
        left == right or left.startswith(f"{right.rstrip('/')}/") or right.startswith(f"{left.rstrip('/')}/")
    )
