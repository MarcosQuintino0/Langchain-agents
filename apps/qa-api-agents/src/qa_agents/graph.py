"""Deterministic LangGraph topology for the complete qa-api workflow."""

from __future__ import annotations

import functools
import shutil
import subprocess
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from decimal import Decimal
from pathlib import Path
from typing import Any, cast

from langgraph.graph import END, START, StateGraph
from langgraph.types import interrupt
from pydantic import BaseModel, ValidationError

from qa_agents.agents import (
    AuditorAgent,
    BuilderAgent,
    DiscoveryAgent,
    DiscoveryShardAgent,
    ExecutionAnalystAgent,
    PlannerAgent,
    PlannerShardAgent,
    RepairerAgent,
)
from qa_agents.agents.base import RoleAgent, ToolProvider
from qa_agents.artifacts import (
    ArtifactStore,
    SkillSnapshotManager,
    canonical_json,
    serialize_ref,
    sha256_bytes,
)
from qa_agents.config import AppConfig
from qa_agents.exceptions import (
    ArtifactError,
    ProviderCapabilityError,
    QaAgentsError,
    SecurityViolation,
)
from qa_agents.logging import sanitize_text
from qa_agents.models.factory import AgentInvoker
from qa_agents.models.usage import aggregate_usage
from qa_agents.nodes.execution import SuiteExecutor
from qa_agents.nodes.gates import (
    choose_decision,
    confirmed_product_defect,
    discovery_gate,
    manifest_gate,
    merge_gate,
    structural_gate,
)
from qa_agents.nodes.inventory import (
    build_discovery_queue,
    build_endpoint_inventory,
    build_planning_queue,
    reduce_discovery_shards,
    reduce_planning_shards,
    shard_task_sha256,
)
from qa_agents.nodes.preflight import (
    execution_target_fingerprint,
    execution_target_issue,
    run_preflight,
)
from qa_agents.nodes.reporting import (
    create_final_report,
    maybe_create_lab_submission,
    maybe_create_lab_usage,
)
from qa_agents.nodes.routing import (
    after_auditor,
    after_decision,
    after_discovery,
    after_discovery_shard,
    after_endpoint_inventory,
    after_execution_analyst,
    after_foundation,
    after_human,
    after_manifest,
    after_merge,
    after_planning_shard,
    after_preflight,
    after_prepare_planning,
    after_reduce_planning,
    after_repair,
    after_structural,
    pending_approved_plan_change_requests,
    unapproved_plan_change_requests,
)
from qa_agents.nodes.sharding import dispatch_resource_builders
from qa_agents.nodes.validation import (
    api_root,
    apply_builder_result,
    apply_repair_patches,
    materialize_planning,
    validate_repair_patches,
)
from qa_agents.observability import LangSmithAdapter, LocalTraceWriter
from qa_agents.policies import PolicyLoader
from qa_agents.resources import resource as package_resource
from qa_agents.schemas.audit import AuditReport, FindingType
from qa_agents.schemas.base import ArtifactRef
from qa_agents.schemas.coverage import CoveragePlan, TargetStatus
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.execution import (
    CommandResult,
    CypressExecutionReport,
    ExecutionAnalysis,
    StaticValidationReport,
)
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.sharding import (
    DiscoveryShardResult,
    DiscoveryShardTask,
    EndpointInventory,
    PlanningShardResult,
    PlanningShardTask,
    ShardCompletion,
    ShardIndex,
    ShardQueue,
    ShardUsage,
)
from qa_agents.schemas.work_units import (
    BuilderResult,
    PlanChangeApproval,
    PlanChangeRequest,
    WorkUnits,
)
from qa_agents.state import QaRunState, merge_usage
from qa_agents.tools.commands import CommandRunner
from qa_agents.tools.filesystem import PathBoundary, path_is_owned
from qa_agents.tools.filesystem import manifest_hashes as capture_manifest_hashes
from qa_agents.tools.graphify import GraphifyService
from qa_agents.tools.security import secure_tree_hash


@dataclass(frozen=True)
class GraphServices:
    config: AppConfig
    invoker: AgentInvoker
    tool_provider_factory: Callable[[dict[str, Any]], ToolProvider]
    suite_executor: SuiteExecutor
    snapshot_manager: SkillSnapshotManager
    langsmith: LangSmithAdapter
    trace_writer: LocalTraceWriter
    explicit_skills: Path | None = None


class GraphNodes:
    def __init__(self, services: GraphServices) -> None:
        self.services = services

    def preflight(self, state: QaRunState) -> dict[str, Any]:
        update, issue = run_preflight(
            dict(state),
            snapshot_manager=self.services.snapshot_manager,
            explicit_skills=self.services.explicit_skills,
        )
        if issue is None and self._budget_exhausted(state.get("usage", {})):
            update.update({"status": "budget_exhausted", "decision": "budget_exhausted"})
        if (
            issue is None
            and update.get("decision") != "budget_exhausted"
            and not state.get("offline", False)
            and self.services.config.openrouter.credential is None
        ):
            issue = {
                "kind": "missing_openrouter_credential",
                "message": (
                    "OPENROUTER_API_KEY is required for an online run; configure it locally, "
                    "then resume with continue_after_configuration"
                ),
                "allowed_actions": ["continue_after_configuration", "stop"],
            }
        if issue is not None:
            response = interrupt(issue)
            action = _human_action(response)
            credential_ready = (
                issue.get("kind") == "missing_openrouter_credential"
                and action == "continue_after_configuration"
                and self.services.config.openrouter.credential is not None
            )
            production_confirmed = (
                issue.get("kind")
                in {
                    "possible_production",
                    "execution_target_unknown",
                }
                and action == "confirm_non_production"
            )
            if credential_ready or production_confirmed:
                update["status"] = "preflight_ready"
                update["human_response"] = cast(dict[str, Any], response)
                if production_confirmed:
                    update["execution_target_confirmed_fingerprint"] = update["execution_target_fingerprint"]
            else:
                update["status"] = "preflight_rejected"
                update["blockers"] = [{"code": "PREFLIGHT", **issue}]
        self._events(state).append_event({"phase": "preflight", "status": update["status"]})
        return update

    def endpoint_inventory(self, state: QaRunState) -> dict[str, Any]:
        """Prepare Graphify once and build the complete inventory without an LLM."""

        graphify_evidence = self._prepare_graphify(state)
        inventory = (
            self._load(state, "endpoint_inventory_ref", EndpointInventory)
            if state.get("endpoint_inventory_ref")
            else build_endpoint_inventory(
                Path(state["backend_path"]),
                contract_paths=self._public_contract_paths(state),
            )
        )
        if inventory.backend_sha256 != state["backend_hash"]:
            raise ArtifactError("Deterministic endpoint inventory observed backend drift")
        limits = self.services.config.limits
        queue = build_discovery_queue(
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
        store = self._store(state)
        inventory_ref = store.write_json(
            "discovery",
            "endpoint-inventory.json",
            inventory.model_dump(mode="json"),
        )
        queue_ref = store.write_json(
            "discovery",
            "discovery-queue.json",
            queue.model_dump(mode="json"),
        )
        update: dict[str, Any] = {
            "endpoint_inventory_ref": serialize_ref(inventory_ref),
            "discovery_queue_ref": serialize_ref(queue_ref),
            "discovery_index_ref": None,
            "discovery_shard_refs": [],
            "discovery_cursor": 0,
            "discovery_shard_count": len(queue.tasks),
            "graphify_lock_hash": graphify_evidence.get("lock_sha256"),
            "graphify_evidence": graphify_evidence,
            "status": "discovery_queued",
            "events": [
                {
                    "phase": "endpoint_inventory",
                    "status": "completed",
                    "endpoints": len(inventory.endpoints),
                    "shards": len(queue.tasks),
                }
            ],
        }
        self._events(state).append_event(update["events"][0])
        return update

    def discovery_shard_agent(self, state: QaRunState) -> dict[str, Any]:
        queue = self._load(state, "discovery_queue_ref", ShardQueue)
        cursor = state.get("discovery_cursor", 0)
        if cursor >= len(queue.tasks):
            return {"status": "discovery_shards_complete"}
        if self._budget_exhausted(state.get("usage", {})):
            return {"status": "budget_exhausted", "decision": "budget_exhausted"}
        task = queue.tasks[cursor]
        if not isinstance(task, DiscoveryShardTask):
            raise ArtifactError("Discovery queue contains a planning task")
        calls_before, tools_before = self._trace_counts()
        agent = self._agent(DiscoveryShardAgent, state)
        result = agent.invoke(
            {
                "run_id": state["run_id"],
                "shard": task.model_dump(mode="json"),
                "task_sha256": shard_task_sha256(task),
                "backend_path": state["backend_path"],
                "workspace_path": state["workspace_path"],
                "graphify_lock_hash": state.get("graphify_lock_hash"),
                "scope_rule": "Return facts only for the endpoints in this shard; never enumerate others.",
            }
        )
        reference = self._store(state).write_versioned_json(
            "discovery",
            "discovery-shard.json",
            cursor + 1,
            result.model_dump(mode="json"),
        )
        usage_delta = self._usage_delta(state)
        calls_after, tools_after = self._trace_counts()
        model_calls = calls_after - calls_before
        tool_calls = tools_after - tools_before
        over_shard_budget = (
            model_calls > self.services.config.limits.max_model_calls_per_shard
            or tool_calls > self.services.config.limits.max_tool_calls_per_shard
        )
        exhausted = self._budget_exhausted(merge_usage(state.get("usage"), usage_delta))
        index_ref = self._append_shard_index(
            state=state,
            queue=queue,
            task=task,
            result_ref=reference,
            cursor=cursor,
            usage_delta=usage_delta,
            model_calls=model_calls,
            tool_calls=tool_calls,
        )
        return {
            "discovery_shard_refs": [*state.get("discovery_shard_refs", []), serialize_ref(reference)],
            "discovery_index_ref": index_ref,
            "discovery_cursor": cursor + 1,
            "usage": usage_delta,
            "shard_usage": [
                {
                    "kind": "discovery",
                    "shard_id": task.shard_id,
                    "ordinal": cursor,
                    "model_calls": model_calls,
                    "tool_calls": tool_calls,
                    "usage": usage_delta,
                    "capacity": task.capacity.model_dump(mode="json"),
                }
            ],
            "status": "budget_exhausted" if exhausted or over_shard_budget else "discovery_shard_done",
            "decision": "budget_exhausted" if exhausted or over_shard_budget else None,
            "events": [
                {
                    "phase": "discovery_shard_agent",
                    "status": "completed",
                    "shard_id": task.shard_id,
                    "ordinal": cursor,
                }
            ],
        }

    def reduce_discovery(self, state: QaRunState) -> dict[str, Any]:
        inventory = self._load(state, "endpoint_inventory_ref", EndpointInventory)
        if not state.get("offline_discovery_backend_hash_after"):
            live_inventory = build_endpoint_inventory(
                Path(state["backend_path"]),
                contract_paths=self._public_contract_paths(state),
            )
            if live_inventory.sources_sha256 != inventory.sources_sha256:
                raise ArtifactError("Public contract or endpoint source evidence changed during discovery")
        queue = self._load(state, "discovery_queue_ref", ShardQueue)
        self._validate_shard_index(state, queue)
        results = [
            DiscoveryShardResult.model_validate(self._store(state).read_json(reference))
            for reference in state.get("discovery_shard_refs", [])
        ]
        evidence = state.get("graphify_evidence", {})
        offline_backend_after = state.get("offline_discovery_backend_hash_after")
        report = reduce_discovery_shards(
            inventory,
            queue,
            results,
            graphify_used=bool(evidence.get("used")),
            graphify_blocker=cast(str | None, evidence.get("blocker")),
            graphify_blocker_detail=cast(str | None, evidence.get("detail")),
            graphify_lock_hash=cast(str | None, evidence.get("lock_sha256")),
            current_backend_hash=secure_tree_hash(Path(state["backend_path"])),
        )
        if offline_backend_after:
            report = report.model_copy(update={"backend_hash_after": offline_backend_after})
        reference = self._store(state).write_json(
            "discovery",
            "discovery.json",
            report.model_dump(mode="json"),
        )
        return {
            "discovery_ref": serialize_ref(reference),
            "graphify_lock_hash": report.graphify_lock_hash,
            "status": "discovered",
            "events": [{"phase": "reduce_discovery", "status": "completed"}],
        }

    def prepare_planning(self, state: QaRunState) -> dict[str, Any]:
        discovery = self._load(state, "discovery_ref", DiscoveryReport)
        limits = self.services.config.limits
        queue = build_planning_queue(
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
        queue_ref = self._store(state).write_json(
            "planner",
            "planning-queue.json",
            queue.model_dump(mode="json"),
        )
        return {
            "planning_queue_ref": serialize_ref(queue_ref),
            "planning_index_ref": None,
            "planning_shard_refs": [],
            "planning_cursor": 0,
            "planning_shard_count": len(queue.tasks),
            "manifest_baseline": capture_manifest_hashes(Path(state["cypress_path"])),
            "status": "planning_queued",
            "events": [
                {
                    "phase": "prepare_planning",
                    "status": "completed",
                    "shards": len(queue.tasks),
                }
            ],
        }

    def planner_shard_agent(self, state: QaRunState) -> dict[str, Any]:
        queue = self._load(state, "planning_queue_ref", ShardQueue)
        cursor = state.get("planning_cursor", 0)
        if cursor >= len(queue.tasks):
            return {"status": "planning_shards_complete"}
        if self._budget_exhausted(state.get("usage", {})):
            return {"status": "budget_exhausted", "decision": "budget_exhausted"}
        task = queue.tasks[cursor]
        if not isinstance(task, PlanningShardTask):
            raise ArtifactError("Planning queue contains a discovery task")
        discovery = self._load(state, "discovery_ref", DiscoveryReport)
        endpoint = next(
            (item for item in discovery.endpoints if item.endpoint_id == task.endpoint_id),
            None,
        )
        if endpoint is None:
            raise ArtifactError(f"Planning shard endpoint is absent: {task.endpoint_id}")
        scoped_state = dict(state)
        scoped_state.pop("discovery_ref", None)
        calls_before, tools_before = self._trace_counts()
        agent = self._agent(PlannerShardAgent, cast(QaRunState, scoped_state))
        result = agent.invoke(
            {
                "run_id": state["run_id"],
                "shard": task.model_dump(mode="json"),
                "task_sha256": shard_task_sha256(task),
                "discovery_endpoint": endpoint.model_dump(mode="json"),
                "manifest_must_precede_specs": True,
                "scope_rule": "Plan only this endpoint; do not request the aggregate discovery artifact.",
            }
        )
        reference = self._store(state).write_versioned_json(
            "planner",
            "planning-shard.json",
            cursor + 1,
            result.model_dump(mode="json"),
        )
        usage_delta = self._usage_delta(state)
        calls_after, tools_after = self._trace_counts()
        model_calls = calls_after - calls_before
        tool_calls = tools_after - tools_before
        over_shard_budget = (
            model_calls > self.services.config.limits.max_model_calls_per_shard
            or tool_calls > self.services.config.limits.max_tool_calls_per_shard
        )
        exhausted = self._budget_exhausted(merge_usage(state.get("usage"), usage_delta))
        index_ref = self._append_shard_index(
            state=state,
            queue=queue,
            task=task,
            result_ref=reference,
            cursor=cursor,
            usage_delta=usage_delta,
            model_calls=model_calls,
            tool_calls=tool_calls,
        )
        return {
            "planning_shard_refs": [*state.get("planning_shard_refs", []), serialize_ref(reference)],
            "planning_index_ref": index_ref,
            "planning_cursor": cursor + 1,
            "usage": usage_delta,
            "shard_usage": [
                {
                    "kind": "planning",
                    "shard_id": task.shard_id,
                    "ordinal": cursor,
                    "model_calls": model_calls,
                    "tool_calls": tool_calls,
                    "usage": usage_delta,
                    "capacity": task.capacity.model_dump(mode="json"),
                }
            ],
            "status": "budget_exhausted" if exhausted or over_shard_budget else "planning_shard_done",
            "decision": "budget_exhausted" if exhausted or over_shard_budget else None,
            "events": [
                {
                    "phase": "planner_shard_agent",
                    "status": "completed",
                    "shard_id": task.shard_id,
                    "ordinal": cursor,
                }
            ],
        }

    def reduce_planning(self, state: QaRunState) -> dict[str, Any]:
        discovery = self._load(state, "discovery_ref", DiscoveryReport)
        queue = self._load(state, "planning_queue_ref", ShardQueue)
        self._validate_shard_index(state, queue)
        results = [
            PlanningShardResult.model_validate(self._store(state).read_json(reference))
            for reference in state.get("planning_shard_refs", [])
        ]
        result = reduce_planning_shards(
            discovery,
            queue,
            results,
            foundation_owned_paths=("cypress/support/api/generated.js",),
        )
        discovery_reference = ArtifactRef.model_validate_json(cast(str, state["discovery_ref"]))
        if result.coverage_plan.discovery_sha256 != discovery_reference.sha256:
            raise ArtifactError("Planning reducer does not reference the immutable discovery artifact")
        materialized = materialize_planning(
            result,
            store=self._store(state),
            workspace=Path(state["workspace_path"]),
            cypress_path=Path(state["cypress_path"]),
            backend_path=Path(state["backend_path"]),
            expected_backend_hash=state["backend_hash"],
            limits=self.services.config.limits,
            manifest_baseline=state.get("manifest_baseline", {}),
        )
        owners = {
            "foundation": result.work_units.foundation_owned_paths,
            **{unit.work_unit_id: unit.owned_paths for unit in result.work_units.units},
        }
        return {
            **materialized,
            "manifest_hashes": materialized["manifest_hashes"],
            "resources": sorted(result.manifests),
            "foundation_owned_paths": result.work_units.foundation_owned_paths,
            "owned_paths": owners,
            "status": "planned",
            "events": [{"phase": "reduce_planning", "status": "completed"}],
        }

    def discovery_agent(self, state: QaRunState) -> dict[str, Any]:
        graphify_evidence = self._prepare_graphify(state)
        agent = self._agent(DiscoveryAgent, state)
        report = agent.invoke(
            {
                "run_id": state["run_id"],
                "backend_path": state["backend_path"],
                "workspace_path": state["workspace_path"],
                "backend_hash": state["backend_hash"],
                "required_graphify_flow": "qa-reindex --check, then qa-reindex if required",
                "graphify_evidence": graphify_evidence,
            }
        )
        report = report.model_copy(
            update={
                "graphify_used": graphify_evidence["used"],
                "graphify_blocker": graphify_evidence.get("blocker"),
                "graphify_blocker_detail": graphify_evidence.get("detail"),
                "graphify_lock_hash": graphify_evidence.get("lock_sha256"),
            }
        )
        reference = self._store(state).write_json(
            "discovery", "discovery.json", report.model_dump(mode="json")
        )
        self._events(state).append_event({"phase": "discovery_agent", "status": "completed"})
        return {
            "discovery_ref": serialize_ref(reference),
            "graphify_lock_hash": report.graphify_lock_hash,
            "status": "discovered",
            "events": [{"phase": "discovery_agent", "status": "completed"}],
        }

    def discovery_gate(self, state: QaRunState) -> dict[str, Any]:
        report = self._load(state, "discovery_ref", DiscoveryReport)
        current_hash = secure_tree_hash(Path(state["backend_path"]))
        problems = discovery_gate(report, current_hash)
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        budget_exhausted = not problems and self._budget_exhausted(effective_usage)
        status = (
            "discovery_rejected"
            if problems
            else ("budget_exhausted" if budget_exhausted else "discovery_accepted")
        )
        self._events(state).append_event(
            {"phase": "discovery_gate", "status": status, "count": len(problems)}
        )
        return {
            "status": status,
            "active_blockers": problems,
            "blockers": problems,
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "events": [{"phase": "discovery_gate", "status": status, "count": len(problems)}],
        }

    def planner_agent(self, state: QaRunState) -> dict[str, Any]:
        manifest_baseline = capture_manifest_hashes(Path(state["cypress_path"]))
        agent = self._agent(PlannerAgent, state)
        result = agent.invoke(
            {
                "run_id": state["run_id"],
                "discovery_ref": state["discovery_ref"],
                "backend_path": state["backend_path"],
                "cypress_path": state["cypress_path"],
                "manifest_must_precede_specs": True,
            }
        )
        discovery_reference = ArtifactRef.model_validate_json(cast(str, state["discovery_ref"]))
        if result.coverage_plan.discovery_sha256 != discovery_reference.sha256:
            raise ArtifactError("Planner coverage plan does not reference the immutable discovery artifact")
        materialized = materialize_planning(
            result,
            store=self._store(state),
            workspace=Path(state["workspace_path"]),
            cypress_path=Path(state["cypress_path"]),
            backend_path=Path(state["backend_path"]),
            expected_backend_hash=state["backend_hash"],
            limits=self.services.config.limits,
            manifest_baseline=manifest_baseline,
        )
        owners = {
            "foundation": result.work_units.foundation_owned_paths,
            **{unit.work_unit_id: unit.owned_paths for unit in result.work_units.units},
        }
        self._events(state).append_event({"phase": "planner_agent", "status": "completed"})
        return {
            **materialized,
            "manifest_hashes": materialized["manifest_hashes"],
            "resources": sorted(result.manifests),
            "foundation_owned_paths": result.work_units.foundation_owned_paths,
            "owned_paths": owners,
            "status": "planned",
            "events": [{"phase": "planner_agent", "status": "completed"}],
        }

    def manifest_gate(self, state: QaRunState) -> dict[str, Any]:
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        work_units = self._load(state, "work_units_ref", WorkUnits)
        discovery = self._load(state, "discovery_ref", DiscoveryReport)
        index = self._load_json(state, "manifest_index_ref")
        paths = {resource: Path(path) for resource, path in index["manifest_paths"].items()}
        first_specs: dict[str, float] = {}
        for resource, path in paths.items():
            if index["previous_hashes"].get(resource) is not None:
                continue
            specs = list(path.parents[1].rglob("*.cy.js")) + list(path.parents[1].rglob("*.cy.ts"))
            if specs:
                first_specs[resource] = min(spec.stat().st_mtime for spec in specs)
        problems = manifest_gate(plan, work_units, discovery, paths, first_spec_times=first_specs)
        problems.extend(self._skill_manifest_checks(state, sorted(paths)))
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        budget_exhausted = not problems and self._budget_exhausted(effective_usage)
        status = (
            "manifest_rejected"
            if problems
            else ("budget_exhausted" if budget_exhausted else "manifest_accepted")
        )
        self._events(state).append_event({"phase": "manifest_gate", "status": status, "count": len(problems)})
        return {
            "status": status,
            "active_blockers": problems,
            "blockers": problems,
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "events": [{"phase": "manifest_gate", "status": status, "count": len(problems)}],
        }

    def foundation_builder(self, state: QaRunState) -> dict[str, Any]:
        work_units = self._load(state, "work_units_ref", WorkUnits)
        agent = self._agent(BuilderAgent, state)
        result = agent.build(
            "foundation",
            {
                "run_id": state["run_id"],
                "coverage_plan_ref": state["coverage_plan_ref"],
                "owned_paths": work_units.foundation_owned_paths,
                "cypress_path": state["cypress_path"],
            },
        )
        reference = self._store(state).write_json(
            "foundation_builder", "foundation-result.json", result.model_dump(mode="json")
        )
        problems = (
            [
                {
                    "code": "FOUNDATION-FAILED",
                    "message": "Foundation builder failed",
                    "material": True,
                    "errors": result.errors,
                }
            ]
            if not result.success
            else []
        )
        changed = (
            apply_builder_result(
                result,
                cypress_path=Path(state["cypress_path"]),
                backend_path=Path(state["backend_path"]),
                owner_id="foundation",
                owned_paths=work_units.foundation_owned_paths,
                ownership=state.get("owned_paths", {}),
                expected_backend_hash=state["backend_hash"],
                manifest_baseline=state["manifest_baseline"],
                store=self._store(state),
                limits=self.services.config.limits,
            )
            if result.success
            else []
        )
        status = "foundation_rejected" if problems else "foundation_built"
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        calls = effective_usage.get("llm_calls", 0)
        remaining_calls = self.services.config.limits.max_llm_calls - (calls if isinstance(calls, int) else 0)
        budget_exhausted = not problems and (
            self._budget_exhausted(effective_usage) or remaining_calls < len(work_units.units)
        )
        if budget_exhausted:
            status = "budget_exhausted"
        return {
            "foundation_result_ref": serialize_ref(reference),
            "changed_files": changed,
            "plan_change_requests": [item.model_dump(mode="json") for item in result.plan_change_requests],
            "active_blockers": problems,
            "blockers": problems,
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "status": status,
            "events": [{"phase": "foundation_builder", "status": status}],
        }

    def shard_work(self, state: QaRunState) -> dict[str, Any]:
        work_units = self._load(state, "work_units_ref", WorkUnits)
        owners = {
            "foundation": work_units.foundation_owned_paths,
            **{unit.work_unit_id: unit.owned_paths for unit in work_units.units},
        }
        return {
            "pending_work_units": [unit.model_dump(mode="json") for unit in work_units.units],
            "owned_paths": owners,
            "status": "builders_dispatched",
            "events": [{"phase": "shard_work", "status": "completed", "count": len(work_units.units)}],
        }

    def resource_builder(self, state: dict[str, Any]) -> dict[str, Any]:
        unit = state["work_unit"]
        try:
            agent = self._agent(BuilderAgent, cast(QaRunState, state))
            result = agent.build(
                "resource",
                {
                    "run_id": state["run_id"],
                    "work_unit": unit,
                    "coverage_plan_ref": state["coverage_plan_ref"],
                    "cypress_path": state["cypress_path"],
                    "approved_plan_changes": [],
                },
            )
            if result.work_unit_id != unit["work_unit_id"]:
                raise SecurityViolation("Builder response does not match its assigned work unit")
            changed = (
                apply_builder_result(
                    result,
                    cypress_path=Path(state["cypress_path"]),
                    backend_path=Path(state["backend_path"]),
                    owner_id=unit["work_unit_id"],
                    owned_paths=unit["owned_paths"],
                    ownership=state.get("owned_paths", {}),
                    expected_backend_hash=state["backend_hash"],
                    manifest_baseline=state["manifest_baseline"],
                    store=self._store(cast(QaRunState, state)),
                    limits=self.services.config.limits,
                )
                if result.success
                else []
            )
        except ProviderCapabilityError:
            raise
        except (QaAgentsError, ValueError, OSError) as error:
            result = BuilderResult(
                mode="resource",
                work_unit_id=unit["work_unit_id"],
                success=False,
                errors=[sanitize_text(str(error))],
            )
            changed = []
        reference = self._store(cast(QaRunState, state)).write_builder_result(
            unit["work_unit_id"], result.model_dump(mode="json")
        )
        return {
            "builder_results": [
                {
                    "work_unit_id": unit["work_unit_id"],
                    "artifact_ref": serialize_ref(reference),
                    "changed_files": changed,
                }
            ],
            "changed_files": changed,
            "plan_change_requests": [item.model_dump(mode="json") for item in result.plan_change_requests],
            "implemented_plan_change_target_ids": [],
            "events": [
                {"phase": "resource_builder", "work_unit_id": unit["work_unit_id"], "status": "completed"}
            ],
        }

    def merge_gate(self, state: QaRunState) -> dict[str, Any]:
        ordered = sorted(state.get("builder_results", []), key=lambda item: item["work_unit_id"])
        results = [
            BuilderResult.model_validate(self._store(state).read_json(item["artifact_ref"]))
            for item in ordered
        ]
        work_units = self._load(state, "work_units_ref", WorkUnits)
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        problems = merge_gate(results, work_units, plan)
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        budget_exhausted = not problems and self._budget_exhausted(effective_usage)
        status = (
            "builders_rejected"
            if problems
            else ("budget_exhausted" if budget_exhausted else "builders_merged")
        )
        return {
            "active_blockers": problems,
            "blockers": problems,
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "status": status,
            "events": [{"phase": "merge_gate", "status": status, "count": len(problems)}],
        }

    def format_and_lint(self, state: QaRunState) -> dict[str, Any]:
        try:
            report = self.services.suite_executor.validate(
                cypress_path=Path(state["cypress_path"]),
                backend_path=Path(state["backend_path"]),
                expected_backend_hash=state["backend_hash"],
                skill_snapshot=Path(state["skill_snapshot_path"]),
                resources=state.get("resources", []),
                manifest_hashes=state.get("manifest_hashes", {}),
                changed_files=state.get("changed_files", []),
                run_dir=Path(state["run_dir"]),
                baseline_inventory=self._load_json(state, "cypress_baseline_ref"),
                ownership=state.get("owned_paths", {}),
            )
        except (QaAgentsError, OSError, ValueError) as error:
            report = StaticValidationReport(
                structural=[
                    CommandResult(
                        command=["deterministic-suite-validation"],
                        exit_code=126,
                        duration_seconds=0,
                        stderr=sanitize_text(str(error), limit=2_000),
                    )
                ],
                backend_unchanged=False,
                ownership_valid=False,
                manifest_unchanged=False,
                coverage_complete=False,
                passed=False,
            )
        version = state.get("repair_round", 0) + 1
        reference = self._store(state).write_versioned_json(
            "execution", "static-validation.json", version, report.model_dump(mode="json")
        )
        return {
            "static_validation_ref": serialize_ref(reference),
            "status": "static_validated",
            "events": [{"phase": "format_and_lint", "status": "completed", "version": version}],
        }

    def structural_gate(self, state: QaRunState) -> dict[str, Any]:
        report = self._load(state, "static_validation_ref", StaticValidationReport)
        problems = structural_gate(report)
        status = "structural_rejected" if problems else "structural_accepted"
        return {
            "active_blockers": problems,
            "blockers": problems,
            "status": status,
            "events": [{"phase": "structural_gate", "status": status, "count": len(problems)}],
        }

    def cypress_execution(self, state: QaRunState) -> dict[str, Any]:
        cypress_path = Path(state["cypress_path"])
        current_target_fingerprint = execution_target_fingerprint(cypress_path)
        target_issue = execution_target_issue(cypress_path)
        target_confirmed = bool(
            target_issue is not None
            and state.get("execution_target_confirmed_fingerprint") == current_target_fingerprint
        )
        if state.get("execution_target_fingerprint") != current_target_fingerprint or (
            target_issue is not None and not target_confirmed
        ):
            report = CypressExecutionReport(
                backend_hash=state["backend_hash"],
                environment={},
                seed=state["run_id"],
                scopes=[],
                backend_available=False,
                backend_unchanged=False,
                workspace_unchanged=False,
                ownership_valid=False,
                executed=False,
                blocker="Cypress execution target changed or lacks current non-production confirmation",
                coverage_complete=False,
            )
            problem = {
                "code": "EXECUTION-TARGET-REVALIDATION",
                "message": report.blocker,
                "material": True,
            }
            version = state.get("repair_round", 0) + 1
            reference = self._store(state).write_versioned_json(
                "execution", "cypress-execution.json", version, report.model_dump(mode="json")
            )
            return {
                "execution_ref": serialize_ref(reference),
                "status": "execution_blocked",
                "active_blockers": [problem],
                "blockers": [problem],
                "events": [{"phase": "cypress_execution", "status": "target_rejected", "version": version}],
            }
        changed_specs = [
            path for path in state.get("changed_files", []) if path.endswith((".cy.js", ".cy.ts"))
        ]
        try:
            report = self.services.suite_executor.execute(
                cypress_path=cypress_path,
                backend_path=Path(state["backend_path"]),
                backend_hash=state["backend_hash"],
                workspace_path=Path(state["workspace_path"]),
                resources=state.get("resources", []),
                changed_specs=changed_specs,
                seed=state["run_id"],
                skill_snapshot=Path(state["skill_snapshot_path"]),
                run_dir=Path(state["run_dir"]),
                baseline_inventory=self._load_json(state, "cypress_baseline_ref"),
                allowed_changes=[
                    *state.get("changed_files", []),
                    *state.get("manifest_baseline", {}).keys(),
                ],
                manifest_hashes=state.get("manifest_hashes", {}),
            )
        except (QaAgentsError, OSError, ValueError) as error:
            report = CypressExecutionReport(
                backend_hash=state["backend_hash"],
                environment={},
                seed=state["run_id"],
                scopes=[],
                backend_available=False,
                backend_unchanged=False,
                workspace_unchanged=False,
                ownership_valid=False,
                manifest_unchanged=False,
                executed=False,
                blocker=sanitize_text(
                    f"Deterministic Cypress runner rejected execution: {error}", limit=2_000
                ),
                coverage_complete=False,
            )
            problem = {
                "code": "EXECUTION-RUNNER-REJECTED",
                "message": report.blocker,
                "material": True,
            }
            version = state.get("repair_round", 0) + 1
            reference = self._store(state).write_versioned_json(
                "execution", "cypress-execution.json", version, report.model_dump(mode="json")
            )
            return {
                "execution_ref": serialize_ref(reference),
                "status": "execution_blocked",
                "active_blockers": [problem],
                "blockers": [problem],
                "events": [{"phase": "cypress_execution", "status": "runner_rejected", "version": version}],
            }
        version = state.get("repair_round", 0) + 1
        reference = self._store(state).write_versioned_json(
            "execution", "cypress-execution.json", version, report.model_dump(mode="json")
        )
        return {
            "execution_ref": serialize_ref(reference),
            "status": "executed" if report.executed else "execution_blocked",
            "events": [{"phase": "cypress_execution", "status": "completed", "version": version}],
        }

    def execution_analyst(self, state: QaRunState) -> dict[str, Any]:
        agent = self._agent(ExecutionAnalystAgent, state)
        result = agent.invoke(
            {
                "run_id": state["run_id"],
                "execution_ref": state["execution_ref"],
                "coverage_plan_ref": state["coverage_plan_ref"],
                "approved_plan_changes": state.get("approved_plan_change_requests", []),
                "implemented_plan_change_target_ids": state.get("implemented_plan_change_target_ids", []),
                "read_only_first_pass": True,
            }
        )
        version = state.get("repair_round", 0) + 1
        reference = self._store(state).write_versioned_json(
            "execution_analyst", "execution-analysis.json", version, result.model_dump(mode="json")
        )
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        budget_exhausted = self._budget_exhausted(effective_usage)
        return {
            "triage_ref": serialize_ref(reference),
            "status": "budget_exhausted" if budget_exhausted else "analyzed",
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "events": [{"phase": "execution_analyst", "status": "completed", "version": version}],
        }

    def independent_auditor(self, state: QaRunState) -> dict[str, Any]:
        agent = self._agent(AuditorAgent, state)
        result = agent.audit(
            {
                "run_id": state["run_id"],
                "backend_path": state["backend_path"],
                "discovery_ref": state["discovery_ref"],
                "coverage_plan_ref": state["coverage_plan_ref"],
                "execution_ref": state["execution_ref"],
                "triage_ref": state["triage_ref"],
                "cypress_path": state["cypress_path"],
                "repair_ref": state.get("repair_ref"),
                "approved_plan_changes": state.get("approved_plan_change_requests", []),
                "implemented_plan_change_target_ids": state.get("implemented_plan_change_target_ids", []),
            }
        )
        version = state.get("repair_round", 0) + 1
        reference = self._store(state).write_versioned_json(
            "auditor", "audit-report.json", version, result.model_dump(mode="json")
        )
        plan_changes = self._audit_plan_change_requests(state, result)
        return {
            "audit_ref": serialize_ref(reference),
            "plan_change_requests": [item.model_dump(mode="json") for item in plan_changes],
            "status": "audited",
            "events": [{"phase": "independent_auditor", "status": "completed", "version": version}],
        }

    def decision_gate(self, state: QaRunState) -> dict[str, Any]:
        usage_delta = self._usage_delta(state)
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        decision = choose_decision(
            condition=state.get("condition", "run"),
            static_report=self._load(state, "static_validation_ref", StaticValidationReport),
            execution=self._load(state, "execution_ref", CypressExecutionReport),
            analysis=self._load(state, "triage_ref", ExecutionAnalysis),
            audit=self._load(state, "audit_ref", AuditReport),
            repair_round=state.get("repair_round", 0),
            max_repair_rounds=state.get("max_repair_rounds", 2),
            plan_change_requests=unapproved_plan_change_requests(state),
            approved_plan_changes_pending=bool(pending_approved_plan_change_requests(state)),
            budget_exhausted=self._budget_exhausted(effective_usage),
        )
        return {
            "decision": decision,
            "usage": usage_delta,
            "status": f"decision_{decision}",
            "events": [{"phase": "decision_gate", "decision": decision}],
        }

    def repair_agent(self, state: QaRunState) -> dict[str, Any]:
        if self._budget_exhausted(state.get("usage", {})):
            return {
                "decision": "budget_exhausted",
                "status": "budget_exhausted",
                "events": [{"phase": "repair_agent", "status": "budget_exhausted"}],
            }
        next_round = state.get("repair_round", 0) + 1
        if next_round > state.get("max_repair_rounds", 2):
            return {"decision": "incomplete", "status": "repair_limit_reached"}
        replan_required = self._approved_plan_changes_requiring_replan(state)
        if replan_required:
            problem = {
                "code": "PLAN-CHANGE-REPLAN-REQUIRED",
                "message": (
                    "Changing a non-applicable or blocked normative target requires a new "
                    "planner-owned oracle and manifest revision"
                ),
                "material": True,
                "target_ids": [item.target_id for item in replan_required],
            }
            return {
                "decision": "incomplete",
                "status": "plan_change_requires_replan",
                "active_blockers": [problem],
                "blockers": [problem],
                "events": [{"phase": "repair_agent", "status": "replan_required"}],
            }
        try:
            approved, plan_change_targets = self._approved_repair_context(state)
        except (QaAgentsError, OSError, ValueError) as error:
            problem = {
                "code": "REPAIR-CONTEXT-REJECTED",
                "message": sanitize_text(str(error)),
                "material": True,
            }
            return {
                "decision": "incomplete",
                "status": "repair_context_rejected",
                "active_blockers": [problem],
                "blockers": [problem],
                "events": [{"phase": "repair_agent", "status": "context_rejected"}],
            }
        if not approved:
            return {"decision": "incomplete", "status": "no_approved_repairs"}
        tool_state = dict(state)
        tool_state["approved_findings_context"] = {
            finding_id: finding.model_dump(mode="json") for finding_id, finding in approved.items()
        }
        agent = self._agent(RepairerAgent, cast(QaRunState, tool_state))
        result = agent.repair(
            {
                "run_id": state["run_id"],
                "round": next_round,
                "approved_findings": [finding.model_dump(mode="json") for finding in approved.values()],
                "cypress_path": state["cypress_path"],
            }
        )
        approved_ids = set(approved)
        action_ids = {action.finding_id for action in result.actions}
        unresolved_ids = set(result.unresolved_finding_ids)
        reported_ids = action_ids | unresolved_ids
        reference = self._store(state).write_versioned_json(
            "repairer", "repair-report.json", next_round, result.model_dump(mode="json")
        )
        usage_delta = self._usage_delta(state)
        accounting_problem: dict[str, Any] | None = None
        if result.round != next_round:
            accounting_problem = {
                "code": "REPAIR-ROUND-MISMATCH",
                "message": "Repair report round does not match graph state",
                "material": True,
            }
        elif reported_ids != approved_ids:
            accounting_problem = {
                "code": "REPAIR-ACCOUNTING-REJECTED",
                "message": "Repair report must account for every approved finding exactly once",
                "material": True,
                "missing_finding_ids": sorted(approved_ids - reported_ids),
                "unexpected_finding_ids": sorted(reported_ids - approved_ids),
            }
        if accounting_problem is not None:
            return {
                "repair_ref": serialize_ref(reference),
                "repair_round": next_round,
                "decision": "incomplete",
                "status": "repair_accounting_rejected",
                "active_blockers": [accounting_problem],
                "blockers": [accounting_problem],
                "usage": usage_delta,
                "events": [{"phase": "repair_agent", "status": "accounting_rejected"}],
            }
        if unresolved_ids:
            problem = {
                "code": "REPAIR-UNRESOLVED-FINDINGS",
                "message": "Repairer explicitly left approved findings unresolved",
                "material": True,
                "finding_ids": sorted(unresolved_ids),
            }
            return {
                "repair_ref": serialize_ref(reference),
                "repair_round": next_round,
                "decision": "incomplete",
                "status": "repair_unresolved_findings",
                "active_blockers": [problem],
                "blockers": [problem],
                "usage": usage_delta,
                "events": [{"phase": "repair_agent", "status": "unresolved"}],
            }
        changed: list[str] = []
        implemented_plan_changes: list[str] = []
        try:
            patch_paths = [patch.path.casefold() for action in result.actions for patch in action.patches]
            if len(patch_paths) != len(set(patch_paths)):
                raise SecurityViolation("Repair actions cannot target the same path more than once")
            previews = {
                action.finding_id: validate_repair_patches(
                    approved[action.finding_id],
                    action.patches,
                    cypress_path=Path(state["cypress_path"]),
                    backend_path=Path(state["backend_path"]),
                    ownership=state.get("owned_paths", {}),
                    expected_backend_hash=state["backend_hash"],
                    manifest_baseline=state["manifest_baseline"],
                    store=self._store(state),
                    limits=self.services.config.limits,
                )
                for action in result.actions
            }
            for action in result.actions:
                if action.finding_id not in approved_ids:
                    raise SecurityViolation("Repairer acted on a finding that was not approved")
                applied = apply_repair_patches(
                    approved[action.finding_id],
                    action.patches,
                    cypress_path=Path(state["cypress_path"]),
                    backend_path=Path(state["backend_path"]),
                    ownership=state.get("owned_paths", {}),
                    expected_backend_hash=state["backend_hash"],
                    manifest_baseline=state["manifest_baseline"],
                    store=self._store(state),
                    limits=self.services.config.limits,
                )
                if set(applied) != set(previews[action.finding_id]):
                    raise SecurityViolation("Repair target changed after deterministic validation")
                changed.extend(applied)
                if action.finding_id in plan_change_targets:
                    implemented_plan_changes.append(plan_change_targets[action.finding_id])
        except (QaAgentsError, OSError, ValueError) as error:
            problem = {
                "code": "REPAIR-PATCH-REJECTED",
                "message": sanitize_text(str(error)),
                "material": True,
            }
            return {
                "repair_ref": serialize_ref(reference),
                "repair_round": next_round,
                "decision": "incomplete",
                "status": "repair_patch_rejected",
                "active_blockers": [problem],
                "blockers": [problem],
                "usage": usage_delta,
                "events": [{"phase": "repair_agent", "status": "patch_rejected"}],
            }
        effective_usage = merge_usage(state.get("usage"), usage_delta)
        budget_exhausted = self._budget_exhausted(effective_usage)
        return {
            "repair_ref": serialize_ref(reference),
            "repair_round": next_round,
            "changed_files": changed,
            "implemented_plan_change_target_ids": implemented_plan_changes,
            "status": "budget_exhausted" if budget_exhausted else "repaired",
            "usage": usage_delta,
            "decision": "budget_exhausted" if budget_exhausted else None,
            "events": [{"phase": "repair_agent", "status": "completed", "round": next_round}],
        }

    def human_interrupt(self, state: QaRunState) -> dict[str, Any]:
        allowed_actions = ["stop"]
        unapproved_changes = unapproved_plan_change_requests(state)
        target_counts = Counter(str(item.get("target_id")) for item in unapproved_changes)
        duplicate_targets = sorted(target for target, count in target_counts.items() if count > 1)
        validation_problems = self._plan_change_validation_problems(state, unapproved_changes)
        if duplicate_targets:
            validation_problems.append(
                {
                    "code": "PLAN-CHANGE-DUPLICATE-TARGET",
                    "message": "Multiple plan-change requests reuse the same target ID",
                    "material": True,
                    "target_ids": duplicate_targets,
                }
            )
        if validation_problems:
            return {
                "decision": "incomplete",
                "status": "plan_change_rejected",
                "active_blockers": validation_problems,
                "blockers": validation_problems,
                "events": [{"phase": "human_interrupt", "status": "invalid_plan_change"}],
            }
        if unapproved_changes:
            allowed_actions.insert(0, "approve_plan_change")
        if state.get("audit_ref"):
            audit = self._load(state, "audit_ref", AuditReport)
            if any(finding.approved_for_repair for finding in audit.findings):
                allowed_actions.insert(0, "repair")
            if self._confirmed_product_defect(state):
                allowed_actions.insert(0, "accept_product_defect")
        response = interrupt(
            {
                "kind": "material_qa_decision",
                "run_id": state["run_id"],
                "plan_change_requests": unapproved_changes,
                "plan_change_validation": None,
                "active_blockers": state.get("active_blockers", []),
                "allowed_actions": allowed_actions,
            }
        )
        human_response = response if isinstance(response, dict) else {"action": str(response)}
        update: dict[str, Any] = {
            "human_response": human_response,
            "events": [{"phase": "human_interrupt", "status": "resumed"}],
        }
        action = human_response.get("action")
        if action not in allowed_actions:
            update.update({"decision": "incomplete", "status": "decision_incomplete"})
        elif action == "approve_plan_change":
            try:
                approval = PlanChangeApproval.model_validate(human_response)
            except ValidationError:
                update.update(
                    {
                        "human_response": {"action": "invalid_plan_change_approval"},
                        "decision": "incomplete",
                        "status": "decision_incomplete",
                    }
                )
            else:
                available = {str(item["target_id"]): item for item in unapproved_changes}
                unknown = sorted(set(approval.target_ids) - set(available))
                if unknown:
                    update.update(
                        {
                            "human_response": {"action": "invalid_plan_change_approval"},
                            "decision": "incomplete",
                            "status": "decision_incomplete",
                            "active_blockers": [
                                {
                                    "code": "PLAN-CHANGE-APPROVAL-UNKNOWN",
                                    "message": "Approval referenced unknown plan-change targets",
                                    "material": True,
                                    "target_ids": unknown,
                                }
                            ],
                        }
                    )
                else:
                    existing = {
                        str(item["target_id"]): item
                        for item in state.get("approved_plan_change_requests", [])
                    }
                    existing.update({target_id: available[target_id] for target_id in approval.target_ids})
                    update.update(
                        {
                            "approved_plan_change_requests": list(existing.values()),
                            "decision": "repair",
                            "status": "decision_plan_change_approved",
                        }
                    )
        elif action == "accept_product_defect" and self._confirmed_product_defect(state):
            update.update({"decision": "product_defect", "status": "decision_product_defect"})
        elif action == "stop" or (action == "repair" and not state.get("audit_ref")):
            update.update({"decision": "incomplete", "status": "decision_incomplete"})
        return update

    def _lab_contract_results(
        self,
        state: QaRunState,
        *,
        discovery: DiscoveryReport | None,
        plan: CoveragePlan | None,
        execution: CypressExecutionReport | None,
        analysis: ExecutionAnalysis | None,
        require_complete: bool,
    ) -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]], dict[str, str]]:
        task_value = state.get("task_path")
        explicit_schema = Path(str(state["lab_schema_path"])) if state.get("lab_schema_path") else None
        lab_submission = maybe_create_lab_submission(
            workspace=Path(state["workspace_path"]),
            cypress_path=Path(state["cypress_path"]),
            task_path=Path(task_value) if task_value else None,
            explicit_schema=explicit_schema,
            store=self._store(state),
            run_id=state["run_id"],
            discovery=discovery,
            plan=plan,
            implemented_target_ids=self._implemented_target_ids(state),
            execution=execution,
            analysis=analysis,
            require_complete=require_complete,
        )
        # Materialize the raw local usage report before the canonical exporter so
        # rawReference, when present, remains stable after CLI finalization.
        self.services.trace_writer.finalize()
        lab_usage = maybe_create_lab_usage(
            workspace=Path(state["workspace_path"]),
            task_path=Path(task_value) if task_value else None,
            explicit_schema=explicit_schema,
            store=self._store(state),
            run_id=state["run_id"],
            trace_events=self.services.trace_writer.events,
        )
        submission_failed = (
            bool(lab_submission.get("schema_present")) and lab_submission["status"] != "created"
        )
        usage_failed = bool(lab_usage.get("schema_present")) and lab_usage["status"] != "created"
        lab_blockers: list[dict[str, Any]] = []
        if submission_failed:
            lab_blockers.append(
                {
                    "code": "LAB-SUBMISSION-INVALID",
                    "message": "Canonical public lab submission could not be produced and validated",
                    "material": True,
                    "detail": lab_submission.get("error"),
                }
            )
        if usage_failed:
            lab_blockers.append(
                {
                    "code": "LAB-USAGE-INVALID",
                    "message": "Canonical public lab usage could not be produced and validated",
                    "material": True,
                    "detail": lab_usage.get("error"),
                }
            )
        references: dict[str, str] = {}
        if isinstance(lab_submission.get("ref"), str):
            references["lab_submission_ref"] = lab_submission["ref"]
        if isinstance(lab_usage.get("ref"), str):
            references["lab_usage_ref"] = lab_usage["ref"]
        return lab_submission, lab_usage, lab_blockers, references

    def final_report(self, state: QaRunState) -> dict[str, Any]:
        discovery = self._load_optional(state, "discovery_ref", DiscoveryReport)
        plan = self._load_optional(state, "coverage_plan_ref", CoveragePlan)
        audit = self._load_optional(state, "audit_ref", AuditReport)
        execution = self._load_optional(state, "execution_ref", CypressExecutionReport)
        analysis = self._load_optional(state, "triage_ref", ExecutionAnalysis)
        lab_submission, lab_usage, lab_blockers, lab_references = self._lab_contract_results(
            state,
            discovery=discovery,
            plan=plan,
            execution=execution,
            analysis=analysis,
            require_complete=bool(audit and audit.approved),
        )
        lab_failed = bool(lab_blockers)
        report_state = {**dict(state), **lab_references}
        if lab_blockers:
            report_state["blockers"] = [*state.get("blockers", []), *lab_blockers]
            report_state["active_blockers"] = lab_blockers
            report_state["decision"] = "incomplete"
        report, reference = create_final_report(
            state=report_state,
            store=self._store(state),
            discovery=discovery,
            plan=plan,
            audit=audit,
            incomplete=lab_failed,
        )
        update: dict[str, Any] = {
            "final_report_ref": reference,
            "status": report.status,
            "events": [
                {
                    "phase": "final_report",
                    "status": report.status,
                    "lab_submission": lab_submission["status"],
                    "lab_usage": lab_usage["status"],
                }
            ],
        }
        if lab_blockers:
            update.update(
                {
                    "decision": "incomplete",
                    "active_blockers": lab_blockers,
                    "blockers": lab_blockers,
                }
            )
        update.update(lab_references)
        return update

    def incomplete_report(self, state: QaRunState) -> dict[str, Any]:
        discovery = self._load_optional(state, "discovery_ref", DiscoveryReport)
        plan = self._load_optional(state, "coverage_plan_ref", CoveragePlan)
        audit = self._load_optional(state, "audit_ref", AuditReport)
        execution = self._load_optional(state, "execution_ref", CypressExecutionReport)
        analysis = self._load_optional(state, "triage_ref", ExecutionAnalysis)
        lab_submission, lab_usage, lab_blockers, lab_references = self._lab_contract_results(
            state,
            discovery=discovery,
            plan=plan,
            execution=execution,
            analysis=analysis,
            require_complete=False,
        )
        report_state = {**dict(state), **lab_references}
        if lab_blockers:
            report_state["blockers"] = [*state.get("blockers", []), *lab_blockers]
            report_state["active_blockers"] = lab_blockers
            report_state["decision"] = "incomplete"
        report, reference = create_final_report(
            state=report_state,
            store=self._store(state),
            discovery=discovery,
            plan=plan,
            audit=audit,
            incomplete=True,
        )
        update: dict[str, Any] = {
            "final_report_ref": reference,
            "status": report.status,
            "events": [
                {
                    "phase": "incomplete_report",
                    "status": report.status,
                    "lab_submission": lab_submission["status"],
                    "lab_usage": lab_usage["status"],
                }
            ],
        }
        if lab_blockers:
            update.update(
                {
                    "decision": "incomplete",
                    "active_blockers": lab_blockers,
                    "blockers": lab_blockers,
                }
            )
        update.update(lab_references)
        return update

    def _agent[AgentT: RoleAgent[Any]](self, cls: type[AgentT], state: QaRunState) -> AgentT:
        return cls(
            invoker=self.services.invoker,
            policy_loader=PolicyLoader(
                Path(state["skill_snapshot_path"]), self.services.config.policy_map, Path(state["run_dir"])
            ),
            tool_provider=self.services.tool_provider_factory(dict(state)),
            prompt_root=package_resource("prompts", override=self.services.config.resource_override),
            snapshot_hash=state["skill_hash"],
        )

    @staticmethod
    def _store(state: Mapping[str, Any]) -> ArtifactStore:
        return ArtifactStore(Path(state["run_dir"]))

    @staticmethod
    def _events(state: Mapping[str, Any]) -> ArtifactStore:
        return ArtifactStore(Path(state["run_dir"]))

    def _load[SchemaT: BaseModel](self, state: QaRunState, key: str, schema: type[SchemaT]) -> SchemaT:
        reference = dict(state).get(key)
        if not isinstance(reference, str):
            raise ArtifactError(f"Missing artifact reference: {key}")
        return schema.model_validate(self._store(state).read_json(reference))

    def _load_optional[SchemaT: BaseModel](
        self, state: QaRunState, key: str, schema: type[SchemaT]
    ) -> SchemaT | None:
        reference = dict(state).get(key)
        return (
            schema.model_validate(self._store(state).read_json(reference))
            if isinstance(reference, str)
            else None
        )

    def _load_json(self, state: QaRunState, key: str) -> dict[str, Any]:
        reference = dict(state).get(key)
        if not isinstance(reference, str):
            raise ArtifactError(f"Missing artifact reference: {key}")
        value = self._store(state).read_json(reference)
        if not isinstance(value, dict):
            raise ArtifactError(f"Artifact {key} must contain an object")
        return value

    def _implemented_target_ids(self, state: QaRunState) -> set[str]:
        identifiers = set(state.get("implemented_plan_change_target_ids", []))
        for item in state.get("builder_results", []):
            reference = item.get("artifact_ref") if isinstance(item, Mapping) else None
            if not isinstance(reference, str):
                continue
            result = BuilderResult.model_validate(self._store(state).read_json(reference))
            if result.success:
                identifiers.update(result.implemented_target_ids)
        return identifiers

    def _skill_manifest_checks(self, state: QaRunState, resources: list[str]) -> list[dict[str, Any]]:
        validator = (
            Path(state["skill_snapshot_path"]) / "skills" / "qa-api" / "scripts" / "validar-suite-gerada.mjs"
        )
        node = shutil.which("node")
        if node is None:
            return [{"code": "MANIFEST-NODE-MISSING", "message": "Node.js is not available"}]
        problems: list[dict[str, Any]] = []
        root = api_root(Path(state["cypress_path"]))
        for resource in resources:
            resource_path = (root / resource).relative_to(Path(state["cypress_path"])).as_posix()
            completed = subprocess.run(  # noqa: S603
                [
                    node,
                    str(validator),
                    resource_path,
                    "--so-manifesto",
                    "--exigir-campos",
                    "--manifesto-estrito",
                    "--json",
                ],
                cwd=state["cypress_path"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=self.services.config.limits.command_timeout_seconds,
                check=False,
                shell=False,
            )
            if completed.returncode != 0:
                problems.append(
                    {
                        "code": "MANIFEST-SKILL-GATE",
                        "message": f"qa-api manifest gate rejected {resource}",
                        "resource": resource,
                        "stdout": sanitize_text(completed.stdout, limit=16_384),
                        "stderr": sanitize_text(completed.stderr, limit=16_384),
                    }
                )
        return problems

    def _budget_exhausted(self, usage: Mapping[str, Any]) -> bool:
        tokens = usage.get("total_tokens")
        cost = usage.get("cost_usd")
        calls = usage.get("llm_calls")
        limits = self.services.config.limits
        return bool(
            (isinstance(calls, int) and calls >= limits.max_llm_calls)
            or (
                limits.max_total_tokens is not None
                and isinstance(tokens, int)
                and tokens >= limits.max_total_tokens
            )
            or (
                limits.max_cost_usd is not None
                and isinstance(cost, int | float)
                and cost >= limits.max_cost_usd
            )
        )

    def _prepare_graphify(self, state: QaRunState) -> dict[str, Any]:
        """Execute and attest the required qa-reindex flow outside LLM self-reporting."""

        try:
            runner = CommandRunner(
                allowed_roots=(
                    Path(state["workspace_path"]),
                    Path(state["backend_path"]),
                    Path(state["skill_snapshot_path"]),
                ),
                timeout_seconds=self.services.config.limits.command_timeout_seconds,
                max_output_bytes=self.services.config.limits.max_command_output_bytes,
            )
            service = GraphifyService(
                workspace=Path(state["workspace_path"]),
                backend=Path(state["backend_path"]),
                skill_snapshot=Path(state["skill_snapshot_path"]),
                runner=runner,
                expected_backend_hash=state["backend_hash"],
            )
            checked = service.check()
            final = checked if checked.get("exit_code") == 0 else service.reindex()
            lock_hash = final.get("lock_sha256")
            if final.get("exit_code") != 0 or not isinstance(lock_hash, str):
                detail = sanitize_text(
                    "qa-reindex exit_code="
                    f"{final.get('exit_code')}; stderr={final.get('stderr') or '[empty]'}",
                    limit=2048,
                )
                return {
                    "used": False,
                    "blocker": (
                        "Deterministic qa-reindex check/reindex did not produce a validated Graphify lock"
                    ),
                    "detail": detail,
                }
            return {
                "used": True,
                "lock_sha256": lock_hash,
                "graph_sha256": final.get("graph_sha256"),
                "graphify_version": final.get("graphify_version"),
                "check_exit_code": checked.get("exit_code"),
            }
        except (QaAgentsError, OSError, ValueError) as error:
            return {
                "used": False,
                "blocker": "Deterministic qa-reindex unavailable for this workspace",
                "detail": sanitize_text(str(error), limit=2048),
            }

    def _confirmed_product_defect(self, state: QaRunState) -> bool:
        if not state.get("execution_ref") or not state.get("triage_ref") or not state.get("audit_ref"):
            return False
        execution = self._load(state, "execution_ref", CypressExecutionReport)
        analysis = self._load(state, "triage_ref", ExecutionAnalysis)
        audit = self._load(state, "audit_ref", AuditReport)
        return confirmed_product_defect(
            execution,
            analysis,
            audit,
        )

    def _usage_snapshot(self) -> dict[str, int | float]:
        records = [event.usage for event in self.services.trace_writer.events if event.usage is not None]
        totals = aggregate_usage(records).totals
        snapshot: dict[str, int | float] = {"llm_calls": totals.calls}
        for key in (
            "input_tokens",
            "cached_input_tokens",
            "output_tokens",
            "reasoning_tokens",
            "total_tokens",
            "duration_seconds",
            "retries",
        ):
            value = getattr(totals, key)
            if isinstance(value, int | float):
                snapshot[key] = value
        if totals.cost is not None:
            snapshot["cost_usd"] = float(totals.cost)
        return snapshot

    def _trace_counts(self) -> tuple[int, int]:
        events = self.services.trace_writer.events
        return (
            sum(event.event_type == "llm_start" for event in events),
            sum(event.event_type == "tool_start" for event in events),
        )

    def _append_shard_index(
        self,
        *,
        state: QaRunState,
        queue: ShardQueue,
        task: DiscoveryShardTask | PlanningShardTask,
        result_ref: ArtifactRef,
        cursor: int,
        usage_delta: Mapping[str, int | float],
        model_calls: int,
        tool_calls: int,
    ) -> str:
        kind = queue.kind
        state_key = f"{kind}_index_ref"
        queue_sha256 = sha256_bytes(canonical_json(queue.model_dump(mode="json")))
        previous = (
            self._load(state, state_key, ShardIndex)
            if isinstance(state.get(state_key), str)
            else ShardIndex(
                kind=kind,
                queue_sha256=queue_sha256,
                next_ordinal=0,
            )
        )
        if previous.queue_sha256 != queue_sha256 or previous.next_ordinal != cursor:
            raise ArtifactError(f"{kind} shard index differs from checkpoint state")

        def known_int(name: str) -> int | None:
            value = usage_delta.get(name)
            return int(value) if isinstance(value, int) and value >= 0 else None

        cost_value = usage_delta.get("cost_usd")
        completion = ShardCompletion(
            shard_id=task.shard_id,
            ordinal=cursor,
            task_sha256=shard_task_sha256(task),
            result_ref=result_ref,
            usage=ShardUsage(
                model_calls=model_calls,
                tool_calls=tool_calls,
                input_tokens=known_int("input_tokens"),
                output_tokens=known_int("output_tokens"),
                reasoning_tokens=known_int("reasoning_tokens"),
                total_tokens=known_int("total_tokens"),
                cost=(Decimal(str(cost_value)) if isinstance(cost_value, int | float) else None),
            ),
        )
        index = ShardIndex(
            kind=kind,
            queue_sha256=queue_sha256,
            next_ordinal=cursor + 1,
            completed=[*previous.completed, completion],
        )
        owner = "discovery" if kind == "discovery" else "planner"
        reference = self._store(state).write_versioned_json(
            owner,
            f"{kind}-index.json",
            cursor + 1,
            index.model_dump(mode="json"),
        )
        return serialize_ref(reference)

    def _validate_shard_index(self, state: QaRunState, queue: ShardQueue) -> None:
        kind = queue.kind
        raw = state.get(f"{kind}_index_ref")
        if not isinstance(raw, str):
            raise ArtifactError(f"Completed {kind} queue has no persisted shard index")
        index = ShardIndex.model_validate(self._store(state).read_json(raw))
        queue_sha256 = sha256_bytes(canonical_json(queue.model_dump(mode="json")))
        raw_refs = state.get(f"{kind}_shard_refs", [])
        if not isinstance(raw_refs, list) or not all(isinstance(item, str) for item in raw_refs):
            raise ArtifactError(f"{kind} shard references are invalid")
        refs = cast(list[str], raw_refs)
        if (
            index.kind != kind
            or index.queue_sha256 != queue_sha256
            or index.next_ordinal != len(queue.tasks)
            or len(index.completed) != len(refs)
        ):
            raise ArtifactError(f"{kind} shard index is incomplete or references a different queue")
        for task, completion, raw_ref in zip(queue.tasks, index.completed, refs, strict=True):
            if (
                completion.shard_id != task.shard_id
                or completion.ordinal != task.ordinal
                or completion.task_sha256 != shard_task_sha256(task)
                or completion.result_ref != ArtifactRef.model_validate_json(raw_ref)
            ):
                raise ArtifactError(f"{kind} shard index entry differs from checkpoint state")

    @staticmethod
    def _public_contract_paths(state: QaRunState) -> tuple[Path, ...]:
        workspace = Path(state["workspace_path"])
        candidates: list[Path] = []
        task_value = state.get("task_path")
        if task_value:
            candidates.append(Path(task_value))
        candidates.extend(
            (
                workspace / "contract",
                workspace / "public-contract",
                workspace / "openapi.yaml",
                workspace / "openapi.yml",
                workspace / "openapi.json",
                workspace / "docs" / "openapi.yaml",
                workspace / "docs" / "openapi.yml",
                workspace / "docs" / "openapi.json",
            )
        )
        return tuple(path for path in candidates if path.exists())

    def _usage_delta(self, state: Mapping[str, Any]) -> dict[str, int | float]:
        previous = state.get("usage", {})
        previous = previous if isinstance(previous, Mapping) else {}
        delta: dict[str, int | float] = {}
        for key, value in self._usage_snapshot().items():
            old = previous.get(key)
            difference = value - old if isinstance(old, int | float) else value
            if difference > 0:
                delta[key] = difference
        return delta

    def _approved_repair_context(
        self, state: QaRunState
    ) -> tuple[dict[str, ApprovedFinding], dict[str, str]]:
        """Combine auditor findings and explicit human-approved plan changes."""

        approved: dict[str, ApprovedFinding] = {}
        if state.get("audit_ref"):
            audit = self._load(state, "audit_ref", AuditReport)
            audit_findings = [finding for finding in audit.findings if finding.approved_for_repair]
            audit_paths = self._repair_paths(state, audit_findings)
            approved.update(
                {
                    finding.finding_id: ApprovedFinding(
                        finding_id=finding.finding_id,
                        owned_paths=audit_paths[finding.finding_id],
                        expected_fix=finding.expected_fix,
                    )
                    for finding in audit_findings
                }
            )

        work_units = self._load(state, "work_units_ref", WorkUnits)
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        targets_by_id = {target.target_id: target for target in plan.targets}
        units_by_id = {unit.work_unit_id: unit for unit in work_units.units}
        target_to_unit = {
            target_id: unit.work_unit_id for unit in work_units.units for target_id in unit.target_ids
        }
        target_endpoints = {target.target_id: target.endpoint_id for target in plan.targets}
        plan_change_targets: dict[str, str] = {}
        for raw in pending_approved_plan_change_requests(state):
            request = PlanChangeRequest.model_validate(raw)
            known_target = targets_by_id.get(request.target_id)
            if known_target is not None and (
                known_target.endpoint_id != request.endpoint_id or known_target.category != request.category
            ):
                raise SecurityViolation("Approved plan change contradicts its existing target identity")
            if (
                known_target is not None
                and known_target.spec_path is not None
                and known_target.spec_path != request.spec_path
            ):
                raise SecurityViolation("Approved plan change contradicts its existing spec path")
            unit_id = target_to_unit.get(request.target_id)
            if unit_id is None:
                candidate_unit_ids = {
                    target_to_unit[target_id]
                    for target_id in target_to_unit
                    if target_endpoints.get(target_id) == request.endpoint_id
                }
                if len(candidate_unit_ids) == 1:
                    unit_id = candidate_unit_ids.pop()
            if unit_id is None:
                raise SecurityViolation(
                    f"Approved plan change has no unambiguous builder-owned endpoint: {request.target_id}"
                )
            unit = units_by_id[unit_id]
            if not path_is_owned(request.spec_path, unit.owned_paths):
                raise SecurityViolation("Approved plan-change spec path is outside its work unit")
            finding_id = f"plan-change:{request.target_id}"
            if finding_id in approved:
                raise SecurityViolation("Approved plan-change identifier collides with an audit finding")
            approved[finding_id] = ApprovedFinding(
                finding_id=finding_id,
                owned_paths=[request.spec_path],
                expected_fix=(
                    f"{request.normative_effect}. Preserve evidence: {request.evidence}. "
                    f"Reason: {request.reason}"
                ),
            )
            plan_change_targets[finding_id] = request.target_id
        return approved, plan_change_targets

    def _approved_plan_changes_requiring_replan(self, state: QaRunState) -> list[PlanChangeRequest]:
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        work_units = self._load(state, "work_units_ref", WorkUnits)
        units_by_id = {unit.work_unit_id: unit for unit in work_units.units}
        target_status = {target.target_id: target.status for target in plan.targets}
        targets_by_id = {target.target_id: target for target in plan.targets}
        target_endpoints = {target.target_id: target.endpoint_id for target in plan.targets}
        target_to_unit = {
            target_id: unit.work_unit_id for unit in work_units.units for target_id in unit.target_ids
        }
        non_implementable = {
            TargetStatus.NOT_APPLICABLE,
            TargetStatus.PENDING,
            TargetStatus.BLOCKED,
        }
        result: list[PlanChangeRequest] = []
        for raw in pending_approved_plan_change_requests(state):
            request = PlanChangeRequest.model_validate(raw)
            known_target = targets_by_id.get(request.target_id)
            if known_target is not None and (
                known_target.endpoint_id != request.endpoint_id or known_target.category != request.category
            ):
                result.append(request)
                continue
            if (
                known_target is not None
                and known_target.spec_path is not None
                and known_target.spec_path != request.spec_path
            ):
                result.append(request)
                continue
            if request.requires_replan or target_status.get(request.target_id) in non_implementable:
                result.append(request)
                continue
            unit_id = target_to_unit.get(request.target_id)
            if unit_id is None:
                candidate_units = {
                    target_to_unit[target_id]
                    for target_id, known_endpoint in target_endpoints.items()
                    if known_endpoint == request.endpoint_id and target_id in target_to_unit
                }
                if len(candidate_units) == 1:
                    unit_id = candidate_units.pop()
            if unit_id is None or not path_is_owned(request.spec_path, units_by_id[unit_id].owned_paths):
                result.append(request)
        return result

    def _audit_plan_change_requests(self, state: QaRunState, audit: AuditReport) -> list[PlanChangeRequest]:
        """Turn normative audit findings into explicit, still-unapproved human decisions."""

        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        work_units = self._load(state, "work_units_ref", WorkUnits)
        units_by_id = {unit.work_unit_id: unit for unit in work_units.units}
        target_to_unit = {
            target_id: unit.work_unit_id for unit in work_units.units for target_id in unit.target_ids
        }
        requests: list[PlanChangeRequest] = []
        for finding in audit.findings:
            if finding.finding_type not in {FindingType.MISSING_TARGET, FindingType.FALSE_NA}:
                continue
            matching = [
                target
                for target in plan.targets
                if target.endpoint_id == finding.endpoint_id and target.category == finding.category
            ]
            endpoint_unit_ids = {
                target_to_unit[target.target_id]
                for target in plan.targets
                if target.endpoint_id == finding.endpoint_id and target.target_id in target_to_unit
            }
            if len(endpoint_unit_ids) != 1:
                continue
            unit = units_by_id[endpoint_unit_ids.pop()]
            candidate_specs = {
                target.spec_path
                for target in plan.targets
                if target.endpoint_id == finding.endpoint_id
                and target.spec_path
                and path_is_owned(target.spec_path, unit.owned_paths)
            }
            finding_file = finding.file.replace("\\", "/").strip("/")
            if path_is_owned(finding_file, unit.owned_paths):
                spec_path = finding_file
            elif len(candidate_specs) == 1:
                spec_path = candidate_specs.pop()
            else:
                continue
            not_applicable = [target for target in matching if target.status == TargetStatus.NOT_APPLICABLE]
            if finding.finding_type == FindingType.FALSE_NA and len(not_applicable) == 1:
                target_id = not_applicable[0].target_id
            else:
                target_id = f"{finding.endpoint_id}:{finding.category.value}:{finding.finding_id}"
            evidence = "; ".join(
                f"{item.path}:{item.line or 1}{f'#{item.symbol}' if item.symbol else ''}"
                for item in finding.backend_evidence
            )
            requests.append(
                PlanChangeRequest(
                    target_id=target_id,
                    endpoint_id=finding.endpoint_id,
                    category=finding.category,
                    spec_path=spec_path,
                    reason=finding.consequence,
                    normative_effect=finding.expected_fix,
                    evidence=evidence,
                    requires_replan=finding.finding_type == FindingType.FALSE_NA,
                )
            )
        return requests

    def _plan_change_validation_problems(
        self, state: QaRunState, raw_requests: list[dict[str, object]]
    ) -> list[dict[str, Any]]:
        """Reject contradictory or unowned normative changes before human approval."""

        if not raw_requests:
            return []
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        work_units = self._load(state, "work_units_ref", WorkUnits)
        targets_by_id = {target.target_id: target for target in plan.targets}
        target_to_unit = {target_id: unit for unit in work_units.units for target_id in unit.target_ids}
        problems: list[dict[str, Any]] = []
        for raw in raw_requests:
            request = PlanChangeRequest.model_validate(raw)
            known = targets_by_id.get(request.target_id)
            if known is not None and (
                known.endpoint_id != request.endpoint_id or known.category != request.category
            ):
                problems.append(
                    {
                        "code": "PLAN-CHANGE-IDENTITY-CONTRADICTION",
                        "message": "Plan change contradicts an existing target identity",
                        "material": True,
                        "target_id": request.target_id,
                    }
                )
                continue
            if known is not None and known.spec_path is not None and known.spec_path != request.spec_path:
                problems.append(
                    {
                        "code": "PLAN-CHANGE-SPEC-CONTRADICTION",
                        "message": "Plan change contradicts the existing target spec path",
                        "material": True,
                        "target_id": request.target_id,
                    }
                )
                continue
            unit = target_to_unit.get(request.target_id)
            if unit is None:
                candidates = {
                    candidate.work_unit_id: candidate
                    for target in plan.targets
                    if target.endpoint_id == request.endpoint_id
                    and (candidate := target_to_unit.get(target.target_id)) is not None
                }
                if len(candidates) == 1:
                    unit = next(iter(candidates.values()))
            if unit is None:
                problems.append(
                    {
                        "code": "PLAN-CHANGE-ENDPOINT-AMBIGUOUS",
                        "message": "Plan change has no unique endpoint work unit",
                        "material": True,
                        "target_id": request.target_id,
                    }
                )
                continue
            if not path_is_owned(request.spec_path, unit.owned_paths):
                problems.append(
                    {
                        "code": "PLAN-CHANGE-SPEC-UNOWNED",
                        "message": "Plan-change spec path is outside its endpoint work unit",
                        "material": True,
                        "target_id": request.target_id,
                    }
                )
        return problems

    def _repair_paths(self, state: QaRunState, findings: list[Any]) -> dict[str, list[str]]:
        plan = self._load(state, "coverage_plan_ref", CoveragePlan)
        work_units = self._load(state, "work_units_ref", WorkUnits)
        target_to_unit = {target_id: unit for unit in work_units.units for target_id in unit.target_ids}
        result: dict[str, list[str]] = {}
        for finding in findings:
            endpoint_units = {
                target_to_unit[target.target_id].work_unit_id: target_to_unit[target.target_id]
                for target in plan.targets
                if target.endpoint_id == finding.endpoint_id and target.target_id in target_to_unit
            }
            if len(endpoint_units) != 1:
                raise SecurityViolation(
                    f"No unique endpoint work unit exists for finding {finding.finding_id}"
                )
            unit = next(iter(endpoint_units.values()))
            candidate = finding.file.replace("\\", "/").strip("/")
            if not path_is_owned(candidate, unit.owned_paths):
                raise SecurityViolation("Auditor finding file is outside its endpoint work unit")
            PathBoundary(Path(state["cypress_path"])).existing(
                candidate,
                owned_paths=unit.owned_paths,
            )
            result[finding.finding_id] = [candidate]
        return result


def build_graph(services: GraphServices, *, checkpointer: Any = None) -> Any:
    """Compile the fixed topology; no supervisor LLM chooses phase ordering."""

    nodes = GraphNodes(services)
    graph = StateGraph(QaRunState)
    node_actions: dict[str, Any] = {
        "preflight": nodes.preflight,
        "endpoint_inventory": nodes.endpoint_inventory,
        "discovery_shard_agent": nodes.discovery_shard_agent,
        "reduce_discovery": nodes.reduce_discovery,
        "discovery_gate": nodes.discovery_gate,
        "prepare_planning": nodes.prepare_planning,
        "planner_shard_agent": nodes.planner_shard_agent,
        "reduce_planning": nodes.reduce_planning,
        "manifest_gate": nodes.manifest_gate,
        "foundation_builder": nodes.foundation_builder,
        "shard_work": nodes.shard_work,
        "resource_builder": nodes.resource_builder,
        "merge_gate": nodes.merge_gate,
        "format_and_lint": nodes.format_and_lint,
        "structural_gate": nodes.structural_gate,
        "cypress_execution": nodes.cypress_execution,
        "execution_analyst": nodes.execution_analyst,
        "independent_auditor": nodes.independent_auditor,
        "decision_gate": nodes.decision_gate,
        "repair_agent": nodes.repair_agent,
        "human_interrupt": nodes.human_interrupt,
        "final_report": nodes.final_report,
        "incomplete_report": nodes.incomplete_report,
    }
    for name, action in node_actions.items():
        graph.add_node(name, cast(Any, _traced(name, action, services)))

    graph.add_edge(START, "preflight")
    graph.add_conditional_edges("preflight", after_preflight)
    graph.add_conditional_edges("endpoint_inventory", after_endpoint_inventory)
    graph.add_conditional_edges("discovery_shard_agent", after_discovery_shard)
    graph.add_edge("reduce_discovery", "discovery_gate")
    graph.add_conditional_edges("discovery_gate", after_discovery)
    graph.add_conditional_edges("prepare_planning", after_prepare_planning)
    graph.add_conditional_edges("planner_shard_agent", after_planning_shard)
    graph.add_conditional_edges("reduce_planning", after_reduce_planning)
    graph.add_conditional_edges("manifest_gate", after_manifest)
    graph.add_conditional_edges("foundation_builder", after_foundation)
    graph.add_conditional_edges("shard_work", dispatch_resource_builders, ["resource_builder", "merge_gate"])
    graph.add_edge("resource_builder", "merge_gate")
    graph.add_conditional_edges("merge_gate", after_merge)
    graph.add_edge("format_and_lint", "structural_gate")
    graph.add_conditional_edges("structural_gate", after_structural)
    graph.add_edge("cypress_execution", "execution_analyst")
    graph.add_conditional_edges("execution_analyst", after_execution_analyst)
    graph.add_conditional_edges("independent_auditor", after_auditor)
    graph.add_conditional_edges("decision_gate", after_decision)
    graph.add_conditional_edges("repair_agent", after_repair)
    graph.add_conditional_edges("human_interrupt", after_human)
    graph.add_edge("final_report", END)
    graph.add_edge("incomplete_report", END)
    return graph.compile(checkpointer=checkpointer, name="qa_api_agents")


def _human_action(response: object) -> str:
    if isinstance(response, dict):
        return str(response.get("action", ""))
    return str(response)


def _traced(
    name: str,
    function: Callable[[QaRunState], dict[str, Any]],
    services: GraphServices,
) -> Callable[[QaRunState], dict[str, Any]]:
    @functools.wraps(function)
    def wrapped(state: QaRunState) -> dict[str, Any]:
        store = ArtifactStore(Path(state["run_dir"]))
        store.append_event({"phase": name, "status": "started"})
        try:
            role = _NODE_ROLES.get(name, "graph")
            with services.langsmith.context(
                run_id=state["run_id"],
                agent_role=role,
                profile=state["profile"],
                phase=name,
            ):
                result = function(state)
        except ProviderCapabilityError as error:
            if state.get("offline", False):
                raise
            store.append_event(
                {
                    "phase": name,
                    "status": "provider_incompatible",
                    "error_type": type(error).__name__,
                }
            )
            response = interrupt(
                {
                    "kind": "provider_incompatible",
                    "run_id": state["run_id"],
                    "phase": name,
                    "message": (
                        "The selected OpenRouter provider route cannot satisfy mandatory tools and "
                        "structured output. Run provider-probe or pin a compatible provider."
                    ),
                    "allowed_actions": ["retry_after_provider_probe", "stop"],
                }
            )
            if _human_action(response) == "retry_after_provider_probe":
                try:
                    result = function(state)
                except ProviderCapabilityError:
                    result = _provider_rejected_update()
            else:
                result = _provider_rejected_update()
        except Exception as error:
            store.append_event(
                {
                    "phase": name,
                    "status": "failed",
                    "error_type": type(error).__name__,
                    "error": sanitize_text(str(error)),
                }
            )
            raise
        store.append_event({"phase": name, "status": "completed"})
        return result

    return wrapped


def _provider_rejected_update() -> dict[str, Any]:
    problem = {
        "code": "PROVIDER-INCOMPATIBLE",
        "message": "OpenRouter route does not support the mandatory agent contract",
        "material": True,
    }
    return {
        "status": "provider_rejected",
        "decision": "incomplete",
        "active_blockers": [problem],
        "blockers": [problem],
        "events": [{"phase": "provider", "status": "rejected"}],
    }


_NODE_ROLES = {
    "discovery_shard_agent": "discovery",
    "planner_shard_agent": "planner",
    "foundation_builder": "builder",
    "resource_builder": "builder",
    "execution_analyst": "execution_analyst",
    "independent_auditor": "auditor",
    "repair_agent": "repairer",
}
