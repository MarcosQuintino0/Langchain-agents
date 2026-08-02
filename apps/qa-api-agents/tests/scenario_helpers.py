from __future__ import annotations

import threading
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from qa_agents.artifacts import canonical_json, sha256_bytes, sha256_tree
from qa_agents.config import AppConfig
from qa_agents.nodes.execution import SuiteExecutor
from qa_agents.runtime import RunSession, create_session
from qa_agents.schemas.audit import AuditFinding, AuditReport, FindingType
from qa_agents.schemas.base import FindingSeverity, SourceRef
from qa_agents.schemas.coverage import (
    Category,
    CoverageManifest,
    CoverageManifestEndpoint,
    CoveragePlan,
    CoverageTarget,
    EndpointCoverage,
    Oracle,
    TargetStatus,
)
from qa_agents.schemas.discovery import (
    BackendDescriptor,
    BusinessRule,
    DiscoveryReport,
    Effect,
    EndpointDiscovery,
    InputField,
    ResponseShape,
    SecuritySurface,
)
from qa_agents.schemas.execution import (
    CommandResult,
    CypressExecutionReport,
    ExecutionAnalysis,
    ExecutionScope,
    FailureAnalysis,
    FailureClassification,
    StaticValidationReport,
)
from qa_agents.schemas.repair import RepairAction, RepairReport
from qa_agents.schemas.work_units import (
    BuilderResult,
    FilePatch,
    PlanningResult,
    WorkUnit,
    WorkUnits,
)


@dataclass(frozen=True, slots=True)
class LabWorkspace:
    root: Path
    backend: Path
    cypress: Path
    skills: Path


@dataclass
class SequencedSuiteExecutor(SuiteExecutor):
    """Return explicit offline evidence in graph-call order."""

    validation_reports: Sequence[StaticValidationReport]
    execution_reports: Sequence[CypressExecutionReport]
    validation_calls: list[dict[str, object]] = field(default_factory=list)
    execution_calls: list[dict[str, object]] = field(default_factory=list)
    _validation_cursor: int = 0
    _execution_cursor: int = 0
    _lock: threading.Lock = field(default_factory=threading.Lock)

    def validate(self, **kwargs: object) -> StaticValidationReport:
        with self._lock:
            self.validation_calls.append(dict(kwargs))
            report = self.validation_reports[min(self._validation_cursor, len(self.validation_reports) - 1)]
            self._validation_cursor += 1
        return report.model_copy(deep=True)

    def execute(self, **kwargs: object) -> CypressExecutionReport:
        with self._lock:
            self.execution_calls.append(dict(kwargs))
            report = self.execution_reports[min(self._execution_cursor, len(self.execution_reports) - 1)]
            self._execution_cursor += 1
        return report.model_copy(deep=True)


def source_ref(resource: str = "users") -> SourceRef:
    return SourceRef(path="src/routes.py", line=7, symbol=f"create_{resource}")


def endpoint_discovery(resource: str) -> EndpointDiscovery:
    source = source_ref(resource)
    return EndpointDiscovery(
        endpoint_id=f"{resource}.create",
        resource=resource,
        method="POST",
        route=f"/{resource}",
        handler=f"create_{resource}",
        handler_source=source,
        route_source=SourceRef(path="src/routes.py", line=3, symbol="ROUTES"),
        writes=True,
        inputs=[
            InputField(
                name="name",
                location="body",
                type="string",
                required=True,
                constraints=["non-empty"],
                sources=[source],
            )
        ],
        response=ResponseShape(
            status_codes=[201, 422],
            fields=["id", "name"],
            errors=["validation_error"],
            sources=[source],
        ),
        security=SecuritySurface(
            authentication="fixture bearer token",
            authorization=["resource owner"],
            ownership="owner_id",
            identities=["owner", "other-user"],
            sources=[source],
        ),
        rules=[BusinessRule(rule="name must be non-empty", sources=[source])],
        effects=[Effect(kind="persistence", description=f"creates {resource}", sources=[source])],
    )


def discovery_report(
    backend_hash: str,
    *,
    resources: Sequence[str] = ("users",),
    rejected: bool = False,
) -> DiscoveryReport:
    return DiscoveryReport(
        backend=BackendDescriptor(
            framework="fixture",
            language="Python",
            root=".",
            route_prefixes=["/"],
        ),
        backend_hash_before=backend_hash,
        backend_hash_after="0" * 64 if rejected else backend_hash,
        graphify_used=False,
        graphify_blocker="Deterministic qa-reindex unavailable for this workspace",
        graphify_blocker_detail="Allowed path does not exist: skills/qa-api/scripts/qa-reindex.mjs",
        endpoints=[endpoint_discovery(resource) for resource in sorted(resources)],
    )


def discovery_artifact_hash(report: DiscoveryReport) -> str:
    return sha256_bytes(canonical_json(report.model_dump(mode="json")))


def oracle(resource: str, category: Category) -> Oracle:
    return Oracle(
        expected_behavior=f"{resource} satisfies {category.value}",
        detectable_defect=f"{category.value} behavior diverges from backend evidence",
        response_proof="Assert status and response schema",
        state_proof="Read state through an independent API request",
        executor_identity="owner",
        observer_identity="owner",
        initial_state=f"No conflicting {resource} exists",
        test_data=f"Unique {resource} payload scoped to the run",
        cleanup=f"Delete the created {resource}",
    )


def planning_result(
    discovery: DiscoveryReport,
    *,
    resources: Sequence[str] = ("users",),
    false_na: tuple[str, Category] | None = None,
    manifest_rejected: bool = False,
) -> PlanningResult:
    endpoints: list[EndpointCoverage] = []
    units: list[WorkUnit] = []
    manifests: dict[str, CoverageManifest] = {}
    for resource in resources:
        targets: list[CoverageTarget] = []
        applicable_ids: list[str] = []
        for category in Category:
            is_false_na = false_na == (resource, category)
            target_id = f"{resource}.create:{category.value}"
            field_subject = (
                f"unreconciled field for {category.value}"
                if manifest_rejected and category in {Category.CAT02, Category.CAT03, Category.CAT04}
                else f"name contract for {category.value}"
            )
            target = CoverageTarget(
                target_id=target_id,
                endpoint_id=f"{resource}.create",
                resource=resource,
                category=category,
                subject=field_subject,
                status=TargetStatus.NOT_APPLICABLE if is_false_na else TargetStatus.PLANNED,
                source=source_ref(resource),
                oracle=None if is_false_na else oracle(resource, category),
                justification=(
                    "Planner claimed source evidence makes this category inapplicable"
                    if is_false_na
                    else None
                ),
                spec_path=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
            )
            targets.append(target)
            if not is_false_na:
                applicable_ids.append(target_id)
        endpoints.append(EndpointCoverage(endpoint_id=f"{resource}.create", targets=targets))
        units.append(
            WorkUnit(
                work_unit_id=f"build-{resource}",
                resource=resource,
                target_ids=applicable_ids,
                owned_paths=[f"cypress/e2e/apis/{resource}/{resource}.cy.js"],
                assigned_source_paths=["src/routes.py"],
            )
        )
        manifests[resource] = CoverageManifest(
            recurso=resource,
            endpoints=[
                CoverageManifestEndpoint(
                    endpoint=f"POST /{resource}",
                    cats=[target.category for target in targets if target.status == TargetStatus.PLANNED],
                    naoAplica={
                        target.category: (
                            f"src/routes.py:7 confirms the {target.category.value} exclusion for this fixture"
                        )
                        for target in targets
                        if target.status == TargetStatus.NOT_APPLICABLE
                    },
                    schemaEntrada=f"{resource}/input",
                )
            ],
        )
    plan = CoveragePlan(discovery_sha256=discovery_artifact_hash(discovery), endpoints=endpoints)
    return PlanningResult(
        coverage_plan=plan,
        work_units=WorkUnits(
            foundation_owned_paths=["cypress/support/api/generated.js"],
            units=units,
        ),
        manifests=manifests,
    )


def builder_outputs(plan: PlanningResult, *, failing_resource: str | None = None) -> list[BuilderResult]:
    outputs = [
        BuilderResult(
            mode="foundation",
            files=[
                FilePatch(
                    path="cypress/support/api/generated.js",
                    content="export const fixtureSupport = true;\n",
                )
            ],
        )
    ]
    for unit in sorted(plan.work_units.units, key=lambda item: item.work_unit_id):
        failed = unit.resource == failing_resource
        outputs.append(
            BuilderResult(
                mode="resource",
                work_unit_id=unit.work_unit_id,
                files=(
                    []
                    if failed
                    else [
                        FilePatch(
                            path=unit.owned_paths[0],
                            content=_scripted_spec(unit),
                        )
                    ]
                ),
                implemented_target_ids=[] if failed else unit.target_ids,
                success=not failed,
                errors=["scripted builder failure"] if failed else [],
            )
        )
    return outputs


def _scripted_spec(unit: WorkUnit) -> str:
    lines = [f'describe("{unit.resource}", () => {{']
    for target_id in unit.target_ids:
        category = target_id.rsplit(":", 1)[-1]
        field = "  @campo name" if category in {"CAT-02", "CAT-03", "CAT-04"} else ""
        lines.extend(
            (
                f"  // @endpoint POST /{unit.resource}  @cat {category}{field}  @alvo {target_id}",
                f'  it("covers {category}", () => {{',
                f'    expect("{unit.resource}").to.equal("{unit.resource}");',
                "  });",
            )
        )
    lines.append("});")
    return "\n".join(lines) + "\n"


def static_report(*, passed: bool = True) -> StaticValidationReport:
    return StaticValidationReport(
        passed=passed,
        backend_unchanged=True,
        ownership_valid=True,
        manifest_unchanged=True,
    )


def execution_report(*, passed: bool = True, backend_hash: str = "a" * 64) -> CypressExecutionReport:
    command = CommandResult(
        command=["offline-cypress", "run"],
        exit_code=0 if passed else 1,
        duration_seconds=0,
        stdout="1 passing" if passed else "1 failing",
    )
    return CypressExecutionReport(
        backend_hash=backend_hash,
        environment={"QA_AGENTS_OFFLINE": "true"},
        scopes=[
            ExecutionScope(
                name="broad",
                command=command,
                passed=1 if passed else 0,
                failed=0 if passed else 1,
            )
        ],
        executed=True,
        backend_available=True,
        coverage_complete=passed,
    )


def passing_analysis() -> ExecutionAnalysis:
    return ExecutionAnalysis(failures=[], summary="All scripted Cypress scopes passed")


def failing_analysis(
    *,
    classification: FailureClassification = FailureClassification.TEST_DEFECT,
    resource: str = "users",
) -> ExecutionAnalysis:
    return ExecutionAnalysis(
        failures=[
            FailureAnalysis(
                endpoint_id=f"{resource}.create",
                spec=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
                title="covers the planned contract",
                target_id=f"{resource}.create:CAT-01",
                evidence="Offline Cypress fixture returned one deterministic failure",
                expectation="The integrated API behavior matches the backend contract",
                observed="The assertion failed",
                classification=classification,
                confidence=0.99,
                probable_cause=(
                    "Test oracle requires repair"
                    if classification == FailureClassification.TEST_DEFECT
                    else "Backend behavior violates its contract"
                ),
                recommended_action=(
                    "Repair the assigned Cypress spec"
                    if classification == FailureClassification.TEST_DEFECT
                    else "Report the product defect without weakening the test"
                ),
                rerun_required=classification == FailureClassification.TEST_DEFECT,
                may_tag_bug=classification == FailureClassification.PRODUCT_DEFECT,
            )
        ],
        summary=f"One {classification.value} failure",
    )


def approved_audit() -> AuditReport:
    return AuditReport(
        findings=[],
        inventory_revalidated=True,
        implemented_complete=True,
        exercised_complete=True,
        approved=True,
        summary="Independent audit approved every planned target",
    )


def incomplete_audit(summary: str = "Independent audit could not approve the run") -> AuditReport:
    return AuditReport(
        findings=[],
        inventory_revalidated=True,
        implemented_complete=False,
        exercised_complete=False,
        approved=False,
        summary=summary,
    )


def repairable_audit(
    *,
    finding_id: str = "repair-1",
    resource: str = "users",
    requires_human: bool = False,
) -> AuditReport:
    return AuditReport(
        findings=[
            AuditFinding(
                finding_id=finding_id,
                severity=FindingSeverity.HIGH,
                endpoint_id=f"{resource}.create",
                category=Category.CAT01.value,
                file=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
                line=3,
                backend_evidence=[source_ref(resource)],
                consequence="The generated test can miss a documented defect",
                expected_fix="Strengthen the assigned assertion without changing the backend",
                finding_type=FindingType.WEAK_ORACLE,
                requires_human=requires_human,
                approved_for_repair=True,
            )
        ],
        inventory_revalidated=True,
        implemented_complete=False,
        exercised_complete=True,
        approved=False,
        summary="One builder-owned repair is required",
    )


def false_na_audit(*, resource: str = "users", category: Category = Category.CAT05) -> AuditReport:
    return AuditReport(
        findings=[
            AuditFinding(
                finding_id="false-na-1",
                severity=FindingSeverity.HIGH,
                endpoint_id=f"{resource}.create",
                category=category.value,
                file="src/routes.py",
                line=7,
                backend_evidence=[source_ref(resource)],
                consequence="An applicable behavior was omitted from the manifest",
                expected_fix="Return the target to planned status and implement its oracle",
                finding_type=FindingType.FALSE_NA,
                approved_for_repair=False,
            )
        ],
        inventory_revalidated=True,
        implemented_complete=False,
        exercised_complete=False,
        approved=False,
        summary="Audit rejected a false not-applicable decision",
    )


def missing_target_audit(*, resource: str = "users", category: Category = Category.CAT05) -> AuditReport:
    return AuditReport(
        findings=[
            AuditFinding(
                finding_id="missing-target-1",
                severity=FindingSeverity.HIGH,
                endpoint_id=f"{resource}.create",
                category=category.value,
                file=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
                line=3,
                backend_evidence=[source_ref(resource)],
                consequence="A backend-confirmed coverage target was omitted",
                expected_fix="Add the omitted target with its strong response and state oracle",
                finding_type=FindingType.MISSING_TARGET,
                approved_for_repair=False,
            )
        ],
        inventory_revalidated=True,
        implemented_complete=False,
        exercised_complete=True,
        approved=False,
        summary="Independent audit found one omitted target",
    )


def product_defect_audit(*, resource: str = "users", requires_human: bool = False) -> AuditReport:
    return AuditReport(
        findings=[
            AuditFinding(
                finding_id="product-1",
                severity=FindingSeverity.HIGH,
                endpoint_id=f"{resource}.create",
                category=Category.CAT01.value,
                file=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
                line=3,
                backend_evidence=[source_ref(resource)],
                consequence="The real API behavior violates its documented contract",
                expected_fix="Fix the backend; do not weaken the generated test",
                finding_type=FindingType.EXECUTION,
                requires_human=requires_human,
                approved_for_repair=False,
            )
        ],
        inventory_revalidated=True,
        implemented_complete=True,
        exercised_complete=True,
        approved=False,
        summary="Execution evidence confirms a product defect",
    )


def repair_report(round_number: int, *, finding_id: str, resource: str = "users") -> RepairReport:
    return RepairReport(
        round=round_number,
        actions=[
            RepairAction(
                finding_id=finding_id,
                description=f"Apply deterministic repair round {round_number}",
                patches=[
                    FilePatch(
                        path=f"cypress/e2e/apis/{resource}/{resource}.cy.js",
                        operation="replace",
                        content=(
                            f"// repaired round {round_number}\n"
                            f'describe("{resource}", () => {{\n'
                            '  it("keeps the strong oracle", () => expect(true).to.equal(true));\n'
                            "});\n"
                        ),
                    )
                ],
            )
        ],
        summary=f"Completed repair round {round_number}",
    )


def offline_scripts(
    discovery: DiscoveryReport,
    *,
    plan: PlanningResult | None = None,
    builders: Sequence[BuilderResult] = (),
    analyses: Sequence[ExecutionAnalysis] = (),
    audits: Sequence[AuditReport] = (),
    repairs: Sequence[RepairReport] = (),
) -> dict[str, list[Any]]:
    result: dict[str, list[Any]] = {"discovery": [discovery]}
    if plan is not None:
        result["planner"] = [plan]
    if builders:
        result["builder"] = list(builders)
    if analyses:
        result["execution_analyst"] = list(analyses)
    if audits:
        result["auditor"] = list(audits)
    if repairs:
        result["repairer"] = list(repairs)
    return result


def create_offline_session(
    config: AppConfig,
    lab: LabWorkspace,
    *,
    run_id: str,
    scripts: Mapping[str, Sequence[Any]],
    executor: SuiteExecutor,
    condition: str = "run",
    existing_run: bool = False,
) -> RunSession:
    session = create_session(
        config=config,
        workspace=lab.root,
        backend=lab.backend,
        cypress=lab.cypress,
        skills_path=lab.skills,
        run_id=run_id,
        condition=condition,
        scripted_outputs=scripts,
        suite_executor=executor,
        register=False,
        existing_run=existing_run,
    )
    return session


def base_scenario(
    lab: LabWorkspace,
    *,
    resources: Sequence[str] = ("users",),
    false_na: tuple[str, Category] | None = None,
    manifest_rejected: bool = False,
) -> tuple[DiscoveryReport, PlanningResult]:
    discovery = discovery_report(sha256_tree(lab.backend), resources=resources)
    plan = planning_result(
        discovery,
        resources=resources,
        false_na=false_na,
        manifest_rejected=manifest_rejected,
    )
    return discovery, plan
