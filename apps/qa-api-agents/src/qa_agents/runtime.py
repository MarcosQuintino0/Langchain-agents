"""Run preparation, role-bound tools, model setup, checkpoints, and resume."""

from __future__ import annotations

import json
import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, cast
from uuid import uuid4

from langchain_core.callbacks import BaseCallbackHandler
from langgraph.checkpoint.sqlite import SqliteSaver
from langgraph.types import Command

from qa_agents.agents.base import ToolProvider
from qa_agents.artifacts import (
    ArtifactStore,
    RunRegistry,
    SkillSnapshotManager,
    canonical_json,
    serialize_ref,
    sha256_bytes,
    sha256_file,
)
from qa_agents.config import AppConfig, ProviderMode, RoleName
from qa_agents.exceptions import ConfigurationError
from qa_agents.graph import GraphServices, build_graph
from qa_agents.lab_contracts import (
    LabSchemaKind,
    export_lab_usage,
    lab_json,
    locate_lab_schema,
)
from qa_agents.models import AgentInvoker, ModelFactory, OpenRouterConfig
from qa_agents.nodes.execution import LocalSuiteExecutor, SuiteExecutor
from qa_agents.nodes.inventory import (
    build_discovery_queue,
    build_planning_queue,
    inventory_from_discovery,
    inventory_sha256,
    shard_task_sha256,
)
from qa_agents.nodes.preflight import execution_target_fingerprint
from qa_agents.observability import (
    LangSmithAdapter,
    LangSmithSettings,
    LocalTraceCallbackHandler,
    LocalTraceWriter,
)
from qa_agents.path_safety import reject_sensitive_path
from qa_agents.run_identity import validate_run_id, validate_run_identity
from qa_agents.schemas.base import ArtifactRef
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.sharding import (
    DiscoveryShardResult,
    DiscoveryShardTask,
    EndpointInventory,
    PlanningShardResult,
    PlanningShardTask,
)
from qa_agents.schemas.work_units import PlanningResult, WorkUnit
from qa_agents.state import QaRunState
from qa_agents.tools import ToolContext, build_role_tools
from qa_agents.tools.filesystem import PathBoundary, is_within, paths_overlap
from qa_agents.tools.security import secure_tree_hash, secure_tree_inventory

ROLES: tuple[RoleName, ...] = (
    "discovery",
    "planner",
    "builder",
    "execution_analyst",
    "auditor",
    "repairer",
)


def runtime_config_fingerprint(
    config: AppConfig,
    provider_mode: ProviderMode,
    *,
    cypress_path: Path | None = None,
) -> str:
    """Hash every reproducibility-relevant setting while excluding credentials."""

    public = {
        "profile_name": config.profile_name,
        "profile": config.profile.model_dump(mode="json"),
        "models": config.models.model_dump(mode="json"),
        "limits": config.limits.model_dump(mode="json"),
        "policy_map": config.policy_map,
        "provider_mode": provider_mode,
        "execution_target": (
            execution_target_fingerprint(cypress_path)
            if cypress_path is not None
            else sha256_bytes(os.getenv("CYPRESS_BASE_URL", "").strip().encode())
        ),
        "openrouter": {
            "api_base": config.openrouter.api_base,
            "app_title": config.openrouter.app_title,
            "app_url": config.openrouter.app_url,
            "provider_only": config.openrouter.provider_only,
            "provider_sort": config.openrouter.provider_sort,
            "require_parameters": config.openrouter.require_parameters,
            "data_collection": config.openrouter.data_collection,
            "zdr": config.openrouter.zdr,
        },
    }
    return sha256_bytes(canonical_json(public))


class BoundToolProvider(ToolProvider):
    """Build a fresh exact allowlist from the state visible to one node."""

    def __init__(self, state: Mapping[str, Any], config: AppConfig) -> None:
        self.state = dict(state)
        self.config = config

    def tools_for(self, role: str) -> list[Any]:
        if role not in ROLES:
            raise ConfigurationError(f"Unknown agent role: {role}")
        run_dir = Path(self.state["run_dir"])
        store = ArtifactStore(run_dir)
        refs: dict[str, str | ArtifactRef] = {
            key.removesuffix("_ref"): value
            for key, value in self.state.items()
            if key.endswith("_ref") and isinstance(value, str)
        }
        refs.update(
            {
                key: value
                for key, value in self.state.items()
                if key.endswith("_ref") and isinstance(value, str)
            }
        )
        unit = WorkUnit.model_validate(self.state["work_unit"]) if "work_unit" in self.state else None
        if unit is not None:
            owned_paths = tuple(unit.owned_paths)
            assigned = tuple(unit.assigned_source_paths)
            owner_id = unit.work_unit_id
        elif role == "builder":
            owned_paths = tuple(self.state.get("foundation_owned_paths", []))
            assigned = ()
            owner_id = "foundation"
        else:
            owned_paths = ()
            assigned = ()
            owner_id = role
        findings = {
            finding_id: ApprovedFinding.model_validate(value)
            for finding_id, value in self.state.get("approved_findings_context", {}).items()
        }
        ownership = {owner: tuple(paths) for owner, paths in self.state.get("owned_paths", {}).items()}
        context = ToolContext(
            workspace_path=Path(self.state["workspace_path"]),
            backend_path=Path(self.state["backend_path"]),
            cypress_path=Path(self.state["cypress_path"]),
            skill_snapshot_path=Path(self.state["skill_snapshot_path"]),
            run_dir=run_dir,
            limits=self.config.limits,
            task_path=Path(self.state["task_path"]) if self.state.get("task_path") else None,
            artifact_store=store,
            artifact_refs=refs,
            owner_id=owner_id,
            owned_paths=owned_paths,
            ownership=ownership,
            assigned_source_paths=assigned,
            work_unit=unit,
            approved_findings=findings,
            expected_backend_hash=self.state.get("backend_hash"),
            manifest_baseline=self.state.get("manifest_baseline"),
        )
        return build_role_tools(role, context)


@dataclass
class RunSession:
    config: AppConfig
    initial_state: QaRunState
    services: GraphServices
    trace_writer: LocalTraceWriter
    runtime_fingerprint: str

    @property
    def run_id(self) -> str:
        return self.initial_state["run_id"]

    @property
    def run_dir(self) -> Path:
        return Path(self.initial_state["run_dir"])

    @property
    def checkpoint_path(self) -> Path:
        return self.run_dir / "checkpoints.sqlite"

    @property
    def graph_config(self) -> dict[str, Any]:
        return {
            "configurable": {"thread_id": self.run_id},
            "recursion_limit": self.config.limits.max_graph_steps,
        }

    def invoke(self, value: QaRunState | Command[Any] | None = None) -> dict[str, Any]:
        current_fingerprint = runtime_config_fingerprint(
            self.config,
            cast(ProviderMode, self.initial_state["provider_mode"]),
            cypress_path=Path(self.initial_state["cypress_path"]),
        )
        if isinstance(value, Command) and current_fingerprint != self.runtime_fingerprint:
            raise ConfigurationError(
                "Execution target or run configuration changed after the checkpoint; start a new run"
            )
        os.environ.setdefault("LANGGRAPH_STRICT_MSGPACK", "true")
        graph_input: QaRunState | Command[Any] = value if value is not None else self.initial_state
        with SqliteSaver.from_conn_string(str(self.checkpoint_path)) as checkpointer:
            graph = build_graph(self.services, checkpointer=checkpointer)
            result = graph.invoke(graph_input, config=self.graph_config)
        self.runtime_fingerprint = runtime_config_fingerprint(
            self.config,
            cast(ProviderMode, self.initial_state["provider_mode"]),
            cypress_path=Path(self.initial_state["cypress_path"]),
        )
        return cast(dict[str, Any], result)

    def resume(self, response: Mapping[str, Any] | str) -> dict[str, Any]:
        return self.invoke(Command(resume=dict(response) if isinstance(response, Mapping) else response))

    def checkpoint_state(self) -> dict[str, Any]:
        with SqliteSaver.from_conn_string(str(self.checkpoint_path)) as checkpointer:
            graph = build_graph(self.services, checkpointer=checkpointer)
            snapshot = graph.get_state(self.graph_config)
        return {
            "values": dict(snapshot.values),
            "next": list(snapshot.next),
            "metadata": dict(snapshot.metadata),
            "created_at": snapshot.created_at,
        }

    def finalize_observability(
        self,
        state: Mapping[str, Any],
        *,
        export_public_usage: bool = True,
    ) -> dict[str, Path]:
        targets_implemented: int | None = None
        store = ArtifactStore(self.run_dir)
        if state.get("coverage_plan_ref"):
            plan = store.read_json(cast(str, state["coverage_plan_ref"]))
            planned_ids = {
                target.get("target_id")
                for endpoint in plan.get("endpoints", [])
                for target in endpoint.get("targets", [])
                if target.get("status") in {"planned", "coberta"}
            }
            implemented_ids: set[str] = set()
            for item in state.get("builder_results", []):
                if not isinstance(item, Mapping) or not isinstance(item.get("artifact_ref"), str):
                    continue
                result = store.read_json(cast(str, item["artifact_ref"]))
                if result.get("success"):
                    implemented_ids.update(str(value) for value in result.get("implemented_target_ids", []))
            targets_implemented = len(planned_ids.intersection(implemented_ids))
        paths = self.trace_writer.finalize(
            status=str(state.get("status")) if state.get("status") else None,
            targets_implemented=targets_implemented,
            # Agent audit is not the laboratory's private approval signal.
            targets_approved=None,
        )
        if not export_public_usage:
            return paths
        workspace = Path(self.initial_state["workspace_path"])
        task_value = self.initial_state.get("task_path")
        task_path = Path(task_value) if task_value else None
        usage_blocked = any(
            isinstance(item, Mapping) and item.get("code") == "LAB-USAGE-INVALID"
            for item in state.get("blockers", [])
        )
        if usage_blocked:
            return paths
        usage_schema = locate_lab_schema(
            LabSchemaKind.USAGE,
            workspace=workspace,
            task_path=task_path,
            explicit=(
                Path(str(self.initial_state["lab_schema_path"]))
                if self.initial_state.get("lab_schema_path")
                else None
            ),
        )
        if usage_schema is not None:
            events = list(self.trace_writer.events)
            records = [event.usage for event in events if event.usage is not None]
            exported = export_lab_usage(
                run_id=self.run_id,
                run_dir=self.run_dir,
                records=records,
                trace_events=events,
                workspace=workspace,
                task_path=task_path,
                explicit_schema=(
                    Path(str(self.initial_state["lab_schema_path"]))
                    if self.initial_state.get("lab_schema_path")
                    else None
                ),
            )
            ArtifactStore(self.run_dir).write_json(
                "graph",
                "lab-usage.json",
                lab_json(exported.usage),
            )
            paths["lab_usage"] = exported.path
        return paths


def create_session(
    *,
    config: AppConfig,
    workspace: Path,
    backend: Path,
    cypress: Path,
    task_path: Path | None = None,
    lab_schema_path: Path | None = None,
    skills_path: Path | None = None,
    run_id: str | None = None,
    condition: str = "run",
    provider_mode: ProviderMode = "balanced",
    scripted_outputs: Mapping[str, Sequence[Any]] | None = None,
    suite_executor: SuiteExecutor | None = None,
    register: bool = True,
    existing_run: bool = False,
) -> RunSession:
    identifier = validate_run_id(run_id or str(uuid4()))
    workspace_real = _public_path(workspace, "workspace", directory=True)
    backend_real = _public_path(backend, "backend", directory=True)
    cypress_real = _public_path(cypress, "Cypress project", directory=True)
    if not is_within(workspace_real, cypress_real):
        raise ConfigurationError("Cypress project must be inside the public workspace")
    if paths_overlap(backend_real, cypress_real):
        raise ConfigurationError("Backend and writable Cypress roots must not overlap")
    resolved_task = _public_path(task_path, "task") if task_path is not None else None
    resolved_lab_schema = _public_path(lab_schema_path, "lab schema") if lab_schema_path is not None else None
    resolved_skills = _public_path(skills_path, "skills", directory=True) if skills_path is not None else None
    run_relative = f".agents/state/qa-api-agents/{identifier}"
    run_dir = PathBoundary(workspace_real).writable(run_relative, owned_paths=(run_relative,))
    if existing_run:
        if not run_dir.is_dir():
            raise ConfigurationError("Existing run directory is missing")
        validate_run_identity(identifier, run_dir=run_dir)
        if not (run_dir / "checkpoints.sqlite").is_file():
            raise ConfigurationError("Existing run checkpoint is missing")
    else:
        try:
            run_dir.mkdir(parents=True, exist_ok=False)
        except FileExistsError as error:
            raise ConfigurationError(f"Run already exists: {identifier}") from error
    baseline_path = run_dir / "artifacts" / "graph" / "cypress-baseline.json"
    if baseline_path.is_file():
        baseline_ref = ArtifactRef(
            path=baseline_path.relative_to(run_dir).as_posix(),
            sha256=sha256_file(baseline_path),
            creator="graph",
        )
    elif not existing_run:
        baseline_ref = ArtifactStore(run_dir).write_json(
            "graph",
            "cypress-baseline.json",
            secure_tree_inventory(cypress_real),
        )
    else:
        raise ConfigurationError("Existing run Cypress baseline is missing")
    fallback = config.project_root.parents[1] / "skills" if config.resource_override is not None else None
    snapshot_manager = SkillSnapshotManager(fallback)
    snapshot, skill_hash = snapshot_manager.create(workspace_real, run_dir, explicit=resolved_skills)
    backend_hash = secure_tree_hash(backend_real)
    normalized_scripts, offline_inventory, offline_backend_after = _normalize_scripted_shards(
        scripted_outputs, config
    )
    initial: QaRunState = {
        "run_id": identifier,
        "condition": condition,
        "profile": config.profile_name,
        "workspace_path": str(workspace_real),
        "backend_path": str(backend_real),
        "cypress_path": str(cypress_real),
        "task_path": str(resolved_task) if resolved_task else None,
        "lab_schema_path": str(resolved_lab_schema) if resolved_lab_schema else None,
        "skill_snapshot_path": str(snapshot),
        "skill_hash": skill_hash,
        "run_dir": str(run_dir),
        "backend_hash": backend_hash,
        "cypress_baseline_ref": serialize_ref(baseline_ref),
        "graphify_lock_hash": None,
        "graphify_evidence": {},
        "offline_discovery_backend_hash_after": offline_backend_after,
        "endpoint_inventory_ref": None,
        "discovery_queue_ref": None,
        "discovery_index_ref": None,
        "discovery_shard_refs": [],
        "discovery_cursor": 0,
        "discovery_shard_count": 0,
        "planning_queue_ref": None,
        "planning_index_ref": None,
        "planning_shard_refs": [],
        "planning_cursor": 0,
        "planning_shard_count": 0,
        "repair_round": 0,
        "max_repair_rounds": config.limits.max_repair_rounds,
        "status": "created",
        "blockers": [],
        "active_blockers": [],
        "builder_results": [],
        "events": [],
        "changed_files": [],
        "plan_change_requests": [],
        "approved_plan_change_requests": [],
        "implemented_plan_change_target_ids": [],
        "usage": {},
        "shard_usage": [],
        "owned_paths": {},
        "offline": normalized_scripts is not None,
        "provider_mode": provider_mode,
    }
    if offline_inventory is not None:
        inventory_ref = ArtifactStore(run_dir).write_json(
            "discovery",
            "endpoint-inventory.json",
            offline_inventory.model_dump(mode="json"),
        )
        initial["endpoint_inventory_ref"] = serialize_ref(inventory_ref)
    writer = LocalTraceWriter(run_dir, identifier)
    callbacks_by_role: dict[str, Sequence[BaseCallbackHandler]] = {
        role: [
            LocalTraceCallbackHandler(
                writer,
                agent_role=role,
                requested_model=config.role(role).model,
                reasoning_effort=config.role(role).reasoning,
                phase=role,
            )
        ]
        for role in ROLES
    }
    openrouter = None if normalized_scripts is not None else _openrouter_configs(config, provider_mode)
    factory = ModelFactory(
        openrouter_by_role=openrouter,
        scripted_outputs_by_role=normalized_scripts,
        callbacks_by_role=callbacks_by_role,
        format_repair_attempts=config.models.structured_output.format_repair_attempts,
        scripted_offsets={
            role: sum(
                1 for event in writer.events if event.event_type == "llm_start" and event.agent_role == role
            )
            for role in ROLES
        },
    )
    services = GraphServices(
        config=config,
        invoker=AgentInvoker(factory),
        tool_provider_factory=lambda state: BoundToolProvider(state, config),
        suite_executor=suite_executor or LocalSuiteExecutor(config.limits),
        snapshot_manager=snapshot_manager,
        trace_writer=writer,
        explicit_skills=resolved_skills,
        langsmith=LangSmithAdapter(
            LangSmithSettings(
                enabled=config.openrouter.langsmith_tracing,
                api_key=config.openrouter.langsmith_api_key,
                project=config.openrouter.langsmith_project,
                endpoint=config.openrouter.langsmith_endpoint,
            )
        ),
    )
    if register:
        RunRegistry(config.state_root, state_home=True).register(
            identifier,
            {
                "workspace_path": str(workspace_real),
                "run_id": identifier,
                "backend_path": str(backend_real),
                "cypress_path": str(cypress_real),
                "task_path": str(resolved_task) if resolved_task else None,
                "lab_schema_path": str(resolved_lab_schema) if resolved_lab_schema else None,
                "skills_path": str(resolved_skills) if resolved_skills else None,
                "run_dir": str(run_dir),
                "profile": config.profile_name,
                "provider_mode": provider_mode,
                "offline": normalized_scripts is not None,
                "config_fingerprint": runtime_config_fingerprint(
                    config, provider_mode, cypress_path=cypress_real
                ),
                "status": "created",
            },
        )
    return RunSession(
        config=config,
        initial_state=initial,
        services=services,
        trace_writer=writer,
        runtime_fingerprint=runtime_config_fingerprint(config, provider_mode, cypress_path=cypress_real),
    )


def load_scripted_outputs(path: Path) -> dict[str, list[Any]]:
    reject_sensitive_path(path)
    try:
        resolved = path.resolve(strict=True)
        reject_sensitive_path(resolved)
        value = json.loads(resolved.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ConfigurationError(f"Invalid offline script: {error}") from error
    if not isinstance(value, dict):
        raise ConfigurationError("Offline script root must be an object keyed by role")
    result: dict[str, list[Any]] = {}
    for role, outputs in value.items():
        if role not in ROLES or not isinstance(outputs, list) or not outputs:
            raise ConfigurationError(f"Offline script role {role!r} requires a non-empty response list")
        result[role] = outputs
    return result


def _model_payload(value: Any) -> Any:
    dump = getattr(value, "model_dump", None)
    return dump(mode="json") if callable(dump) else value


def _normalize_scripted_shards(
    scripted_outputs: Mapping[str, Sequence[Any]] | None,
    config: AppConfig,
) -> tuple[dict[str, list[Any]] | None, EndpointInventory | None, str | None]:
    """Expand legacy full offline fixtures into the same bounded responses used online."""

    if scripted_outputs is None:
        return None, None, None
    normalized = {role: list(values) for role, values in scripted_outputs.items()}
    discovery_values = normalized.get("discovery", [])
    if not discovery_values:
        return normalized, None, None
    if any(
        isinstance(payload, Mapping) and payload.get("kind") == "discovery"
        for payload in (_model_payload(value) for value in discovery_values)
    ):
        return normalized, None, None
    discovery_candidates: list[tuple[int, DiscoveryReport]] = []
    for index, value in enumerate(discovery_values):
        try:
            discovery_candidates.append((index, DiscoveryReport.model_validate(_model_payload(value))))
        except (TypeError, ValueError):
            continue
    if len(discovery_candidates) != 1:
        return normalized, None, None
    discovery_index, discovery = discovery_candidates[0]
    inventory = inventory_from_discovery(discovery)
    limits = config.limits
    discovery_queue = build_discovery_queue(
        inventory,
        max_endpoints_per_shard=limits.max_discovery_endpoints_per_shard,
        context_window_tokens=limits.role_context_window_tokens.get(
            "discovery", limits.model_context_window_tokens
        ),
        max_output_tokens=min(
            limits.discovery_max_output_tokens,
            limits.role_max_output_tokens.get("discovery", limits.discovery_max_output_tokens),
        ),
        reasoning_reserve_tokens=limits.reasoning_output_reserve_tokens,
    )
    endpoints = {endpoint.endpoint_id: endpoint for endpoint in discovery.endpoints}
    digest = inventory_sha256(inventory)
    discovery_shards: list[DiscoveryShardResult] = []
    for raw_task in discovery_queue.tasks:
        if not isinstance(raw_task, DiscoveryShardTask):
            raise ConfigurationError("Offline discovery queue contains an invalid task")
        member_ids = {item.endpoint_id for item in raw_task.endpoints}
        shared_handlers = []
        for handler in discovery.shared_handlers:
            members = sorted(member_ids.intersection(handler.endpoints))
            if members:
                shared_handlers.append(handler.model_copy(update={"endpoints": members}))
        discovery_shards.append(
            DiscoveryShardResult(
                shard_id=raw_task.shard_id,
                task_sha256=shard_task_sha256(raw_task),
                inventory_sha256=digest,
                endpoints=[endpoints[item.endpoint_id] for item in raw_task.endpoints],
                shared_handlers=shared_handlers,
                uncertainties=discovery.uncertainties if raw_task.ordinal == 0 else [],
            )
        )
    expanded_discovery_shards = (
        [discovery_shards[0], *discovery_shards] if discovery_index > 0 else discovery_shards
    )
    normalized["discovery"] = [
        *discovery_values[:discovery_index],
        *expanded_discovery_shards,
        *discovery_values[discovery_index + 1 :],
    ]

    planner_values = normalized.get("planner", [])
    planner_is_sharded = any(
        isinstance(payload, Mapping) and payload.get("kind") == "planning"
        for payload in (_model_payload(value) for value in planner_values)
    )
    if planner_values and not planner_is_sharded:
        planning_candidates: list[tuple[int, PlanningResult]] = []
        for index, value in enumerate(planner_values):
            try:
                planning_candidates.append((index, PlanningResult.model_validate(_model_payload(value))))
            except (TypeError, ValueError):
                continue
        if len(planning_candidates) != 1:
            return normalized, inventory, discovery.backend_hash_after
        planning_index, planning = planning_candidates[0]
        planning_queue = build_planning_queue(
            discovery,
            context_window_tokens=limits.role_context_window_tokens.get(
                "planner", limits.model_context_window_tokens
            ),
            max_output_tokens=min(
                limits.planner_max_output_tokens,
                limits.role_max_output_tokens.get("planner", limits.planner_max_output_tokens),
            ),
            reasoning_reserve_tokens=limits.reasoning_output_reserve_tokens,
        )
        endpoint_plans = {endpoint.endpoint_id: endpoint for endpoint in planning.coverage_plan.endpoints}
        discoveries = {endpoint.endpoint_id: endpoint for endpoint in discovery.endpoints}
        planner_shards: list[PlanningShardResult] = []
        for raw_task in planning_queue.tasks:
            if not isinstance(raw_task, PlanningShardTask):
                raise ConfigurationError("Offline planning queue contains an invalid task")
            discovered = discoveries[raw_task.endpoint_id]
            manifest = planning.manifests[raw_task.resource]
            expected = f"{discovered.method} {discovered.route}"
            manifest_endpoint = next(
                (item for item in manifest.endpoints if item.endpoint == expected),
                None,
            )
            if manifest_endpoint is None:
                raise ConfigurationError(
                    f"Legacy planner manifest is missing endpoint {raw_task.endpoint_id}"
                )
            planner_shards.append(
                PlanningShardResult(
                    shard_id=raw_task.shard_id,
                    task_sha256=shard_task_sha256(raw_task),
                    discovery_sha256=planning_queue.input_sha256,
                    endpoint=endpoint_plans[raw_task.endpoint_id],
                    manifest_endpoint=manifest_endpoint,
                    handler_proposals=(
                        planning.coverage_plan.handler_proposals if raw_task.ordinal == 0 else []
                    ),
                )
            )
        normalized["planner"] = [
            *planner_values[:planning_index],
            *planner_shards,
            *planner_values[planning_index + 1 :],
        ]
    return normalized, inventory, discovery.backend_hash_after


def _public_path(path: Path, label: str, *, directory: bool = False) -> Path:
    """Reject private names before resolution, then validate the resolved public path."""

    reject_sensitive_path(path)
    try:
        resolved = path.resolve(strict=True)
    except FileNotFoundError as error:
        raise ConfigurationError(f"{label} does not exist") from error
    reject_sensitive_path(resolved)
    if directory and not resolved.is_dir():
        raise ConfigurationError(f"{label} must be a directory")
    return resolved


def _openrouter_configs(config: AppConfig, mode: ProviderMode) -> dict[str, OpenRouterConfig]:
    result: dict[str, OpenRouterConfig] = {}
    for role in ROLES:
        role_config = config.role(role)
        result[role] = OpenRouterConfig(
            model=role_config.model,
            api_key=config.openrouter.credential,
            base_url=config.openrouter.api_base,
            mode=mode,
            reasoning_effort=role_config.reasoning,
            temperature=config.models.temperature,
            max_tokens=min(
                config.models.max_tokens,
                config.limits.role_max_output_tokens.get(role, config.models.max_tokens),
                (
                    config.limits.discovery_max_output_tokens
                    if role == "discovery"
                    else config.limits.planner_max_output_tokens
                    if role == "planner"
                    else config.models.max_tokens
                ),
            ),
            max_retries=config.models.max_retries,
            timeout_ms=config.limits.llm_timeout_seconds * 1000,
            app_title=config.openrouter.app_title,
            app_url=config.openrouter.app_url or None,
            provider_only=tuple(config.openrouter.provider_only or config.models.provider.only),
            provider_sort=config.openrouter.provider_sort or config.models.provider.sort,
            require_parameters=config.openrouter.require_parameters,
            data_collection=config.openrouter.data_collection,
            zdr=config.openrouter.zdr,
        )
    return result
