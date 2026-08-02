from __future__ import annotations

from collections.abc import Callable
from datetime import UTC

import pytest
from pydantic import ValidationError

from qa_agents.schemas.audit import AuditFinding, AuditReport, FindingType
from qa_agents.schemas.base import ArtifactRef, FindingSeverity, SourceRef, StrictModel
from qa_agents.schemas.coverage import (
    Category,
    CoveragePlan,
    CoverageTarget,
    EndpointCoverage,
    HandlerProposal,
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
    Relationship,
    ResponseShape,
    SecuritySurface,
    SharedHandler,
    Uncertainty,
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
from qa_agents.schemas.final import FinalReport
from qa_agents.schemas.repair import ApprovedFinding, RepairAction, RepairReport
from qa_agents.schemas.work_units import (
    BuilderResult,
    FilePatch,
    PlanChangeApproval,
    PlanChangeRequest,
    WorkUnit,
    WorkUnits,
)

HASH = "a" * 64
SCHEMA_MODELS = (
    SourceRef,
    ArtifactRef,
    BackendDescriptor,
    InputField,
    ResponseShape,
    SecuritySurface,
    Relationship,
    BusinessRule,
    Effect,
    EndpointDiscovery,
    Uncertainty,
    SharedHandler,
    DiscoveryReport,
    Oracle,
    CoverageTarget,
    EndpointCoverage,
    HandlerProposal,
    CoveragePlan,
    WorkUnit,
    WorkUnits,
    FilePatch,
    PlanChangeApproval,
    PlanChangeRequest,
    BuilderResult,
    CommandResult,
    StaticValidationReport,
    ExecutionScope,
    CypressExecutionReport,
    FailureAnalysis,
    ExecutionAnalysis,
    AuditFinding,
    AuditReport,
    ApprovedFinding,
    RepairAction,
    RepairReport,
    FinalReport,
)


def _source(path: str = "src/routes/users.py") -> SourceRef:
    return SourceRef(path=path, line=10, symbol="create_user", sha256=HASH)


def _oracle() -> Oracle:
    return Oracle(
        expected_behavior="Returns the documented response",
        detectable_defect="Status or persisted state differs",
        response_proof="Assert status and response schema",
        state_proof="Read the resource through an independent endpoint",
        executor_identity="owner-user",
        observer_identity="owner-user",
        initial_state="No resource exists",
        test_data="Unique run-scoped payload",
        cleanup="Delete the created resource",
    )


def _target(
    category: Category,
    *,
    status: TargetStatus = TargetStatus.PLANNED,
    oracle: Oracle | object | None = ...,
    justification: str | None = None,
) -> CoverageTarget:
    resolved_oracle = _oracle() if oracle is ... else oracle
    return CoverageTarget(
        target_id=f"users-create:{category.value}",
        endpoint_id="users.create",
        resource="users",
        category=category,
        subject=f"Contract for {category.value}",
        status=status,
        source=_source(),
        oracle=resolved_oracle,
        justification=justification,
        spec_path="cypress/e2e/apis/users/users.cy.js",
    )


def _endpoint_coverage(**overrides: object) -> EndpointCoverage:
    payload: dict[str, object] = {
        "endpoint_id": "users.create",
        "targets": [_target(category) for category in Category],
    }
    payload.update(overrides)
    return EndpointCoverage.model_validate(payload)


def _endpoint_discovery(*, writes: bool = True, inputs: list[InputField] | None = None) -> EndpointDiscovery:
    if inputs is None:
        inputs = [
            InputField(
                name="name",
                location="body",
                type="string",
                required=True,
                sources=[_source()],
            )
        ]
    return EndpointDiscovery(
        endpoint_id="users.create",
        resource="users",
        method="POST",
        route="/users",
        handler="create_user",
        handler_source=_source(),
        route_source=_source("src/routes.py"),
        writes=writes,
        inputs=inputs,
        response=ResponseShape(status_codes=[201, 422], fields=["id", "name"], sources=[_source()]),
        security=SecuritySurface(authentication="bearer", identities=["owner-user"]),
        rules=[BusinessRule(rule="name is unique", sources=[_source()])],
        relationships=[Relationship(name="account", kind="parent", target="accounts", sources=[_source()])],
        effects=[Effect(kind="persistence", description="Creates one user", sources=[_source()])],
    )


@pytest.mark.parametrize("model", SCHEMA_MODELS, ids=lambda model: model.__name__)
def test_every_artifact_and_llm_contract_is_strict(model: type[StrictModel]) -> None:
    assert issubclass(model, StrictModel)
    assert model.model_config["extra"] == "forbid"
    assert model.model_config["validate_assignment"] is True
    assert model.model_config["str_strip_whitespace"] is True
    assert model.model_json_schema()["additionalProperties"] is False


def test_strict_models_forbid_extra_fields_and_validate_assignment() -> None:
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        SourceRef(path="src/app.py", invented="value")

    source = SourceRef(path="  src/app.py  ", line=1)
    assert source.path == "src/app.py"
    with pytest.raises(ValidationError):
        source.line = 0


@pytest.mark.parametrize(
    "path",
    [
        "../secret.txt",
        "nested/../../secret.txt",
        "/etc/passwd",
        "//server/share/secret.txt",
        r"C:\secret.txt",
        "C:/secret.txt",
    ],
)
def test_source_reference_rejects_traversal_and_absolute_paths(path: str) -> None:
    with pytest.raises(ValidationError, match=r"relative|traverse"):
        SourceRef(path=path)


def test_source_reference_normalizes_windows_separators() -> None:
    assert SourceRef(path=r"src\routes\users.py").path == "src/routes/users.py"


@pytest.mark.parametrize("sha256", ["", "a" * 63, "A" * 64, "g" * 64])
def test_source_and_artifact_hashes_require_lowercase_sha256(sha256: str) -> None:
    with pytest.raises(ValidationError):
        SourceRef(path="src/app.py", sha256=sha256)
    with pytest.raises(ValidationError):
        ArtifactRef(path="artifacts/value.json", sha256=sha256, creator="test")


def test_artifact_reference_defaults_are_versioned_and_utc() -> None:
    reference = ArtifactRef(path="artifacts/value.json", sha256=HASH, creator="planner")

    assert reference.version == 1
    assert reference.status == "valid"
    assert reference.created_at.tzinfo == UTC


def test_writing_endpoint_requires_a_documented_input_surface() -> None:
    with pytest.raises(ValidationError, match="writing endpoint requires an input surface"):
        _endpoint_discovery(inputs=[])

    read_endpoint = _endpoint_discovery(writes=False, inputs=[])
    assert read_endpoint.inputs == []


def test_discovery_report_requires_graphify_or_an_objective_blocker() -> None:
    payload = {
        "backend": BackendDescriptor(language="Python"),
        "backend_hash_before": HASH,
        "backend_hash_after": HASH,
        "graphify_used": False,
        "endpoints": [_endpoint_discovery()],
    }

    with pytest.raises(ValidationError, match="Graphify omission requires an objective blocker"):
        DiscoveryReport.model_validate(payload)

    report = DiscoveryReport.model_validate({**payload, "graphify_blocker": "binary unavailable"})
    assert report.graphify_used is False
    assert report.graphify_blocker == "binary unavailable"


def test_discovery_requires_traceable_sources_for_core_contract_evidence() -> None:
    with pytest.raises(ValidationError):
        InputField(name="id", location="path", sources=[])
    with pytest.raises(ValidationError):
        ResponseShape(status_codes=[200], sources=[])
    with pytest.raises(ValidationError):
        BusinessRule(rule="owner only", sources=[])
    with pytest.raises(ValidationError):
        Relationship(name="owner", kind="parent", target="users", sources=[])


@pytest.mark.parametrize("status", [TargetStatus.PLANNED, TargetStatus.COVERED])
def test_applicable_coverage_target_requires_a_complete_oracle(status: TargetStatus) -> None:
    with pytest.raises(ValidationError, match="applicable target requires an oracle"):
        _target(Category.CAT02, status=status, oracle=None)


@pytest.mark.parametrize(
    "status",
    [TargetStatus.NOT_APPLICABLE, TargetStatus.PENDING, TargetStatus.BLOCKED],
)
def test_non_planned_coverage_target_requires_specific_justification(status: TargetStatus) -> None:
    with pytest.raises(ValidationError, match="specific justification"):
        _target(Category.CAT02, status=status, oracle=None)

    target = _target(
        Category.CAT02,
        status=status,
        oracle=None,
        justification="Backend source proves this branch is unreachable",
    )
    assert target.justification


def test_endpoint_coverage_requires_every_cat_01_through_cat_12() -> None:
    targets = [_target(category) for category in Category]
    targets[-1] = _target(Category.CAT11)

    with pytest.raises(ValidationError, match="CAT-01 through CAT-12"):
        EndpointCoverage(endpoint_id="users.create", targets=targets)

    endpoint = _endpoint_coverage()
    assert {target.category for target in endpoint.targets} == set(Category)


def test_cat_01_is_never_not_applicable() -> None:
    targets = [_target(category) for category in Category]
    targets[0] = _target(
        Category.CAT01,
        status=TargetStatus.NOT_APPLICABLE,
        oracle=None,
        justification="Attempted exemption",
    )

    with pytest.raises(ValidationError, match="CAT-01 is always applicable"):
        EndpointCoverage(endpoint_id="users.create", targets=targets)


def test_cat_08_is_never_entirely_not_applicable() -> None:
    targets = [_target(category) for category in Category]
    targets[7] = _target(
        Category.CAT08,
        status=TargetStatus.NOT_APPLICABLE,
        oracle=None,
        justification="Attempted full access exemption",
    )

    with pytest.raises(ValidationError, match="CAT-08 cannot be entirely not applicable"):
        EndpointCoverage(endpoint_id="users.create", targets=targets)


def test_plan_change_approval_requires_unique_explicit_targets() -> None:
    with pytest.raises(ValidationError, match="must be unique"):
        PlanChangeApproval(
            action="approve_plan_change",
            target_ids=["users:CAT-01", "users:CAT-01"],
        )


def test_contract_depth_requires_shared_handler_and_champion_endpoint() -> None:
    with pytest.raises(ValidationError, match="shared_handler and covered_by"):
        _endpoint_coverage(depth="contrato")
    with pytest.raises(ValidationError, match="shared_handler and covered_by"):
        _endpoint_coverage(depth="contrato", shared_handler="crud_handler")

    endpoint = _endpoint_coverage(
        depth="contrato",
        shared_handler="crud_handler",
        covered_by="users.create",
    )
    assert endpoint.depth == "contrato"


def test_coverage_plan_exposes_a_flattened_read_only_view_of_targets() -> None:
    first = _endpoint_coverage()
    second_targets = [
        _target(category).model_copy(
            update={
                "endpoint_id": "accounts.create",
                "target_id": f"accounts.create:{category.value}",
            }
        )
        for category in Category
    ]
    second = EndpointCoverage(endpoint_id="accounts.create", targets=second_targets)
    plan = CoveragePlan(discovery_sha256=HASH, endpoints=[first, second])

    assert len(plan.targets) == 24
    assert plan.targets[0] is first.targets[0]
    assert plan.targets[-1] is second.targets[-1]


@pytest.mark.parametrize("spec_path", ["../../vault/.env", "C:/private/spec.cy.js", "vault/spec.cy.js"])
def test_coverage_target_rejects_unsafe_spec_paths(spec_path: str) -> None:
    payload = _target(Category.CAT01).model_dump(mode="json")
    payload["spec_path"] = spec_path

    with pytest.raises(ValidationError, match="safe relative path"):
        CoverageTarget.model_validate(payload)


def test_applicable_coverage_target_requires_a_concrete_spec_path() -> None:
    payload = _target(Category.CAT01).model_dump(mode="json")
    payload["spec_path"] = None

    with pytest.raises(ValidationError, match="requires a safe spec_path"):
        CoverageTarget.model_validate(payload)


@pytest.mark.parametrize(
    "path",
    [
        "../escape.cy.js",
        "nested/../../escape.cy.js",
        "/absolute/escape.cy.js",
        r"C:\escape.cy.js",
        "C:/escape.cy.js",
        ".env",
        "fixtures/.env/value",
        "vault/secrets.json",
        "",
    ],
)
def test_owned_and_patch_paths_reject_traversal_absolute_and_secret_locations(path: str) -> None:
    constructors: tuple[Callable[[], object], ...] = (
        lambda: WorkUnit(
            work_unit_id="users",
            resource="users",
            target_ids=["users:CAT-01"],
            owned_paths=[path],
        ),
        lambda: FilePatch(path=path, content="test"),
    )
    for constructor in constructors:
        with pytest.raises(ValidationError, match="safe relative path"):
            constructor()


def test_work_unit_normalizes_path_separators() -> None:
    unit = WorkUnit(
        work_unit_id="users",
        resource="users",
        target_ids=["users:CAT-01"],
        owned_paths=[r"cypress\e2e\users.cy.js"],
        assigned_source_paths=[r"src\routes\users.py"],
    )

    assert unit.owned_paths == ["cypress/e2e/users.cy.js"]
    assert unit.assigned_source_paths == ["src/routes/users.py"]


@pytest.mark.parametrize(
    ("foundation", "left", "right"),
    [
        ([], "cypress/e2e/users.cy.js", "cypress/e2e/users.cy.js"),
        ([], "cypress/e2e/users", "cypress/e2e/users/create.cy.js"),
        (["cypress/support"], "cypress/e2e/users.cy.js", "cypress/support/api/client.js"),
    ],
)
def test_work_units_reject_exact_and_parent_child_path_collisions(
    foundation: list[str], left: str, right: str
) -> None:
    units = [
        WorkUnit(
            work_unit_id="left",
            resource="users",
            target_ids=["users:CAT-01"],
            owned_paths=[left],
        ),
        WorkUnit(
            work_unit_id="right",
            resource="accounts",
            target_ids=["accounts:CAT-01"],
            owned_paths=[right],
        ),
    ]

    with pytest.raises(ValidationError, match="builder path collision"):
        WorkUnits(foundation_owned_paths=foundation, units=units)


def test_work_unit_collision_uses_path_boundaries_not_string_prefixes() -> None:
    units = WorkUnits(
        units=[
            WorkUnit(
                work_unit_id="one",
                resource="one",
                target_ids=["one:CAT-01"],
                owned_paths=["cypress/e2e/user"],
            ),
            WorkUnit(
                work_unit_id="two",
                resource="two",
                target_ids=["two:CAT-01"],
                owned_paths=["cypress/e2e/users.cy.js"],
            ),
        ]
    )

    assert len(units.units) == 2


def test_paths_within_one_builder_may_share_a_parent_directory() -> None:
    units = WorkUnits(
        units=[
            WorkUnit(
                work_unit_id="users",
                resource="users",
                target_ids=["users:CAT-01"],
                owned_paths=["cypress/e2e/users", "cypress/e2e/users/create.cy.js"],
            )
        ]
    )

    assert units.units[0].owned_paths[1].endswith("create.cy.js")


def test_duplicate_work_unit_ids_are_rejected_before_parallel_dispatch() -> None:
    duplicate_id_units = [
        WorkUnit(
            work_unit_id="duplicate",
            resource="users",
            target_ids=["users:CAT-01"],
            owned_paths=["cypress/e2e/users.cy.js"],
        ),
        WorkUnit(
            work_unit_id="duplicate",
            resource="accounts",
            target_ids=["accounts:CAT-01"],
            owned_paths=["cypress/e2e/accounts.cy.js"],
        ),
    ]

    with pytest.raises(ValidationError, match=r"work.unit.*unique|unique.*work.unit"):
        WorkUnits(units=duplicate_id_units)


def test_resource_builder_result_requires_assignment() -> None:
    with pytest.raises(ValidationError, match="requires work_unit_id"):
        BuilderResult(mode="resource")

    foundation = BuilderResult(mode="foundation")
    resource = BuilderResult(mode="resource", work_unit_id="users")
    assert foundation.work_unit_id is None
    assert resource.work_unit_id == "users"


def test_command_execution_and_failure_numeric_bounds_are_strict() -> None:
    with pytest.raises(ValidationError):
        CommandResult(command=["pytest"], exit_code=0, duration_seconds=-0.01)
    with pytest.raises(ValidationError):
        ExecutionScope(
            name="changed",
            command=CommandResult(command=["pytest"], exit_code=0, duration_seconds=0),
            failed=-1,
        )
    with pytest.raises(ValidationError):
        FailureAnalysis(
            endpoint_id="users.create",
            spec="users.cy.js",
            title="creates user",
            target_id="users:CAT-01",
            evidence="response mismatch",
            expectation="201",
            observed="500",
            classification=FailureClassification.PRODUCT_DEFECT,
            confidence=1.01,
            probable_cause="backend error",
            recommended_action="inspect backend",
            rerun_required=True,
        )


def test_execution_and_static_reports_accept_explicit_absence_without_fabricated_results() -> None:
    static = StaticValidationReport(passed=False)
    execution = CypressExecutionReport(
        backend_hash=HASH,
        backend_available=False,
        executed=False,
        blocker="Backend process unavailable",
    )

    assert static.formatter == []
    assert static.lint == []
    assert execution.scopes == []
    assert execution.blocker == "Backend process unavailable"


def test_audit_finding_line_and_enums_are_validated() -> None:
    with pytest.raises(ValidationError):
        AuditFinding(
            finding_id="finding-1",
            severity=FindingSeverity.HIGH,
            line=0,
            consequence="Weak authorization assertion",
            expected_fix="Assert another identity receives 403",
            finding_type=FindingType.WEAK_ORACLE,
        )

    with pytest.raises(ValidationError, match="Input should be"):
        AuditFinding(
            finding_id="finding-invalid-category",
            severity=FindingSeverity.HIGH,
            endpoint_id="users.create",
            category="CAT-99",
            file="cypress/e2e/apis/users/users.cy.js",
            line=3,
            backend_evidence=[SourceRef(path="src/routes.py", line=7)],
            consequence="Invalid category must not enter the audit",
            expected_fix="Use one of CAT-01 through CAT-12",
            finding_type=FindingType.MISSING_TARGET,
        )


def test_audit_cannot_approve_incomplete_or_materially_red_evidence() -> None:
    with pytest.raises(ValidationError, match="approved audit requires"):
        AuditReport(
            findings=[],
            inventory_revalidated=False,
            implemented_complete=True,
            exercised_complete=True,
            approved=True,
            summary="Invalid approval",
        )

    finding = AuditFinding(
        finding_id="finding-1",
        severity=FindingSeverity.HIGH,
        endpoint_id="users.create",
        category="CAT-01",
        file="cypress/e2e/apis/users/users.cy.js",
        line=3,
        backend_evidence=[SourceRef(path="src/routes.py", line=7)],
        consequence="The assertion can miss the documented behavior",
        expected_fix="Strengthen the response and state assertions",
        finding_type=FindingType.WEAK_ORACLE,
    )
    with pytest.raises(ValidationError, match="approved audit requires"):
        AuditReport(
            findings=[finding],
            inventory_revalidated=True,
            implemented_complete=True,
            exercised_complete=True,
            approved=True,
            summary="Invalid approval",
        )


def test_repair_report_allows_only_one_action_per_finding() -> None:
    action = RepairAction(
        finding_id="finding-1",
        description="Strengthen ownership assertion",
        patches=[FilePatch(path="cypress/e2e/users.cy.js", content="test")],
    )

    with pytest.raises(ValidationError, match="only one action"):
        RepairReport(round=1, actions=[action, action], summary="duplicate")

    with pytest.raises(ValidationError, match="both acted on and unresolved"):
        RepairReport(
            round=1,
            actions=[action],
            unresolved_finding_ids=["finding-1"],
            summary="contradictory",
        )


def test_final_report_restricts_profile_status_and_non_empty_summary() -> None:
    report = FinalReport(run_id="run-1", profile="C2", status="approved", summary="Complete")
    assert report.created_at.tzinfo == UTC

    with pytest.raises(ValidationError):
        FinalReport(run_id="run-1", profile="C1", status="approved", summary="Complete")
    with pytest.raises(ValidationError):
        FinalReport(run_id="run-1", profile="C2", status="unknown", summary="Complete")
    with pytest.raises(ValidationError):
        FinalReport(run_id="run-1", profile="C2", status="approved", summary="   ")
