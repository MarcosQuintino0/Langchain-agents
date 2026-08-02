from __future__ import annotations

from pathlib import Path
from uuid import UUID

import pytest
from typer.testing import CliRunner

import qa_agents.cli as cli_module
from qa_agents.artifacts import RunRegistry, sha256_file
from qa_agents.cli import app
from qa_agents.config import AppConfig
from qa_agents.exceptions import ConfigurationError
from qa_agents.run_identity import RUN_ID_PATTERN, validate_run_id, validate_run_identity
from qa_agents.runtime import create_session
from tests.scenario_helpers import LabWorkspace


def _isolated_config(app_config: AppConfig, tmp_path: Path) -> AppConfig:
    state_root = tmp_path / "state-home"
    state_root.mkdir()
    return app_config.model_copy(update={"state_root": state_root})


def _create(
    config: AppConfig,
    lab: LabWorkspace,
    *,
    run_id: str | None,
    register: bool = False,
    existing_run: bool = False,
):
    return create_session(
        config=config,
        workspace=lab.root,
        backend=lab.backend,
        cypress=lab.cypress,
        skills_path=lab.skills,
        run_id=run_id,
        register=register,
        existing_run=existing_run,
    )


@pytest.mark.parametrize(
    "value",
    ("ab", "Upper-case", "-leading", "under_score", "has/slash", "a" * 97),
)
def test_validate_run_id_uses_the_exact_public_pattern(value: str) -> None:
    with pytest.raises(ConfigurationError, match="run_id must match"):
        validate_run_id(value)


def test_validate_run_id_preserves_a_valid_explicit_identifier() -> None:
    assert validate_run_id("explicit-run-2026") == "explicit-run-2026"


def test_create_session_propagates_explicit_identity_to_every_local_boundary(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)
    run_id = "identity-propagation-run"

    session = _create(config, lab_workspace, run_id=run_id, register=True)
    event = session.trace_writer.emit("identity_probe", status="completed")
    metadata = RunRegistry(config.state_root, state_home=True).get(run_id)

    assert session.run_id == run_id
    assert session.initial_state["run_id"] == run_id
    assert session.run_dir.name == run_id
    assert session.initial_state["run_dir"] == str(session.run_dir)
    assert session.graph_config["configurable"]["thread_id"] == run_id
    assert session.trace_writer.run_id == run_id
    assert event.run_id == run_id
    assert session.trace_writer.events[-1].run_id == run_id
    assert metadata["run_id"] == run_id
    assert metadata["run_dir"] == str(session.run_dir)
    assert (
        validate_run_identity(
            run_id,
            run_dir=session.run_dir,
            state=session.initial_state,
            metadata=metadata,
        )
        == run_id
    )


def test_create_session_generates_a_canonical_uuid_when_run_id_is_absent(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)

    session = _create(config, lab_workspace, run_id=None)

    generated = UUID(session.run_id)
    assert generated.version == 4
    assert str(generated) == session.run_id
    assert RUN_ID_PATTERN.fullmatch(session.run_id)
    assert session.run_dir.name == session.run_id


def test_create_session_rejects_invalid_id_before_creating_a_run_directory(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)

    with pytest.raises(ConfigurationError, match="run_id must match"):
        _create(config, lab_workspace, run_id="INVALID/RUN")

    state_root = lab_workspace.root / ".agents" / "state" / "qa-api-agents"
    assert not state_root.exists()


def test_new_run_collision_is_rejected_without_overwriting_existing_content(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)
    run_id = "collision-safe-run"
    session = _create(config, lab_workspace, run_id=run_id)
    sentinel = session.run_dir / "owned-sentinel.txt"
    sentinel.write_text("preserve-me\n", encoding="utf-8")

    with pytest.raises(ConfigurationError, match="Run already exists"):
        _create(config, lab_workspace, run_id=run_id)

    assert sentinel.read_text(encoding="utf-8") == "preserve-me\n"
    assert session.run_dir.is_dir()


def test_existing_run_requires_checkpoint_then_reuses_the_same_identity(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)
    run_id = "existing-run-resume"
    original = _create(config, lab_workspace, run_id=run_id)

    with pytest.raises(ConfigurationError, match="checkpoint is missing"):
        _create(config, lab_workspace, run_id=run_id, existing_run=True)

    original.checkpoint_path.touch()
    reconstructed = _create(config, lab_workspace, run_id=run_id, existing_run=True)

    assert reconstructed.run_id == original.run_id
    assert reconstructed.run_dir == original.run_dir
    assert reconstructed.graph_config["configurable"]["thread_id"] == run_id
    assert reconstructed.trace_writer.run_id == run_id


def test_existing_run_rejects_a_missing_directory(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
) -> None:
    config = _isolated_config(app_config, tmp_path)

    with pytest.raises(ConfigurationError, match="Existing run directory is missing"):
        _create(config, lab_workspace, run_id="missing-existing-run", existing_run=True)


def test_changed_offline_script_hash_blocks_registry_resume(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    config = _isolated_config(app_config, tmp_path)
    run_id = "offline-script-hash-run"
    _create(config, lab_workspace, run_id=run_id, register=True)
    script = tmp_path / "offline-script.json"
    script.write_text('{"discovery": [{"version": 1}]}\n', encoding="utf-8")
    registry = RunRegistry(config.state_root, state_home=True)
    metadata = registry.get(run_id)
    registry.register(
        run_id,
        {
            **metadata,
            "offline_script": str(script.resolve()),
            "offline_script_sha256": sha256_file(script),
        },
    )
    script.write_text('{"discovery": [{"version": 2}]}\n', encoding="utf-8")
    monkeypatch.setattr(
        cli_module.AppConfig,
        "load",
        classmethod(lambda cls, *args, **kwargs: config),
    )

    with pytest.raises(ConfigurationError, match="Offline script changed since run creation"):
        cli_module._session_from_registry(run_id)


@pytest.mark.parametrize(
    ("kwargs", "component"),
    (
        ({"run_dir": Path("different-directory")}, "run directory"),
        ({"metadata": {"run_id": "different-run"}}, "registry"),
        ({"state": {"run_id": "different-run"}}, "checkpoint"),
    ),
)
def test_run_identity_rejects_persisted_divergence(
    kwargs: dict[str, object],
    component: str,
) -> None:
    with pytest.raises(ConfigurationError, match=component):
        validate_run_identity("canonical-run", **kwargs)  # type: ignore[arg-type]


def test_cli_plan_and_run_publish_run_id_option() -> None:
    runner = CliRunner()

    plan_help = runner.invoke(app, ["plan", "--help"])
    run_help = runner.invoke(app, ["run", "--help"])

    assert plan_help.exit_code == 0
    assert run_help.exit_code == 0
    assert "--run-id" in plan_help.stdout
    assert "--run-id" in run_help.stdout


@pytest.mark.parametrize(("valid", "expected_exit"), ((True, 0), (False, 1)))
def test_cli_validate_run_reports_integrity_status(
    valid: bool,
    expected_exit: int,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeSession:
        @staticmethod
        def checkpoint_state() -> dict[str, object]:
            return {"values": {"run_id": "cli-validation-run"}, "next": []}

    monkeypatch.setattr(
        cli_module,
        "_session_from_registry",
        lambda run_id: (FakeSession(), object(), {"run_id": run_id}),
    )
    monkeypatch.setattr(
        cli_module,
        "validate_run_integrity",
        lambda run_id, metadata: {
            "run_id": run_id,
            "valid": valid,
            "failures": [] if valid else [{"code": "integrity", "message": "failed"}],
        },
    )

    result = CliRunner().invoke(app, ["validate-run", "--run-id", "cli-validation-run"])

    assert result.exit_code == expected_exit
    assert f'"valid": {str(valid).lower()}' in result.stdout


def test_cli_rejects_invalid_explicit_run_id_without_starting_a_run(
    lab_workspace: LabWorkspace,
) -> None:
    runner = CliRunner()

    result = runner.invoke(
        app,
        [
            "plan",
            "--workspace",
            str(lab_workspace.root),
            "--backend",
            "backend",
            "--cypress",
            "cypress",
            "--skills",
            ".agents/skills",
            "--run-id",
            "INVALID/RUN",
        ],
    )

    assert result.exit_code == 1
    assert "run_id must match" in result.stdout
    state_root = lab_workspace.root / ".agents" / "state" / "qa-api-agents"
    assert not state_root.exists()


def test_finish_session_defers_public_usage_while_checkpoint_is_interrupted(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: dict[str, object] = {}

    class FakeSession:
        run_id = "interrupted-cli-run"
        config = object()
        run_dir = tmp_path / "run"

        def __init__(self) -> None:
            self.initial_state = {"cypress_path": str(tmp_path / "cypress")}

        @staticmethod
        def checkpoint_state() -> dict[str, object]:
            return {
                "values": {"status": "awaiting_human"},
                "next": ["human_gate"],
            }

        @staticmethod
        def finalize_observability(
            state: object,
            *,
            export_public_usage: bool = True,
        ) -> dict[str, Path]:
            observed["state"] = state
            observed["export_public_usage"] = export_public_usage
            return {
                "usage_json": tmp_path / "usage.json",
                "trajectory": tmp_path / "trajectory.json",
            }

    class FakeRegistry:
        @staticmethod
        def register(run_id: str, value: dict[str, object]) -> None:
            observed["registered_run_id"] = run_id
            observed["registered"] = value

    monkeypatch.setattr(cli_module, "runtime_config_fingerprint", lambda *args, **kwargs: "fingerprint")

    cli_module._finish_session(
        FakeSession(),  # type: ignore[arg-type]
        FakeRegistry(),  # type: ignore[arg-type]
        {"provider_mode": "balanced"},
        {},
    )

    assert observed["export_public_usage"] is False
    assert observed["registered_run_id"] == "interrupted-cli-run"
    registered = observed["registered"]
    assert isinstance(registered, dict)
    assert registered["status"] == "interrupted"
