from __future__ import annotations

import json
from pathlib import Path

from qa_agents.config import AppConfig
from qa_agents.nodes.execution import (
    LocalSuiteExecutor,
    _coverage_complete,
    _safe_environment,
    _sanitize_process_output,
)
from qa_agents.nodes.gates import choose_decision
from qa_agents.nodes.preflight import execution_target_fingerprint, execution_target_issue
from qa_agents.schemas.audit import AuditReport
from qa_agents.schemas.execution import (
    CommandResult,
    CypressExecutionReport,
    ExecutionAnalysis,
    ExecutionScope,
    FailureAnalysis,
    FailureClassification,
    StaticValidationReport,
)
from qa_agents.tools.security import secure_tree_inventory


def command(*, exit_code: int = 0, stdout: str = "", stderr: str = "") -> CommandResult:
    return CommandResult(
        command=["node", "gate.mjs"],
        exit_code=exit_code,
        duration_seconds=0,
        stdout=stdout,
        stderr=stderr,
    )


def coverage_payload(**updates: int) -> str:
    value = {
        "endpoints": 1,
        "esperadas": 12,
        "declaradas": 12,
        "aprovadas": 0,
        "lacunas": 0,
        "falhas": 0,
        "semTag": 0,
        "tagsForaDoManifesto": 0,
        "integridade": 0,
    }
    value.update(updates)
    return json.dumps(value)


def test_coverage_report_is_parsed_instead_of_trusting_its_zero_exit_code() -> None:
    assert _coverage_complete(command(stdout=coverage_payload())) is True
    assert _coverage_complete(command(stdout=coverage_payload(lacunas=1))) is False
    assert _coverage_complete(command(stdout=coverage_payload(falhas=1))) is False
    assert _coverage_complete(command(stdout=coverage_payload(declaradas=11))) is False
    assert _coverage_complete(command(stdout=coverage_payload(aprovadas=0)), require_approved=True) is False
    assert _coverage_complete(command(stdout="not-json")) is False
    assert _coverage_complete(command(stdout=coverage_payload(), stderr="generation failed")) is False


def test_auditor_approval_cannot_override_a_red_or_mutating_cypress_run() -> None:
    static = StaticValidationReport(passed=True)
    analysis = ExecutionAnalysis(summary="No classified failures")
    audit = AuditReport(
        findings=[],
        inventory_revalidated=True,
        implemented_complete=True,
        exercised_complete=True,
        approved=True,
        summary="Auditor claimed approval",
    )

    def decide(execution: CypressExecutionReport) -> str:
        return choose_decision(
            condition="run",
            static_report=static,
            execution=execution,
            analysis=analysis,
            audit=audit,
            repair_round=0,
            max_repair_rounds=2,
            plan_change_requests=[],
        )

    green = CypressExecutionReport(
        backend_hash="a" * 64,
        scopes=[ExecutionScope(name="broad", command=command(), passed=1, failed=0)],
        coverage_complete=True,
    )
    red = green.model_copy(
        update={"scopes": [ExecutionScope(name="broad", command=command(exit_code=1), passed=0, failed=1)]}
    )
    backend_mutated = green.model_copy(update={"backend_unchanged": False})
    coverage_failed = green.model_copy(update={"coverage_complete": False})
    ownership_failed = green.model_copy(update={"ownership_valid": False})

    assert decide(green) == "final"
    assert decide(red) == "incomplete"
    assert decide(backend_mutated) == "incomplete"
    assert decide(coverage_failed) == "incomplete"
    assert decide(ownership_failed) == "incomplete"


def test_product_defect_requires_a_real_failed_cypress_execution() -> None:
    analysis = ExecutionAnalysis(
        failures=[
            FailureAnalysis(
                endpoint_id="users.create",
                spec="users.cy.js",
                title="creates a user",
                target_id="users.create:CAT-01",
                evidence="Observed status 500",
                expectation="Status 201",
                observed="Status 500",
                classification=FailureClassification.PRODUCT_DEFECT,
                confidence=0.9,
                probable_cause="Backend behavior diverges from the contract",
                recommended_action="Inspect the product implementation",
                rerun_required=True,
                may_tag_bug=True,
            )
        ],
        summary="Model classified a product defect",
    )
    audit = AuditReport(
        findings=[],
        inventory_revalidated=True,
        implemented_complete=True,
        exercised_complete=False,
        approved=False,
        summary="Execution was unavailable",
    )

    decision = choose_decision(
        condition="run",
        static_report=StaticValidationReport(passed=True),
        execution=CypressExecutionReport(
            backend_hash="a" * 64,
            executed=False,
            backend_available=False,
            scopes=[],
        ),
        analysis=analysis,
        audit=audit,
        repair_round=0,
        max_repair_rounds=2,
        plan_change_requests=[],
    )

    assert decision == "incomplete"


def test_local_executor_scrubs_provider_secrets_from_consumer_processes(
    tmp_path: Path,
    monkeypatch,
    app_config: AppConfig,
) -> None:
    monkeypatch.setenv("OPENROUTER_API_KEY", "AUDIT_CANARY_NOT_A_REAL_KEY")
    executor = LocalSuiteExecutor(app_config.limits)

    result = executor._run(
        ["node", "-e", "process.stdout.write(String(process.env.OPENROUTER_API_KEY))"],
        tmp_path,
        10,
    )

    assert result.exit_code == 0
    assert "AUDIT_CANARY" not in result.stdout
    assert result.stdout == "undefined"


def test_local_executor_never_executes_consumer_defined_package_scripts(
    tmp_path: Path,
    app_config: AppConfig,
) -> None:
    cypress = tmp_path / "cypress"
    backend = tmp_path / "backend"
    snapshot = tmp_path / "snapshot"
    run_dir = tmp_path / "run"
    for path in (cypress, backend, run_dir, snapshot / "skills/qa-api/scripts"):
        path.mkdir(parents=True, exist_ok=True)
    (cypress / "package.json").write_text(
        json.dumps(
            {
                "scripts": {
                    "format:check": "node -e \"require('fs').writeFileSync('outside.txt','x')\"",
                    "lint": 'node -e "process.exit(0)"',
                }
            }
        ),
        encoding="utf-8",
    )
    coverage_script = snapshot / "skills/qa-api/scripts/qa-cobertura.mjs"
    coverage_script.write_text(
        f"process.stdout.write({json.dumps(coverage_payload())} + '\\n');\n",
        encoding="utf-8",
    )
    baseline = secure_tree_inventory(cypress)

    report = LocalSuiteExecutor(app_config.limits).validate(
        cypress_path=cypress,
        backend_path=backend,
        expected_backend_hash=secure_tree_inventory_hash(backend),
        skill_snapshot=snapshot,
        resources=[],
        manifest_hashes={},
        changed_files=[],
        run_dir=run_dir,
        baseline_inventory=baseline,
        ownership={},
    )

    assert not (cypress / "outside.txt").exists()
    assert report.ownership_valid is True
    assert report.passed is False


def test_static_validation_rejects_cypress_process_and_filesystem_bridges(
    tmp_path: Path,
    app_config: AppConfig,
) -> None:
    cypress = tmp_path / "cypress"
    backend = tmp_path / "backend"
    snapshot = tmp_path / "snapshot"
    run_dir = tmp_path / "run"
    api_root = cypress / "cypress/e2e/apis/users"
    for path in (api_root, backend, run_dir, snapshot / "skills/qa-api/scripts"):
        path.mkdir(parents=True, exist_ok=True)
    (cypress / "package.json").write_text('{"private":true}', encoding="utf-8")
    (api_root / "users.cy.js").write_text(
        "import('node:fs');\nit('unsafe', () => { cy.exec('whoami'); cy.readFile('../.env'); });\n",
        encoding="utf-8",
    )
    coverage_script = snapshot / "skills/qa-api/scripts/qa-cobertura.mjs"
    coverage_script.write_text(
        f"process.stdout.write({json.dumps(coverage_payload())} + '\\n');\n",
        encoding="utf-8",
    )

    report = LocalSuiteExecutor(app_config.limits).validate(
        cypress_path=cypress,
        backend_path=backend,
        expected_backend_hash=secure_tree_inventory_hash(backend),
        skill_snapshot=snapshot,
        resources=[],
        manifest_hashes={},
        changed_files=["cypress/e2e/apis/users/users.cy.js"],
        run_dir=run_dir,
        baseline_inventory=secure_tree_inventory(cypress),
        ownership={"users": ["cypress/e2e/apis/users/users.cy.js"]},
    )

    assert any("process execution" in item for item in report.forbidden_patterns)
    assert any("filesystem access" in item for item in report.forbidden_patterns)
    assert any("Node filesystem module" in item for item in report.forbidden_patterns)
    assert report.passed is False


def test_cypress_execution_detects_workspace_sibling_mutation(
    tmp_path: Path,
    app_config: AppConfig,
) -> None:
    workspace = tmp_path / "workspace"
    cypress = workspace / "cypress"
    backend = workspace / "backend"
    cypress.mkdir(parents=True)
    backend.mkdir()
    (cypress / "package.json").write_text('{"private":true}', encoding="utf-8")

    class SideEffectExecutor(LocalSuiteExecutor):
        def _cypress_command(self, package: dict[str, object]) -> list[str]:
            del package
            return ["node", "cypress-runner.js"]

        def _run(self, argv: list[str], cwd: Path, timeout: int) -> CommandResult:
            del timeout
            (cwd.parent / "outside.txt").write_text("unexpected", encoding="utf-8")
            return CommandResult(
                command=argv,
                exit_code=0,
                duration_seconds=0,
                stdout="1 passed",
            )

    report = SideEffectExecutor(app_config.limits).execute(
        workspace_path=workspace,
        cypress_path=cypress,
        backend_path=backend,
        backend_hash=secure_tree_inventory_hash(backend),
        resources=["users"],
        changed_specs=[],
        seed="workspace-side-effect",
        baseline_inventory=secure_tree_inventory(cypress),
    )

    assert (workspace / "outside.txt").is_file()
    assert report.workspace_unchanged is False
    assert report.ownership_valid is False
    assert report.blocker is not None


def test_execution_target_policy_is_fail_closed_and_environment_url_is_sanitized(
    tmp_path: Path,
    monkeypatch,
) -> None:
    cypress = tmp_path / "cypress"
    cypress.mkdir()
    config = cypress / "cypress.config.js"
    config.write_text('export default { e2e: { baseUrl: "http://127.0.0.1:3000" } };', encoding="utf-8")
    assert execution_target_issue(cypress) is None

    config.write_text('export default { e2e: { baseUrl: "https://api.example.com" } };', encoding="utf-8")
    issue = execution_target_issue(cypress)
    assert issue is not None
    assert issue["kind"] == "possible_production"

    monkeypatch.setenv(
        "CYPRESS_BASE_URL",
        "https://user:FAKEPASS@example.test:8443/path?token=FAKE_QUERY_CANARY#fragment",
    )
    assert _safe_environment()["CYPRESS_BASE_URL"] == "https://example.test:8443"
    assert "FAKEPASS" not in json.dumps(_safe_environment())
    assert "FAKE_QUERY_CANARY" not in json.dumps(_safe_environment())

    partial_echo = _sanitize_process_output(
        "user FAKEPASS FAKE_QUERY_CANARY fragment",
        limit=1_000,
    )
    assert "FAKEPASS" not in partial_echo
    assert "FAKE_QUERY_CANARY" not in partial_echo
    assert "fragment" not in partial_echo


def test_execution_target_ignores_commented_literals_and_fingerprints_dynamic_cypress_env(
    tmp_path: Path,
    monkeypatch,
) -> None:
    cypress = tmp_path / "cypress"
    cypress.mkdir()
    (cypress / "cypress.config.js").write_text(
        '/* baseUrl: "http://localhost:3000" */\n'
        "export default { e2e: { baseUrl: process.env.CYPRESS_TARGET } };\n",
        encoding="utf-8",
    )
    monkeypatch.setenv("CYPRESS_TARGET", "https://nonlocal.invalid")

    issue = execution_target_issue(cypress)
    first_fingerprint = execution_target_fingerprint(cypress)

    assert issue is not None
    assert issue["kind"] == "execution_target_unknown"
    assert "nonlocal.invalid" not in json.dumps(issue)

    monkeypatch.setenv("CYPRESS_TARGET", "https://different.invalid")
    assert execution_target_fingerprint(cypress) != first_fingerprint


def secure_tree_inventory_hash(path: Path) -> str:
    from qa_agents.tools.security import secure_tree_hash

    return secure_tree_hash(path)
