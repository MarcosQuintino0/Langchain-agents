from __future__ import annotations

from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
from typer.testing import CliRunner

import qa_agents.cli as cli_module
from qa_agents.cli import app
from qa_agents.config import AppConfig
from tests.scenario_helpers import LabWorkspace


@pytest.mark.parametrize(("healthy", "expected_exit"), ((True, 0), (False, 1)))
def test_doctor_command_reports_health_status(
    healthy: bool,
    expected_exit: int,
    app_config: AppConfig,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        cli_module.AppConfig,
        "load",
        classmethod(lambda cls, *args, **kwargs: app_config),
    )
    monkeypatch.setattr(
        cli_module,
        "run_doctor",
        lambda config, **kwargs: {
            "healthy": healthy,
            "checks": [
                {
                    "name": "offline",
                    "status": "pass" if healthy else "fail",
                    "details": {"source": "test"},
                }
            ],
        },
    )

    result = CliRunner().invoke(app, ["doctor"])

    assert result.exit_code == expected_exit
    assert "offline" in result.stdout


def test_snapshot_skills_command_uses_explicit_public_inputs(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: dict[str, Any] = {}

    class FakeSnapshotManager:
        def __init__(self, fallback: Path | None) -> None:
            observed["fallback"] = fallback

        @staticmethod
        def create(
            workspace: Path,
            run_dir: Path,
            *,
            explicit: Path | None,
        ) -> tuple[Path, str]:
            observed.update({"workspace": workspace, "run_dir": run_dir, "explicit": explicit})
            return run_dir / "skill-snapshot", "a" * 64

    monkeypatch.setattr(
        cli_module.AppConfig,
        "load",
        classmethod(lambda cls, *args, **kwargs: app_config),
    )
    monkeypatch.setattr(cli_module, "SkillSnapshotManager", FakeSnapshotManager)

    result = CliRunner().invoke(
        app,
        [
            "snapshot-skills",
            "--workspace",
            str(lab_workspace.root),
            "--skills",
            str(lab_workspace.skills),
            "--run-id",
            "cli-snapshot-run",
        ],
    )

    assert result.exit_code == 0
    assert "cli-snapshot-run" in result.stdout
    assert observed["workspace"] == lab_workspace.root.resolve()
    assert observed["explicit"] == lab_workspace.skills


def test_plan_and_run_commands_forward_their_distinct_conditions(
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls: list[dict[str, Any]] = []
    monkeypatch.setattr(cli_module, "_start_run", lambda **kwargs: calls.append(kwargs))
    runner = CliRunner()
    common = [
        "--workspace",
        str(lab_workspace.root),
        "--backend",
        "backend",
        "--cypress",
        "cypress",
        "--run-id",
        "cli-forwarded-run",
    ]

    plan_result = runner.invoke(app, ["plan", *common])
    run_result = runner.invoke(app, ["run", *common])

    assert plan_result.exit_code == 0
    assert run_result.exit_code == 0
    assert [call["condition"] for call in calls] == ["plan", "run"]
    assert all(call["run_id"] == "cli-forwarded-run" for call in calls)


def test_status_inspect_and_export_usage_cover_an_interrupted_checkpoint(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    public_usage_flags: list[bool] = []

    class FakeSession:
        @staticmethod
        def checkpoint_state() -> dict[str, Any]:
            return {
                "values": {"run_id": "cli-operational-run", "status": "awaiting_human"},
                "next": ["human_gate"],
            }

        @staticmethod
        def finalize_observability(
            state: dict[str, Any],
            *,
            export_public_usage: bool = True,
        ) -> dict[str, Path]:
            public_usage_flags.append(export_public_usage)
            return {
                "usage_json": tmp_path / "usage.json",
                "trajectory": tmp_path / "trajectory.json",
            }

    monkeypatch.setattr(
        cli_module,
        "_session_from_registry",
        lambda run_id: (
            FakeSession(),
            object(),
            {"run_id": run_id, "status": "created", "updated_at": "2026-08-02T00:00:00Z"},
        ),
    )
    runner = CliRunner()

    status_result = runner.invoke(app, ["status", "--run-id", "cli-operational-run"])
    inspect_result = runner.invoke(app, ["inspect", "--run-id", "cli-operational-run"])
    export_result = runner.invoke(app, ["export-usage", "--run-id", "cli-operational-run"])

    assert status_result.exit_code == inspect_result.exit_code == export_result.exit_code == 0
    assert "awaiting_human" in status_result.stdout
    assert "human_gate" in inspect_result.stdout
    assert "usage.json" in export_result.stdout
    assert public_usage_flags == [False]


def test_resume_command_builds_an_explicit_plan_change_approval(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: dict[str, Any] = {}

    class FakeSession:
        @staticmethod
        def resume(response: dict[str, object]) -> dict[str, object]:
            observed["response"] = response
            return {"status": "resumed"}

    registry = object()
    metadata = {"provider_mode": "balanced"}
    monkeypatch.setattr(
        cli_module,
        "_session_from_registry",
        lambda run_id: (FakeSession(), registry, metadata),
    )
    monkeypatch.setattr(
        cli_module,
        "_finish_session",
        lambda session, actual_registry, actual_metadata, result: observed.update(
            {
                "registry": actual_registry,
                "metadata": actual_metadata,
                "result": result,
            }
        ),
    )

    result = CliRunner().invoke(
        app,
        [
            "resume",
            "--run-id",
            "cli-resume-run",
            "--action",
            "approve_plan_change",
            "--target-id",
            "users.create:CAT-01",
            "--target-id",
            "users.create:CAT-02",
            "--approved-by",
            "operator",
        ],
    )

    assert result.exit_code == 0
    assert observed["response"] == {
        "action": "approve_plan_change",
        "target_ids": ["users.create:CAT-01", "users.create:CAT-02"],
        "approved_by": "operator",
    }
    assert observed["registry"] is registry


@pytest.mark.parametrize(
    "arguments",
    (
        ["--action", "unsupported"],
        ["--action", "approve_plan_change"],
    ),
)
def test_resume_command_rejects_invalid_actions_before_loading_a_run(
    arguments: list[str],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        cli_module,
        "_session_from_registry",
        lambda run_id: pytest.fail("registry must not be loaded"),
    )

    result = CliRunner().invoke(
        app,
        ["resume", "--run-id", "cli-resume-invalid", *arguments],
    )

    assert result.exit_code != 0


def test_export_lab_usage_command_forwards_observed_events_and_schema(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: dict[str, Any] = {}
    schema = tmp_path / "usage.schema.json"

    class FakeSession:
        run_dir = tmp_path / "cli-lab-usage-run"
        trace_writer = SimpleNamespace(events=())

        @staticmethod
        def checkpoint_state() -> dict[str, Any]:
            return {"values": {"status": "approved"}, "next": []}

        @staticmethod
        def finalize_observability(state: dict[str, Any]) -> dict[str, Path]:
            observed["finalized"] = state
            return {}

    monkeypatch.setattr(
        cli_module,
        "_session_from_registry",
        lambda run_id: (
            FakeSession(),
            object(),
            {"workspace_path": str(tmp_path), "task_path": None},
        ),
    )

    def fake_export(**kwargs: Any) -> SimpleNamespace:
        observed["export"] = kwargs
        return SimpleNamespace(
            path=tmp_path / "lab-usage.json",
            sha256="b" * 64,
            schema=SimpleNamespace(path=schema),
            usage=SimpleNamespace(availability=SimpleNamespace(value="partial")),
        )

    monkeypatch.setattr(cli_module, "export_public_lab_usage", fake_export)

    result = CliRunner().invoke(
        app,
        [
            "export-lab-usage",
            "--run-id",
            "cli-lab-usage-run",
            "--schema",
            str(schema),
        ],
    )

    assert result.exit_code == 0
    exported = observed["export"]
    assert isinstance(exported, dict)
    assert exported["run_id"] == "cli-lab-usage-run"
    assert exported["explicit_schema"] == schema
    assert "partial" in result.stdout


def test_list_runs_prints_the_local_registry(
    app_config: AppConfig,
    lab_workspace: LabWorkspace,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class FakeRegistry:
        def __init__(self, root: Path, *, state_home: bool) -> None:
            assert root == app_config.state_root
            assert state_home is True

        @staticmethod
        def list() -> dict[str, dict[str, str]]:
            return {
                "listed-run": {
                    "status": "approved",
                    "profile": "C2",
                    "workspace_path": str(lab_workspace.root),
                    "updated_at": "2026-08-02T00:00:00Z",
                }
            }

    monkeypatch.setattr(
        cli_module.AppConfig,
        "load",
        classmethod(lambda cls, *args, **kwargs: app_config),
    )
    monkeypatch.setattr(cli_module, "RunRegistry", FakeRegistry)

    result = CliRunner().invoke(app, ["list-runs"])

    assert result.exit_code == 0
    assert "listed-run" in result.stdout
    assert "approved" in result.stdout
