from __future__ import annotations

import json
import os
import sys
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Any

import pytest

from qa_agents.artifacts import sha256_file
from qa_agents.config import AppConfig
from qa_agents.exceptions import SecurityViolation
from qa_agents.runtime import create_session
from qa_agents.schemas.execution import CommandResult
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.work_units import FilePatch
from qa_agents.tools.commands import CommandRunner, QaCommandService
from qa_agents.tools.filesystem import PathBoundary, normalize_relative_path
from qa_agents.tools.graphify import GraphAffectedInput, GraphifyService, GraphQueryInput
from qa_agents.tools.security import (
    assert_no_secrets,
    sanitize_mapping,
    sanitize_text,
    scan_text_for_secrets,
    scan_tree_for_secrets,
    secure_tree_hash,
)
from qa_agents.tools.source_reading import SearchSourceInput, SourceAccess, SourceReadInput
from qa_agents.tools.workspace_writing import (
    ApprovedPatchInput,
    ManifestWriteInput,
    OwnedPatchInput,
    WorkspaceWriter,
)


class RecordingRunner:
    def __init__(self, *, stdout: str = "") -> None:
        self.stdout = stdout
        self.calls: list[dict[str, Any]] = []

    def run(
        self,
        argv: Sequence[str],
        *,
        cwd: Path,
        timeout_seconds: int | None = None,
        environment: Mapping[str, str] | None = None,
        readonly: bool,
    ) -> CommandResult:
        self.calls.append(
            {
                "argv": tuple(argv),
                "cwd": cwd.resolve(),
                "timeout_seconds": timeout_seconds,
                "environment": dict(environment or {}),
                "readonly": readonly,
            }
        )
        return CommandResult(
            command=list(argv),
            exit_code=0,
            duration_seconds=0,
            stdout=self.stdout,
        )


def test_session_rejects_private_workspace_before_creating_run_state(
    tmp_path: Path, app_config: AppConfig
) -> None:
    workspace = tmp_path / "private-vault" / "workspace"
    backend = workspace / "backend"
    cypress = workspace / "cypress"
    backend.mkdir(parents=True)
    cypress.mkdir()

    with pytest.raises(SecurityViolation, match="private vault path"):
        create_session(
            config=app_config,
            workspace=workspace,
            backend=backend,
            cypress=cypress,
            scripted_outputs={"discovery": [{"not": "used"}]},
            register=False,
        )

    assert not (workspace / ".agents").exists()


def _make_symlink(link: Path, target: Path) -> None:
    try:
        link.symlink_to(target, target_is_directory=target.is_dir())
    except OSError as error:
        pytest.skip(f"symlinks are not available for this test user: {error}")


def _source_access(
    tmp_path: Path,
    *,
    runner: RecordingRunner | CommandRunner,
    max_read_bytes: int = 256,
    max_search_results: int = 2,
) -> tuple[SourceAccess, Path, Path, Path]:
    workspace = tmp_path / "workspace"
    backend = tmp_path / "backend"
    cypress = workspace / "cypress"
    for root in (workspace, backend, cypress):
        root.mkdir(parents=True, exist_ok=True)
    access = SourceAccess(
        workspace=PathBoundary(workspace),
        backend=PathBoundary(backend),
        cypress=PathBoundary(cypress),
        task_path=None,
        runner=runner,
        max_read_bytes=max_read_bytes,
        max_search_results=max_search_results,
    )
    return access, workspace, backend, cypress


@pytest.mark.parametrize(
    "path",
    [
        "../outside.txt",
        "nested/../../outside.txt",
        "/absolute.txt",
        "C:/absolute.txt",
        "safe/.env",
        "safe/.env.local",
        "vault/contracts.json",
        "fixtures/gold/answer.json",
        "fixtures/mutants/changed.ts",
    ],
)
def test_relative_path_guard_rejects_traversal_private_config_and_lab_material(path: str) -> None:
    with pytest.raises(SecurityViolation):
        normalize_relative_path(path)


@pytest.mark.parametrize("path", [".agents/state/other-run/data.json", ".git/config", "node_modules/x.js"])
def test_workspace_contract_reader_rejects_metadata_and_other_run_state(tmp_path: Path, path: str) -> None:
    access, workspace, _, _ = _source_access(tmp_path, runner=RecordingRunner())
    target = workspace / path
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text("private metadata\n", encoding="utf-8")

    with pytest.raises(SecurityViolation, match="not public contract inputs"):
        access.read_workspace(SourceReadInput(path=path))


def test_env_example_is_the_only_environment_file_allowed() -> None:
    assert normalize_relative_path("config/.env.example") == "config/.env.example"


def test_path_boundary_rejects_symlink_escape_for_reads_and_writes(tmp_path: Path) -> None:
    root = tmp_path / "allowed"
    outside = tmp_path / "outside"
    root.mkdir()
    outside.mkdir()
    (outside / "secret.txt").write_text("not public", encoding="utf-8")
    _make_symlink(root / "linked", outside)
    boundary = PathBoundary(root)

    with pytest.raises(SecurityViolation, match="escapes"):
        boundary.existing("linked/secret.txt")
    with pytest.raises(SecurityViolation, match="escapes"):
        boundary.writable("linked/new.txt", owned_paths=("linked",))


def test_secure_tree_hash_refuses_links_in_public_tree(tmp_path: Path) -> None:
    root = tmp_path / "tree"
    outside = tmp_path / "outside.txt"
    root.mkdir()
    outside.write_text("outside", encoding="utf-8")
    _make_symlink(root / "linked.txt", outside)

    with pytest.raises(SecurityViolation, match="symbolic links"):
        secure_tree_hash(root)


def test_secret_scanning_rejects_values_and_sanitizes_nested_outputs(tmp_path: Path) -> None:
    token = "sk-or-v1-" + "A" * 24
    content = f"Authorization: Bearer abcdefghijklmnop\napi_key={token}\n"

    findings = scan_text_for_secrets(content)
    assert {"assigned_secret", "bearer_token", "openrouter_key"}.issubset(
        {finding.kind for finding in findings}
    )
    with pytest.raises(SecurityViolation, match="Possible secret rejected"):
        assert_no_secrets(content, label="test payload")

    sanitized = sanitize_text(content)
    assert token not in sanitized
    assert "abcdefghijklmnop" not in sanitized
    assert sanitized.count("[REDACTED]") >= 2
    nested = sanitize_mapping(
        {
            "Authorization": "Bearer abcdefghijklmnop",
            "result": {"message": token},
            "items": [{"password": "never-log-this"}],
        }
    )
    assert nested["Authorization"] == "[REDACTED]"
    assert token not in json.dumps(nested)
    assert "never-log-this" not in json.dumps(nested)
    usage = sanitize_mapping({"input_tokens": 12, "output_tokens": 8, "total_tokens": 20})
    assert usage == {"input_tokens": 12, "output_tokens": 8, "total_tokens": 20}

    private_key = "-----BEGIN PRIVATE KEY-----\nvery-secret-key-body\n-----END PRIVATE KEY-----"
    assert "very-secret-key-body" not in sanitize_text(private_key)

    tree = tmp_path / "scan"
    tree.mkdir()
    (tree / "source.txt").write_text(content, encoding="utf-8")
    metadata = scan_tree_for_secrets(tree, max_file_bytes=1024)
    assert metadata
    assert token not in json.dumps(metadata)


def test_bounded_source_reader_limits_lines_bytes_and_redacts(tmp_path: Path) -> None:
    runner = RecordingRunner()
    access, _, backend, _ = _source_access(tmp_path, runner=runner, max_read_bytes=256)
    token = "sk-or-v1-" + "B" * 24
    (backend / "api.ts").write_text(f"first\nconst api_key = '{token}'\nthird\n", encoding="utf-8")

    payload = json.loads(access.read_backend(SourceReadInput(path="api.ts", max_lines=2)))

    assert payload["path"] == "api.ts"
    assert payload["content"].splitlines()[0] == "1: first"
    assert len(payload["content"].splitlines()) == 2
    assert token not in payload["content"]
    assert "[REDACTED]" in payload["content"]
    assert payload["truncated"] is True

    short_access, _, short_backend, _ = _source_access(
        tmp_path / "short",
        runner=runner,
        max_read_bytes=32,
    )
    (short_backend / "large.txt").write_text("x" * 200, encoding="utf-8")
    bounded = json.loads(short_access.read_backend(SourceReadInput(path="large.txt", max_lines=10)))
    assert len(bounded["content"].encode("utf-8")) <= 32
    assert bounded["truncated"] is True


def test_source_search_is_rg_argv_only_and_clamps_result_count(tmp_path: Path) -> None:
    runner = RecordingRunner(stdout="\n".join(f"file.ts:{line}:1:needle" for line in range(1, 6)))
    access, _, backend, _ = _source_access(tmp_path, runner=runner, max_search_results=2)
    (backend / "file.ts").write_text("needle\n", encoding="utf-8")

    payload = json.loads(access.search_backend(SearchSourceInput(pattern="needle", max_results=50)))

    assert payload["count"] == 2
    assert len(payload["matches"]) == 2
    assert payload["truncated"] is True
    call = runner.calls[0]
    assert call["argv"][0] == "rg"
    assert call["argv"][-2:] == ("--", ".")
    assert call["readonly"] is True
    assert "--regexp" in call["argv"]
    assert call["argv"][call["argv"].index("--regexp") + 1] == "needle"


def test_command_runner_preserves_metacharacters_as_one_argument(tmp_path: Path) -> None:
    executable = Path(sys.executable).stem.casefold()
    marker = tmp_path / "shell-injection.txt"
    payload = f"safe; echo injected > {marker}"
    runner = CommandRunner(
        allowed_roots=(tmp_path,),
        timeout_seconds=10,
        max_output_bytes=256,
        allowed_executables=frozenset({executable}),
    )

    result = runner.run(
        [executable, "-c", "import sys; print(sys.argv[1])", payload],
        cwd=tmp_path,
        readonly=True,
    )

    assert result.exit_code == 0
    assert payload in result.stdout
    assert not marker.exists()
    assert result.command[-1] == payload


def test_command_runner_bounds_output_and_rejects_control_characters(tmp_path: Path) -> None:
    executable = Path(sys.executable).stem.casefold()
    runner = CommandRunner(
        allowed_roots=(tmp_path,),
        timeout_seconds=10,
        max_output_bytes=32,
        allowed_executables=frozenset({executable}),
    )

    result = runner.run(
        [executable, "-c", "print('x' * 200)"],
        cwd=tmp_path,
        readonly=True,
    )
    assert "[output truncated]" in result.stdout
    with pytest.raises(SecurityViolation, match="control characters"):
        runner.run([executable, "bad\nargument"], cwd=tmp_path, readonly=True)


def _writer(
    tmp_path: Path,
    *,
    owner_id: str = "builder-a",
    owned_paths: tuple[str, ...] = ("e2e/users",),
    ownership: Mapping[str, Sequence[str]] | None = None,
    approved_findings: Mapping[str, ApprovedFinding] | None = None,
) -> tuple[WorkspaceWriter, Path, Path]:
    cypress = tmp_path / "workspace" / "cypress"
    backend = tmp_path / "backend"
    cypress.mkdir(parents=True, exist_ok=True)
    backend.mkdir(parents=True, exist_ok=True)
    (backend / "api.ts").write_text("export const version = 1;\n", encoding="utf-8")
    writer = WorkspaceWriter(
        cypress=cypress,
        backend=backend,
        owner_id=owner_id,
        owned_paths=owned_paths,
        ownership=ownership or {owner_id: owned_paths},
        expected_backend_hash=secure_tree_hash(backend),
        max_files_per_patch=4,
        max_patch_bytes=4096,
        approved_findings=approved_findings,
    )
    return writer, cypress, backend


def test_workspace_writer_applies_only_exclusively_owned_complete_files(tmp_path: Path) -> None:
    writer, cypress, _ = _writer(tmp_path)

    result = writer.apply_owned(
        OwnedPatchInput(
            patches=[FilePatch(path="e2e/users/list.cy.js", content="describe('users', () => {});\n")]
        )
    )

    assert result["backend_unchanged"] is True
    assert result["ownership_valid"] is True
    assert (cypress / "e2e/users/list.cy.js").is_file()
    repeated = writer.apply_owned(
        OwnedPatchInput(
            patches=[FilePatch(path="e2e/users/list.cy.js", content="describe('users', () => {});\n")]
        )
    )
    assert repeated["files"][0]["path"] == result["files"][0]["path"]
    assert repeated["files"][0]["sha256"] == result["files"][0]["sha256"]
    assert result["files"][0]["changed"] is True
    assert repeated["files"][0]["changed"] is False
    with pytest.raises(SecurityViolation, match="would overwrite"):
        writer.apply_owned(
            OwnedPatchInput(patches=[FilePatch(path="e2e/users/list.cy.js", content="different bytes\n")])
        )
    with pytest.raises(SecurityViolation, match="ownership"):
        writer.apply_owned(
            OwnedPatchInput(
                patches=[FilePatch(path="e2e/admin/list.cy.js", content="describe('admin', () => {});\n")]
            )
        )


def test_workspace_writer_rejects_cross_writer_path_collisions(tmp_path: Path) -> None:
    with pytest.raises(SecurityViolation, match="collision"):
        _writer(
            tmp_path,
            owned_paths=("e2e",),
            ownership={"builder-a": ("e2e",), "builder-b": ("e2e/users",)},
        )

    with pytest.raises(SecurityViolation, match="collision"):
        _writer(
            tmp_path / "case",
            owned_paths=("e2e/Users",),
            ownership={"builder-a": ("e2e/Users",), "builder-b": ("e2e/users",)},
        )


def test_workspace_writer_detects_backend_mutation_before_patch(tmp_path: Path) -> None:
    writer, cypress, backend = _writer(tmp_path)
    (backend / "api.ts").write_text("export const version = 2;\n", encoding="utf-8")

    with pytest.raises(SecurityViolation, match="backend hash changed"):
        writer.apply_owned(
            OwnedPatchInput(
                patches=[FilePatch(path="e2e/users/new.cy.js", content="describe('new', () => {});\n")]
            )
        )
    assert not (cypress / "e2e/users/new.cy.js").exists()


def test_manifest_must_precede_specs_and_cannot_be_builder_patched(tmp_path: Path) -> None:
    writer, cypress, _ = _writer(tmp_path)
    resource = cypress / "e2e/users"
    resource.mkdir(parents=True)
    (resource / "existing.cy.js").write_text("describe('existing', () => {});\n", encoding="utf-8")

    with pytest.raises(SecurityViolation, match="before the first resource spec"):
        writer.write_manifest(
            ManifestWriteInput(path="e2e/users/_support/cobertura.json", payload={"targets": []})
        )
    with pytest.raises(SecurityViolation, match="cannot alter the coverage manifest"):
        writer.apply_owned(
            OwnedPatchInput(
                patches=[
                    FilePatch(
                        path="e2e/users/_support/cobertura.json",
                        content='{"targets": []}\n',
                    )
                ]
            )
        )


def test_manifest_hash_guard_detects_out_of_band_change(tmp_path: Path) -> None:
    cypress = tmp_path / "workspace" / "cypress"
    backend = tmp_path / "backend"
    manifest = cypress / "e2e/users/_support/cobertura.json"
    manifest.parent.mkdir(parents=True)
    backend.mkdir()
    manifest.write_text('{"targets": []}\n', encoding="utf-8")
    (backend / "api.ts").write_text("export {};\n", encoding="utf-8")
    writer = WorkspaceWriter(
        cypress=cypress,
        backend=backend,
        owner_id="builder-a",
        owned_paths=("e2e/users",),
        ownership={"builder-a": ("e2e/users",)},
        expected_backend_hash=secure_tree_hash(backend),
        max_files_per_patch=2,
        max_patch_bytes=1024,
    )
    manifest.write_text('{"targets": ["changed"]}\n', encoding="utf-8")

    with pytest.raises(SecurityViolation, match="Coverage manifests changed"):
        writer.verify_guards()


def test_approved_repair_can_patch_only_the_finding_owned_path(tmp_path: Path) -> None:
    finding = ApprovedFinding(
        finding_id="audit-1",
        owned_paths=["e2e/users"],
        expected_fix="Correct the approved assertion",
    )
    writer, cypress, _ = _writer(
        tmp_path,
        owner_id="repairer",
        owned_paths=(),
        ownership={"builder-a": ("e2e/users",)},
        approved_findings={finding.finding_id: finding},
    )
    target = cypress / "e2e/users/list.cy.js"
    target.parent.mkdir(parents=True)
    target.write_text("before\n", encoding="utf-8")

    approved_patch = FilePatch(path="e2e/users/list.cy.js", content="after\n", operation="replace")
    writer.apply_approved(
        ApprovedPatchInput(
            finding_id="audit-1",
            patches=[approved_patch],
        )
    )

    assert target.read_text(encoding="utf-8") == approved_patch.content
    with pytest.raises(SecurityViolation):
        writer.apply_approved(
            ApprovedPatchInput(
                finding_id="audit-1",
                patches=[FilePatch(path="e2e/admin/new.cy.js", content="no\n")],
            )
        )


def test_approved_finding_cannot_allocate_a_new_repair_scope(tmp_path: Path) -> None:
    finding = ApprovedFinding(
        finding_id="audit-outside",
        owned_paths=["package.json"],
        expected_fix="Attempt an unrelated edit",
    )
    writer, cypress, _ = _writer(
        tmp_path,
        owner_id="repairer",
        owned_paths=(),
        ownership={"builder-a": ("e2e/users",)},
        approved_findings={finding.finding_id: finding},
    )
    (cypress / "package.json").write_text("{}\n", encoding="utf-8")

    with pytest.raises(SecurityViolation, match="no ownership allocation"):
        writer.apply_approved(
            ApprovedPatchInput(
                finding_id=finding.finding_id,
                patches=[FilePatch(path="package.json", content='{"scripts": {}}\n', operation="replace")],
            )
        )


def _graphify_service(
    tmp_path: Path,
) -> tuple[GraphifyService, RecordingRunner, Path, Path, Path, Path]:
    workspace = tmp_path / "workspace"
    backend = tmp_path / "backend"
    snapshot = workspace / "run" / "skill-snapshot"
    script = snapshot / "skills/qa-api/scripts/qa-reindex.mjs"
    manifest = snapshot / "skills/graphify/manifest.json"
    graph = workspace / ".agents/state/qa-api/graphify-out/graph.json"
    lock = workspace / ".agents/state/qa-api/backend-graph.lock.json"
    for path in (backend, script.parent, manifest.parent, graph.parent):
        path.mkdir(parents=True, exist_ok=True)
    (backend / "api.ts").write_text("export const api = true;\n", encoding="utf-8")
    script.write_text("// immutable qa-reindex fixture\n", encoding="utf-8")
    manifest.write_text(
        json.dumps({"command": "graphify", "version": "0.9.26", "commandArgs": ["--quiet"]}),
        encoding="utf-8",
    )
    graph.write_text(json.dumps({"nodes": [{"id": "Api"}], "links": []}), encoding="utf-8")
    lock.write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "graphifyVersion": "0.9.26",
                "graphifyExpectedVersion": "0.9.26",
                "graphJson": graph.relative_to(workspace).as_posix(),
                "graphSha256": sha256_file(graph),
                "backendRoot": os.path.relpath(backend, workspace),
                "backendCommit": "deadbeef",
            }
        ),
        encoding="utf-8",
    )
    runner = RecordingRunner(stdout='{"ok":true}\n')
    service = GraphifyService(
        workspace=workspace,
        backend=backend,
        skill_snapshot=snapshot,
        runner=runner,
        expected_backend_hash=secure_tree_hash(backend),
    )
    return service, runner, workspace, backend, script, graph


def test_graphify_uses_snapshot_reindex_and_canonical_locked_graph(tmp_path: Path) -> None:
    service, runner, workspace, backend, script, graph = _graphify_service(tmp_path)

    checked = service.check()
    reindexed = service.reindex()
    queried = service.query(GraphQueryInput(symbol="Api", budget=512))
    affected = service.affected(GraphAffectedInput(entity="Api"))

    assert checked["graphify_version"] == "0.9.26"
    assert reindexed["graph"] == ".agents/state/qa-api/graphify-out/graph.json"
    assert queried["graph_sha256"] == sha256_file(graph)
    assert affected["backend_commit"] == "deadbeef"
    assert runner.calls[0] == {
        "argv": ("node", str(script.resolve()), "--check"),
        "cwd": workspace.resolve(),
        "timeout_seconds": None,
        "environment": {},
        "readonly": True,
    }
    assert runner.calls[1]["argv"] == (
        "node",
        str(script.resolve()),
        "--backend",
        str(backend.resolve()),
    )
    assert runner.calls[1]["readonly"] is False
    assert runner.calls[2]["argv"] == (
        "graphify",
        "--quiet",
        "query",
        "Api",
        "--graph",
        str(graph.resolve()),
        "--budget",
        "512",
    )
    assert runner.calls[3]["argv"] == (
        "graphify",
        "--quiet",
        "affected",
        "Api",
        "--depth",
        "1",
        "--graph",
        str(graph.resolve()),
    )
    assert "--relation" not in runner.calls[3]["argv"]
    assert all("extract" not in argument for call in runner.calls for argument in call["argv"])


def test_graphify_rejects_graph_tampering_and_backend_mutation(tmp_path: Path) -> None:
    service, runner, _, backend, _, graph = _graphify_service(tmp_path)
    graph.write_text(json.dumps({"nodes": [{"id": "tampered"}], "links": []}), encoding="utf-8")

    with pytest.raises(SecurityViolation, match="graph hash differs"):
        service.query(GraphQueryInput(symbol="Api"))
    assert runner.calls == []

    service, runner, _, backend, _, _ = _graphify_service(tmp_path / "backend-change")
    (backend / "api.ts").write_text("export const api = false;\n", encoding="utf-8")
    with pytest.raises(SecurityViolation, match="Backend hash changed"):
        service.reindex()
    assert runner.calls == []


def test_graphify_rejects_workspace_manifest_that_shadows_snapshot(tmp_path: Path) -> None:
    service, _, workspace, _, _, _ = _graphify_service(tmp_path)
    shadow = workspace / ".agents/skills/graphify/manifest.json"
    shadow.parent.mkdir(parents=True)
    shadow.write_text(json.dumps({"command": "graphify", "version": "0.0.0"}), encoding="utf-8")

    with pytest.raises(SecurityViolation, match="shadow"):
        service.check()


def test_qa_command_service_uses_fixed_gate_and_cypress_argv(tmp_path: Path) -> None:
    workspace = tmp_path / "workspace"
    cypress = workspace / "cypress"
    resource = cypress / "e2e/users"
    run_dir = workspace / "run"
    snapshot = run_dir / "skill-snapshot"
    validator = snapshot / "skills/qa-api/scripts/validar-suite-gerada.mjs"
    coverage = snapshot / "skills/qa-api/scripts/qa-cobertura.mjs"
    for path in (resource, run_dir, validator.parent):
        path.mkdir(parents=True, exist_ok=True)
    validator.write_text("// validator\n", encoding="utf-8")
    coverage.write_text("// coverage\n", encoding="utf-8")
    runner = RecordingRunner()
    commands = QaCommandService(
        runner=runner,
        workspace=workspace,
        cypress=cypress,
        run_dir=run_dir,
        skill_snapshot=snapshot,
        cypress_timeout_seconds=45,
    )

    commands.manifest_gate("e2e/users", strict=True)
    commands.structural_gate("e2e/users")
    commands.coverage_report("e2e/users")
    commands.cypress_run("e2e/users/**/*.cy.js")

    manifest_argv = runner.calls[0]["argv"]
    assert manifest_argv[:3] == ("node", str(validator.resolve()), str(resource.resolve()))
    assert {"--json", "--so-manifesto", "--exigir-campos", "--manifesto-estrito"}.issubset(manifest_argv)
    assert "--so-manifesto" not in runner.calls[1]["argv"]
    assert runner.calls[2]["argv"] == (
        "node",
        str(coverage.resolve()),
        str(resource.resolve()),
        "--json",
    )
    assert runner.calls[3]["argv"] == (
        "npx",
        "--no-install",
        "cypress",
        "run",
        "--spec",
        "e2e/users/**/*.cy.js",
        "--reporter",
        "json",
    )
    assert runner.calls[3]["timeout_seconds"] == 45
    assert runner.calls[3]["readonly"] is False
    with pytest.raises(SecurityViolation, match="stay within"):
        commands.cypress_run("../outside.cy.js")
    with pytest.raises(SecurityViolation, match="stay within"):
        commands.cypress_run("C:/outside.cy.js")
    with pytest.raises(SecurityViolation, match="bounded directory prefix"):
        commands.cypress_run("**/*.cy.js")
