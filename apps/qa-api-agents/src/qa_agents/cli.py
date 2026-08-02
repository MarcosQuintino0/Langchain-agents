"""Typer command line interface for local and laboratory runs."""

from __future__ import annotations

import getpass
import json
import os
import re
import shutil
import subprocess
from collections.abc import Callable
from contextlib import suppress
from functools import wraps
from pathlib import Path
from typing import Any, cast

import typer
from pydantic import ValidationError
from rich.console import Console
from rich.table import Table

from qa_agents.artifacts import (
    RunRegistry,
    SkillSnapshotManager,
    atomic_write,
    canonical_json,
    sha256_file,
)
from qa_agents.config import AppConfig, ProfileName, ProviderMode
from qa_agents.doctor import run_doctor
from qa_agents.exceptions import ConfigurationError, QaAgentsError
from qa_agents.lab_contracts import export_lab_usage as export_public_lab_usage
from qa_agents.models import CapabilityProbe
from qa_agents.observability import sanitize_data, sanitize_text
from qa_agents.path_safety import reject_sensitive_path
from qa_agents.run_identity import validate_run_id, validate_run_identity
from qa_agents.run_validation import validate_run as validate_run_integrity
from qa_agents.runtime import (
    RunSession,
    _openrouter_configs,
    create_session,
    load_scripted_outputs,
    runtime_config_fingerprint,
)
from qa_agents.tools.filesystem import PathBoundary

app = typer.Typer(
    name="qa-agents",
    help="Deterministic LangGraph orchestration for the qa-api skill.",
    no_args_is_help=True,
    pretty_exceptions_show_locals=False,
)
console = Console()


def guarded[**P, R](function: Callable[P, R]) -> Callable[P, R]:
    @wraps(function)
    def wrapper(*args: P.args, **kwargs: P.kwargs) -> R:
        try:
            return function(*args, **kwargs)
        except (QaAgentsError, ValidationError, OSError, ValueError) as error:
            console.print(f"[red]Error:[/red] {sanitize_text(str(error), limit=1_000)}")
            raise typer.Exit(code=1) from error

    return wrapper


@app.command()
@guarded
def doctor(
    workspace: Path | None = typer.Option(None, "--workspace", help="Optional public lab workspace."),
    online: bool = typer.Option(False, "--online", help="Also make one small OpenRouter call."),
) -> None:
    """Check local dependencies; it works without an API key by default."""

    config = AppConfig.load()
    report = run_doctor(config, workspace=workspace, online=online)
    table = Table(title="QA API Agents doctor")
    table.add_column("Check")
    table.add_column("Status")
    table.add_column("Details")
    for check in report["checks"]:
        color = "green" if check["status"] == "pass" else "yellow" if check["status"] == "skipped" else "red"
        table.add_row(check["name"], f"[{color}]{check['status']}[/{color}]", json.dumps(check["details"]))
    console.print(table)
    if not report["healthy"]:
        raise typer.Exit(code=1)


@app.command()
@guarded
def configure_openrouter() -> None:
    """Store OPENROUTER_API_KEY in the ignored local .env using hidden input."""

    config = AppConfig.load()
    target = config.state_root / ".env"
    if config.resource_override is not None and not _git_ignored(config.project_root, ".qa-agents"):
        raise ConfigurationError("Refusing to write credentials because local state is not Git-ignored")
    key = getpass.getpass("OpenRouter API key: ").strip()
    if not key or any(character in key for character in "\r\n\x00"):
        raise ConfigurationError("A non-empty single-line key is required")
    existing = target.read_text(encoding="utf-8").splitlines() if target.is_file() else []
    lines: list[str] = []
    replaced = False
    for line in existing:
        if re.match(r"^\s*OPENROUTER_API_KEY\s*=", line):
            if not replaced:
                lines.append(f"OPENROUTER_API_KEY={key}")
                replaced = True
            continue
        lines.append(line)
    if not replaced:
        lines.insert(0, f"OPENROUTER_API_KEY={key}")
    atomic_write(target, ("\n".join(lines).rstrip() + "\n").encode("utf-8"))
    _restrict_env_permissions(target)
    console.print(f"[green]Configured securely:[/green] {target}")


@app.command()
@guarded
def provider_probe(
    profile: str = typer.Option("C2", "--profile"),
    mode: str = typer.Option("balanced", "--mode", help="balanced or benchmark"),
) -> None:
    """Probe text, tools, strict schemas, reasoning, metadata, routing, and privacy."""

    profile_name = _profile(profile)
    provider_mode = _provider_mode(mode)
    config = AppConfig.load(profile_name, provider_mode=provider_mode)
    openrouter = _openrouter_configs(config, provider_mode)["discovery"]
    report = CapabilityProbe(openrouter).run()
    output_dir = config.state_root
    output_dir.mkdir(parents=True, exist_ok=True)
    output = output_dir / "provider-probe.json"
    atomic_write(output, canonical_json(sanitize_data(report.model_dump(mode="json"))))
    console.print_json(data=cast(dict[str, Any], sanitize_data(report.model_dump(mode="json"))))
    console.print(f"Sanitized report: {output}")
    if any(check.status.value == "fail" for check in report.checks):
        raise typer.Exit(code=1)


@app.command()
@guarded
def snapshot_skills(
    workspace: Path = typer.Option(..., "--workspace"),
    skills: Path | None = typer.Option(None, "--skills"),
    run_id: str | None = typer.Option(None, "--run-id"),
) -> None:
    """Create and hash an immutable per-run qa-api/graphify snapshot."""

    config = AppConfig.load()
    identifier = validate_run_id(run_id or f"snapshot-{os.urandom(8).hex()}")
    reject_sensitive_path(workspace)
    workspace_real = workspace.resolve(strict=True)
    reject_sensitive_path(workspace_real)
    run_relative = f".agents/state/qa-api-agents/{identifier}"
    run_dir = PathBoundary(workspace_real).writable(run_relative, owned_paths=(run_relative,))
    run_dir.mkdir(parents=True, exist_ok=False)
    fallback = config.project_root.parents[1] / "skills" if config.resource_override is not None else None
    manager = SkillSnapshotManager(fallback)
    snapshot, digest = manager.create(workspace_real, run_dir, explicit=skills)
    console.print_json(data={"run_id": identifier, "snapshot": str(snapshot), "sha256": digest})


@app.command()
@guarded
def plan(
    workspace: Path = typer.Option(..., "--workspace"),
    profile: str = typer.Option("C2", "--profile"),
    backend: Path | None = typer.Option(None, "--backend"),
    cypress: Path | None = typer.Option(None, "--cypress"),
    skills: Path | None = typer.Option(None, "--skills"),
    task: Path | None = typer.Option(None, "--task"),
    lab_schema: Path | None = typer.Option(None, "--lab-schema"),
    mode: str = typer.Option("balanced", "--mode"),
    offline_script: Path | None = typer.Option(None, "--offline-script"),
    run_id: str | None = typer.Option(None, "--run-id"),
) -> None:
    """Run through the planner and manifest gate without building specs."""

    _start_run(
        workspace=workspace,
        profile=profile,
        backend=backend,
        cypress=cypress,
        skills=skills,
        task=task,
        lab_schema=lab_schema,
        mode=mode,
        offline_script=offline_script,
        run_id=run_id,
        condition="plan",
    )


@app.command()
@guarded
def run(
    workspace: Path = typer.Option(..., "--workspace"),
    profile: str = typer.Option("C2", "--profile"),
    backend: Path | None = typer.Option(None, "--backend"),
    cypress: Path | None = typer.Option(None, "--cypress"),
    skills: Path | None = typer.Option(None, "--skills"),
    task: Path | None = typer.Option(None, "--task"),
    lab_schema: Path | None = typer.Option(None, "--lab-schema"),
    mode: str = typer.Option("balanced", "--mode"),
    offline_script: Path | None = typer.Option(None, "--offline-script"),
    run_id: str | None = typer.Option(None, "--run-id"),
) -> None:
    """Execute the complete deterministic QA graph."""

    _start_run(
        workspace=workspace,
        profile=profile,
        backend=backend,
        cypress=cypress,
        skills=skills,
        task=task,
        lab_schema=lab_schema,
        mode=mode,
        offline_script=offline_script,
        run_id=run_id,
        condition="run",
    )


@app.command()
@guarded
def resume(
    run_id: str = typer.Option(..., "--run-id"),
    action: str = typer.Option(
        "stop",
        "--action",
        help=(
            "continue_after_configuration, confirm_non_production, repair, "
            "approve_plan_change, accept_product_defect, retry_after_provider_probe, or stop"
        ),
    ),
    target_id: list[str] | None = typer.Option(
        None,
        "--target-id",
        help="Target ID to approve; repeat for each material plan change.",
    ),
    approved_by: str | None = typer.Option(None, "--approved-by"),
) -> None:
    """Resume an interrupted SQLite-checkpointed run with the same thread_id."""

    run_id = validate_run_id(run_id)
    allowed = {
        "continue_after_configuration",
        "confirm_non_production",
        "repair",
        "approve_plan_change",
        "accept_product_defect",
        "retry_after_provider_probe",
        "stop",
    }
    if action not in allowed:
        raise typer.BadParameter(f"--action must be one of: {', '.join(sorted(allowed))}")
    if action == "approve_plan_change" and not target_id:
        raise typer.BadParameter("--target-id is required when approving a plan change")
    session, registry, metadata = _session_from_registry(run_id)
    response: dict[str, object] = {"action": action}
    if target_id:
        response["target_ids"] = target_id
    if approved_by:
        response["approved_by"] = approved_by
    result = session.resume(response)
    _finish_session(session, registry, metadata, result)


@app.command()
@guarded
def status(run_id: str = typer.Option(..., "--run-id")) -> None:
    """Show current checkpoint status and next nodes."""

    run_id = validate_run_id(run_id)
    session, _, metadata = _session_from_registry(run_id)
    checkpoint = session.checkpoint_state()
    console.print_json(
        data={
            "run_id": run_id,
            "status": checkpoint["values"].get("status", metadata.get("status")),
            "next": checkpoint["next"],
            "updated_at": metadata.get("updated_at"),
        }
    )


@app.command()
@guarded
def inspect(run_id: str = typer.Option(..., "--run-id")) -> None:
    """Inspect sanitized compact state; large artifacts remain referenced on disk."""

    session, _, _ = _session_from_registry(validate_run_id(run_id))
    console.print_json(data=cast(dict[str, Any], sanitize_data(session.checkpoint_state())))


@app.command()
@guarded
def export_usage(run_id: str = typer.Option(..., "--run-id")) -> None:
    """Rebuild usage JSON/CSV, trajectory, and summary from sanitized local events."""

    session, _, _ = _session_from_registry(validate_run_id(run_id))
    checkpoint = session.checkpoint_state()
    paths = session.finalize_observability(
        checkpoint["values"],
        export_public_usage=not bool(checkpoint["next"]),
    )
    console.print_json(data={name: str(path) for name, path in paths.items()})


@app.command("export-lab-usage")
@guarded
def export_lab_usage_command(
    run_id: str = typer.Option(..., "--run-id"),
    schema: Path | None = typer.Option(None, "--schema"),
) -> None:
    """Export canonical public lab usage and validate it against draft 2020-12."""

    run_id = validate_run_id(run_id)
    session, _, metadata = _session_from_registry(run_id)
    checkpoint = session.checkpoint_state()
    session.finalize_observability(checkpoint["values"])
    events = list(session.trace_writer.events)
    records = [event.usage for event in events if event.usage is not None]
    task_value = metadata.get("task_path")
    exported = export_public_lab_usage(
        run_id=run_id,
        run_dir=session.run_dir,
        records=records,
        trace_events=events,
        workspace=Path(metadata["workspace_path"]),
        task_path=Path(task_value) if isinstance(task_value, str) and task_value else None,
        explicit_schema=schema,
    )
    console.print_json(
        data={
            "run_id": run_id,
            "path": str(exported.path),
            "sha256": exported.sha256,
            "schema": str(exported.schema.path),
            "availability": exported.usage.availability.value,
        }
    )


@app.command()
@guarded
def validate_run(run_id: str = typer.Option(..., "--run-id")) -> None:
    """Validate checkpoint, artifact hashes, backend immutability, traces, secrets, and vault absence."""

    run_id = validate_run_id(run_id)
    session, _, metadata = _session_from_registry(run_id)
    metadata = {**metadata, "checkpoint_values": session.checkpoint_state()["values"]}
    report = validate_run_integrity(run_id, metadata)
    console.print_json(data=report)
    if not report["valid"]:
        raise typer.Exit(code=1)


@app.command()
@guarded
def list_runs() -> None:
    """List local ignored run registrations."""

    config = AppConfig.load()
    values = RunRegistry(config.state_root, state_home=True).list()
    table = Table(title="QA API Agent runs")
    table.add_column("Run ID")
    table.add_column("Status")
    table.add_column("Profile")
    table.add_column("Workspace")
    for run_id, metadata in sorted(
        values.items(), key=lambda item: item[1].get("updated_at", ""), reverse=True
    ):
        table.add_row(
            run_id,
            str(metadata.get("status", "unknown")),
            str(metadata.get("profile", "")),
            str(metadata.get("workspace_path", "")),
        )
    console.print(table)


def _start_run(
    *,
    workspace: Path,
    profile: str,
    backend: Path | None,
    cypress: Path | None,
    skills: Path | None,
    task: Path | None,
    lab_schema: Path | None,
    mode: str,
    offline_script: Path | None,
    run_id: str | None,
    condition: str,
) -> None:
    workspace_real, backend_real, cypress_real = _resolve_layout(workspace, backend, cypress)
    profile_name = _profile(profile)
    provider_mode = _provider_mode(mode)
    config = AppConfig.load(profile_name, provider_mode=provider_mode)
    resolved_script = offline_script.resolve(strict=True) if offline_script else None
    scripts = load_scripted_outputs(resolved_script) if resolved_script else None
    session = create_session(
        config=config,
        workspace=workspace_real,
        backend=backend_real,
        cypress=cypress_real,
        task_path=_resolve_optional(workspace_real, task),
        lab_schema_path=_resolve_optional(workspace_real, lab_schema),
        skills_path=_resolve_optional(workspace_real, skills),
        condition=condition,
        provider_mode=provider_mode,
        scripted_outputs=scripts,
        run_id=validate_run_id(run_id) if run_id is not None else None,
    )
    registry = RunRegistry(config.state_root, state_home=True)
    metadata = registry.get(session.run_id)
    if resolved_script:
        metadata["offline_script"] = str(resolved_script)
        metadata["offline_script_sha256"] = sha256_file(resolved_script)
        registry.register(session.run_id, metadata)
    result = session.invoke()
    _finish_session(session, registry, metadata, result)


def _finish_session(
    session: RunSession,
    registry: RunRegistry,
    metadata: dict[str, Any],
    result: dict[str, Any],
) -> None:
    checkpoint = session.checkpoint_state()
    status_value = (
        "interrupted" if checkpoint["next"] else str(checkpoint["values"].get("status", "completed"))
    )
    provider_mode = _provider_mode(str(metadata.get("provider_mode", "balanced")))
    paths = session.finalize_observability(
        checkpoint["values"],
        export_public_usage=not bool(checkpoint["next"]),
    )
    registry.register(
        session.run_id,
        {
            **metadata,
            "status": status_value,
            "config_fingerprint": runtime_config_fingerprint(
                session.config,
                provider_mode,
                cypress_path=Path(session.initial_state["cypress_path"]),
            ),
        },
    )
    console.print_json(
        data={
            "run_id": session.run_id,
            "status": status_value,
            "next": checkpoint["next"],
            "run_dir": str(session.run_dir),
            "final_report_ref": result.get("final_report_ref"),
            "usage": str(paths["usage_json"]),
            "trajectory": str(paths["trajectory"]),
        }
    )


def _session_from_registry(run_id: str) -> tuple[RunSession, RunRegistry, dict[str, Any]]:
    run_id = validate_run_id(run_id)
    base = AppConfig.load()
    registry = RunRegistry(base.state_root, state_home=True)
    metadata = registry.get(run_id)
    validate_run_identity(
        run_id,
        run_dir=Path(str(metadata["run_dir"])),
        metadata=metadata,
    )
    profile_name = _profile(str(metadata["profile"]))
    provider_mode = _provider_mode(str(metadata.get("provider_mode", "balanced")))
    config = AppConfig.load(profile_name, provider_mode=provider_mode)
    expected_fingerprint = metadata.get("config_fingerprint")
    actual_fingerprint = runtime_config_fingerprint(
        config,
        provider_mode,
        cypress_path=Path(metadata["cypress_path"]),
    )
    if not isinstance(expected_fingerprint, str) or expected_fingerprint != actual_fingerprint:
        raise ConfigurationError(
            "Run configuration changed since creation; restore the original YAML/provider settings "
            "before resuming"
        )
    script_path = metadata.get("offline_script")
    scripts = None
    if isinstance(script_path, str):
        resolved_script = Path(script_path).resolve(strict=True)
        expected_script_hash = metadata.get("offline_script_sha256")
        if not isinstance(expected_script_hash, str) or sha256_file(resolved_script) != expected_script_hash:
            raise ConfigurationError(
                "Offline script changed since run creation; restore its original bytes before resuming"
            )
        scripts = load_scripted_outputs(resolved_script)
    session = create_session(
        config=config,
        workspace=Path(metadata["workspace_path"]),
        backend=Path(metadata["backend_path"]),
        cypress=Path(metadata["cypress_path"]),
        task_path=Path(metadata["task_path"]) if metadata.get("task_path") else None,
        lab_schema_path=(Path(metadata["lab_schema_path"]) if metadata.get("lab_schema_path") else None),
        skills_path=Path(metadata["skills_path"]) if metadata.get("skills_path") else None,
        run_id=run_id,
        provider_mode=provider_mode,
        scripted_outputs=scripts,
        register=False,
        existing_run=True,
    )
    checkpoint = session.checkpoint_state()
    validate_run_identity(run_id, run_dir=session.run_dir, state=checkpoint["values"], metadata=metadata)
    return session, registry, metadata


def _resolve_layout(workspace: Path, backend: Path | None, cypress: Path | None) -> tuple[Path, Path, Path]:
    reject_sensitive_path(workspace)
    root = workspace.resolve(strict=True)
    reject_sensitive_path(root)
    backend_root = (
        _resolve_optional(root, backend)
        if backend
        else _discover_one(root, ("backend", "api", "server"), "backend")
    )
    if cypress:
        cypress_root = _resolve_optional(root, cypress)
    elif (root / "cypress" / "package.json").is_file():
        cypress_root = root / "cypress"
    elif (root / "package.json").is_file() and (root / "cypress").is_dir():
        cypress_root = root
    else:
        cypress_root = _discover_one(root, ("tests-api", "qa", "e2e"), "Cypress project")
    assert backend_root is not None and cypress_root is not None
    return root, backend_root, cypress_root


def _discover_one(root: Path, names: tuple[str, ...], label: str) -> Path:
    candidates = [root / name for name in names if (root / name).is_dir()]
    if len(candidates) != 1:
        raise ConfigurationError(
            f"Could not uniquely discover {label} inside the workspace; pass its explicit option"
        )
    return candidates[0].resolve(strict=True)


def _resolve_optional(workspace: Path, path: Path | None) -> Path | None:
    if path is None:
        return None
    reject_sensitive_path(path)
    candidate = path if path.is_absolute() else workspace / path
    reject_sensitive_path(candidate)
    resolved = candidate.resolve(strict=True)
    reject_sensitive_path(resolved)
    return resolved


def _profile(value: str) -> ProfileName:
    normalized = value.upper()
    if normalized not in {"C2", "C3"}:
        raise ConfigurationError("Profile must be C2 or C3")
    return cast(ProfileName, normalized)


def _provider_mode(value: str) -> ProviderMode:
    normalized = value.lower()
    if normalized not in {"balanced", "benchmark"}:
        raise ConfigurationError("Provider mode must be balanced or benchmark")
    return cast(ProviderMode, normalized)


def _git_ignored(root: Path, relative: str) -> bool:
    git = shutil.which("git")
    if git is None:
        return False
    completed = subprocess.run(  # noqa: S603
        [git, "check-ignore", "-q", "--", relative],
        cwd=root,
        capture_output=True,
        check=False,
        shell=False,
    )
    return completed.returncode == 0


def _restrict_env_permissions(path: Path) -> None:
    with suppress(OSError):
        path.chmod(0o600)
    if os.name == "nt":
        username = getpass.getuser()
        icacls = shutil.which("icacls")
        if icacls is None:
            return
        subprocess.run(  # noqa: S603
            [icacls, str(path), "/inheritance:r", "/grant:r", f"{username}:(F)"],
            capture_output=True,
            check=False,
            shell=False,
        )


def main() -> None:
    app()


if __name__ == "__main__":
    main()
