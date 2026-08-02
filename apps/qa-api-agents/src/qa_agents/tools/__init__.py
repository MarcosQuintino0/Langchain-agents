"""Typed LangChain tools with exact role-specific capability allowlists."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from langchain_core.tools import BaseTool, StructuredTool
from pydantic import Field

from qa_agents.artifacts import ArtifactStore
from qa_agents.config import LimitsConfig, RoleName
from qa_agents.exceptions import SecurityViolation
from qa_agents.schemas.base import ArtifactRef, StrictModel
from qa_agents.schemas.coverage import Category
from qa_agents.schemas.repair import ApprovedFinding
from qa_agents.schemas.work_units import PlanChangeRequest, WorkUnit
from qa_agents.tools.commands import CommandRunner, QaCommandService
from qa_agents.tools.filesystem import (
    PathBoundary,
    is_within,
    manifest_hashes,
    paths_overlap,
    validate_ownership_map,
)
from qa_agents.tools.graphify import GraphAffectedInput, GraphifyService, GraphQueryInput
from qa_agents.tools.security import reject_sensitive_path, sanitize_text, secure_tree_hash
from qa_agents.tools.source_reading import (
    ContractReadInput,
    EmptyInput,
    SearchSourceInput,
    SourceAccess,
    SourceReadInput,
)
from qa_agents.tools.workspace_writing import (
    ApprovedPatchInput,
    FindingReadInput,
    ManifestWriteInput,
    OwnedPatchInput,
    PlanArtifactWriteInput,
    PlanChangeInput,
    WorkspaceWriter,
)

ROLE_TOOL_ALLOWLISTS: dict[RoleName, tuple[str, ...]] = {
    "discovery": (
        "graphify_check",
        "graphify_reindex",
        "graphify_query",
        "graphify_affected",
        "search_source",
        "read_source",
        "read_contract",
        "read_migration",
    ),
    "planner": ("read_discovery", "read_source", "read_contract", "write_plan_artifact", "write_manifest"),
    "builder": (
        "read_work_unit",
        "read_assigned_source",
        "read_owned_file",
        "apply_owned_patch",
        "request_plan_change",
    ),
    "execution_analyst": ("read_backend", "read_specs", "read_reports"),
    "auditor": ("read_backend", "read_plan", "read_specs", "read_reports", "run_readonly_check"),
    "repairer": ("read_approved_finding", "read_owned_file", "apply_approved_patch"),
}


class PlanReadInput(StrictModel):
    name: Literal["coverage_plan", "work_units"] = "coverage_plan"


class ReportReadInput(StrictModel):
    name: Literal["static_validation", "execution", "triage", "audit", "repair"]


class ReadonlyCheckInput(StrictModel):
    check: Literal["git_diff", "node_check", "structural_gate", "coverage"]
    path: str = Field(default=".", min_length=1, max_length=1024)


@dataclass(slots=True)
class ToolContext:
    """All public roots and immutable authority passed to one agent invocation."""

    workspace_path: Path
    backend_path: Path
    cypress_path: Path
    skill_snapshot_path: Path
    run_dir: Path
    limits: LimitsConfig
    task_path: Path | None = None
    artifact_store: ArtifactStore | None = None
    artifact_refs: dict[str, str | ArtifactRef] = field(default_factory=dict)
    owner_id: str = "reader"
    owned_paths: tuple[str, ...] = ()
    ownership: dict[str, tuple[str, ...]] = field(default_factory=dict)
    assigned_source_paths: tuple[str, ...] = ()
    work_unit: WorkUnit | None = None
    approved_findings: dict[str, ApprovedFinding] = field(default_factory=dict)
    expected_backend_hash: str | None = None
    manifest_baseline: dict[str, str] | None = None
    plan_change_requests: list[PlanChangeRequest] = field(default_factory=list)

    def __post_init__(self) -> None:
        self.workspace_path = self.workspace_path.resolve(strict=True)
        self.backend_path = self.backend_path.resolve(strict=True)
        self.cypress_path = self.cypress_path.resolve(strict=True)
        self.skill_snapshot_path = self.skill_snapshot_path.resolve(strict=True)
        self.run_dir = self.run_dir.resolve(strict=True)
        if self.task_path is not None:
            self.task_path = self.task_path.resolve(strict=True)
        for path in (self.workspace_path, self.backend_path, self.cypress_path, self.run_dir):
            reject_sensitive_path(path)
        if self.task_path is not None:
            reject_sensitive_path(self.task_path)
        if not is_within(self.workspace_path, self.cypress_path):
            raise SecurityViolation("Cypress project must be inside the public workspace")
        if not is_within(self.workspace_path, self.run_dir):
            raise SecurityViolation("Run state must be inside the public workspace")
        if not is_within(self.run_dir, self.skill_snapshot_path):
            raise SecurityViolation("Skill snapshot must be inside the immutable run state")
        if paths_overlap(self.backend_path, self.cypress_path):
            raise SecurityViolation("Writable Cypress project overlaps the read-only backend")
        if paths_overlap(self.backend_path, self.run_dir):
            raise SecurityViolation("Run state overlaps the read-only backend")
        if (
            self.artifact_store is not None
            and self.artifact_store.run_dir.resolve(strict=True) != self.run_dir
        ):
            raise SecurityViolation("Artifact store belongs to a different run directory")
        validate_ownership_map(self.ownership)
        if self.expected_backend_hash is None:
            self.expected_backend_hash = secure_tree_hash(self.backend_path)
        if self.manifest_baseline is None:
            self.manifest_baseline = manifest_hashes(self.cypress_path)

    @property
    def runner(self) -> CommandRunner:
        return CommandRunner(
            allowed_roots=(
                self.workspace_path,
                self.backend_path,
                self.cypress_path,
                self.run_dir,
                self.skill_snapshot_path,
            ),
            timeout_seconds=self.limits.command_timeout_seconds,
            max_output_bytes=self.limits.max_command_output_bytes,
        )

    @property
    def source(self) -> SourceAccess:
        return SourceAccess(
            workspace=PathBoundary(self.workspace_path),
            backend=PathBoundary(self.backend_path),
            cypress=PathBoundary(self.cypress_path),
            task_path=self.task_path,
            runner=self.runner,
            max_read_bytes=self.limits.max_source_read_bytes,
            max_search_results=self.limits.max_search_results,
        )

    @property
    def graphify(self) -> GraphifyService:
        assert self.expected_backend_hash is not None
        return GraphifyService(
            workspace=self.workspace_path,
            backend=self.backend_path,
            skill_snapshot=self.skill_snapshot_path,
            runner=self.runner,
            expected_backend_hash=self.expected_backend_hash,
        )

    @property
    def commands(self) -> QaCommandService:
        return QaCommandService(
            runner=self.runner,
            workspace=self.workspace_path,
            cypress=self.cypress_path,
            run_dir=self.run_dir,
            skill_snapshot=self.skill_snapshot_path,
            cypress_timeout_seconds=self.limits.cypress_timeout_seconds,
        )

    @property
    def writer(self) -> WorkspaceWriter:
        assert self.expected_backend_hash is not None
        assert self.manifest_baseline is not None
        return WorkspaceWriter(
            cypress=self.cypress_path,
            backend=self.backend_path,
            owner_id=self.owner_id,
            owned_paths=self.owned_paths,
            ownership=self.ownership,
            expected_backend_hash=self.expected_backend_hash,
            max_files_per_patch=self.limits.max_files_per_patch,
            max_patch_bytes=self.limits.max_patch_bytes,
            artifact_store=self.artifact_store,
            manifest_baseline=self.manifest_baseline,
            approved_findings=self.approved_findings,
            plan_change_requests=self.plan_change_requests,
        )

    def read_artifact(self, *keys: str) -> str:
        if self.artifact_store is None:
            raise SecurityViolation("No artifact store was configured for this role")
        for key in keys:
            reference = self.artifact_refs.get(key)
            if reference is not None:
                parsed = (
                    reference
                    if isinstance(reference, ArtifactRef)
                    else ArtifactRef.model_validate_json(reference)
                )
                PathBoundary(self.run_dir).existing(parsed.path)
                payload = self.artifact_store.read_json(parsed)
                return sanitize_text(json.dumps(payload, ensure_ascii=False))
        raise SecurityViolation("Requested run artifact is unavailable")


def build_role_tools(role: RoleName, context: ToolContext) -> list[BaseTool]:
    """Construct only the tools in the role's immutable allowlist."""

    factories = _tool_factories(context)
    allowed = ROLE_TOOL_ALLOWLISTS[role]
    missing = [name for name in allowed if name not in factories]
    if missing:
        raise SecurityViolation(f"Role tool implementation missing: {', '.join(missing)}")
    return [factories[name]() for name in allowed]


def tools_for_role(role: RoleName, context: ToolContext) -> list[BaseTool]:
    """Compatibility alias for agent factories."""

    return build_role_tools(role, context)


def _tool_factories(context: ToolContext) -> dict[str, Any]:
    def structured(name: str, description: str, schema: type[StrictModel], function: Any) -> BaseTool:
        return StructuredTool.from_function(
            func=function,
            name=name,
            description=description,
            args_schema=schema,
            infer_schema=False,
        )

    def graphify_check() -> str:
        return json.dumps(context.graphify.check(), ensure_ascii=False)

    def graphify_reindex() -> str:
        return json.dumps(context.graphify.reindex(), ensure_ascii=False)

    def graphify_query(symbol: str, budget: int | None = None) -> str:
        return json.dumps(
            context.graphify.query(GraphQueryInput(symbol=symbol, budget=budget)),
            ensure_ascii=False,
        )

    def graphify_affected(entity: str) -> str:
        return json.dumps(context.graphify.affected(GraphAffectedInput(entity=entity)), ensure_ascii=False)

    def search_source(pattern: str, path: str | None = None, max_results: int | None = None) -> str:
        return context.source.search_backend(
            SearchSourceInput(pattern=pattern, path=path, max_results=max_results)
        )

    def read_source(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        return context.source.read_backend(
            SourceReadInput(path=path, start_line=start_line, max_lines=max_lines)
        )

    def read_contract(
        path: str,
        start_line: int = 1,
        max_lines: int = 200,
        scope: Literal["workspace", "backend", "task"] = "workspace",
    ) -> str:
        return context.source.read_contract(
            ContractReadInput(path=path, start_line=start_line, max_lines=max_lines, scope=scope)
        )

    def read_migration(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        return context.source.read_migration(
            SourceReadInput(path=path, start_line=start_line, max_lines=max_lines)
        )

    def read_discovery() -> str:
        return context.read_artifact("discovery", "discovery_ref")

    def write_plan_artifact(name: str, payload: dict[str, Any]) -> str:
        return context.writer.write_plan_artifact(PlanArtifactWriteInput(name=name, payload=payload))

    def write_manifest(path: str, payload: dict[str, Any]) -> str:
        result = context.writer.write_manifest(ManifestWriteInput(path=path, payload=payload))
        context.manifest_baseline = manifest_hashes(context.cypress_path)
        return json.dumps(result, ensure_ascii=False)

    def read_work_unit() -> str:
        if context.work_unit is None:
            raise SecurityViolation("No work unit was assigned")
        return context.work_unit.model_dump_json()

    def read_assigned_source(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        if not context.assigned_source_paths:
            raise SecurityViolation("Work unit has no assigned backend source paths")
        return context.source.read_backend(
            SourceReadInput(path=path, start_line=start_line, max_lines=max_lines),
            assigned_paths=context.assigned_source_paths,
        )

    def read_owned_file(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        readable_paths = context.owned_paths
        if context.owner_id == "repairer":
            readable_paths = tuple(
                owned_path
                for finding in context.approved_findings.values()
                for owned_path in finding.owned_paths
            )
        return context.source.read_cypress(
            SourceReadInput(path=path, start_line=start_line, max_lines=max_lines),
            owned_paths=readable_paths,
        )

    def apply_owned_patch(patches: list[dict[str, Any]]) -> str:
        result = context.writer.apply_owned(OwnedPatchInput.model_validate({"patches": patches}))
        return json.dumps(result, ensure_ascii=False)

    def request_plan_change(
        target_id: str,
        endpoint_id: str,
        category: Category,
        spec_path: str,
        reason: str,
        normative_effect: str,
        evidence: str,
        requires_replan: bool = False,
    ) -> str:
        result = context.writer.request_plan_change(
            PlanChangeInput(
                target_id=target_id,
                endpoint_id=endpoint_id,
                category=category,
                spec_path=spec_path,
                reason=reason,
                normative_effect=normative_effect,
                evidence=evidence,
                requires_replan=requires_replan,
            )
        )
        return json.dumps(result, ensure_ascii=False)

    def read_backend(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        return read_source(path, start_line, max_lines)

    def read_specs(path: str, start_line: int = 1, max_lines: int = 200) -> str:
        return context.source.read_cypress(
            SourceReadInput(path=path, start_line=start_line, max_lines=max_lines)
        )

    def read_plan(name: str = "coverage_plan") -> str:
        values = PlanReadInput(name=name)
        if values.name == "coverage_plan":
            return context.read_artifact("coverage_plan", "coverage_plan_ref")
        return context.read_artifact("work_units", "work_units_ref")

    def read_reports(name: str) -> str:
        values = ReportReadInput(name=name)
        return context.read_artifact(values.name, f"{values.name}_ref")

    def run_readonly_check(check: str, path: str = ".") -> str:
        values = ReadonlyCheckInput(check=check, path=path)
        if values.check == "git_diff":
            result = context.commands.git_diff(values.path)
        elif values.check == "node_check":
            result = context.commands.node_check(values.path)
        elif values.check == "structural_gate":
            result = context.commands.structural_gate(values.path)
        else:
            result = context.commands.coverage_report(values.path)
        return result.model_dump_json()

    def read_approved_finding(finding_id: str) -> str:
        return context.writer.approved_finding(FindingReadInput(finding_id=finding_id))

    def apply_approved_patch(finding_id: str, patches: list[dict[str, Any]]) -> str:
        result = context.writer.apply_approved(
            ApprovedPatchInput.model_validate({"finding_id": finding_id, "patches": patches})
        )
        return json.dumps(result, ensure_ascii=False)

    return {
        "graphify_check": lambda: structured(
            "graphify_check", "Validate the canonical qa-reindex cache and lock.", EmptyInput, graphify_check
        ),
        "graphify_reindex": lambda: structured(
            "graphify_reindex",
            "Regenerate the canonical graph for the one confirmed backend through qa-reindex.",
            EmptyInput,
            graphify_reindex,
        ),
        "graphify_query": lambda: structured(
            "graphify_query",
            "Query a code symbol in the locked Graphify graph.",
            GraphQueryInput,
            graphify_query,
        ),
        "graphify_affected": lambda: structured(
            "graphify_affected",
            "Find depth-one inverse dependents of an entity in the locked graph.",
            GraphAffectedInput,
            graphify_affected,
        ),
        "search_source": lambda: structured(
            "search_source",
            "Bounded ripgrep search in the read-only backend.",
            SearchSourceInput,
            search_source,
        ),
        "read_source": lambda: structured(
            "read_source",
            "Read a bounded line slice from the read-only backend.",
            SourceReadInput,
            read_source,
        ),
        "read_contract": lambda: structured(
            "read_contract", "Read a bounded public contract or task file.", ContractReadInput, read_contract
        ),
        "read_migration": lambda: structured(
            "read_migration",
            "Read a bounded backend migration or schema source.",
            SourceReadInput,
            read_migration,
        ),
        "read_discovery": lambda: structured(
            "read_discovery", "Read the immutable discovery artifact.", EmptyInput, read_discovery
        ),
        "write_plan_artifact": lambda: structured(
            "write_plan_artifact",
            "Write one planner-owned JSON artifact through the artifact store.",
            PlanArtifactWriteInput,
            write_plan_artifact,
        ),
        "write_manifest": lambda: structured(
            "write_manifest",
            "Write a planner-owned coverage manifest before specs.",
            ManifestWriteInput,
            write_manifest,
        ),
        "read_work_unit": lambda: structured(
            "read_work_unit", "Read only the assigned resource work unit.", EmptyInput, read_work_unit
        ),
        "read_assigned_source": lambda: structured(
            "read_assigned_source",
            "Read a bounded backend source path assigned to this builder.",
            SourceReadInput,
            read_assigned_source,
        ),
        "read_owned_file": lambda: structured(
            "read_owned_file",
            "Read a bounded file inside this writer's owned paths.",
            SourceReadInput,
            read_owned_file,
        ),
        "apply_owned_patch": lambda: structured(
            "apply_owned_patch",
            "Apply complete-file patches only to exclusively owned paths.",
            OwnedPatchInput,
            apply_owned_patch,
        ),
        "request_plan_change": lambda: structured(
            "request_plan_change",
            "Record a plan change request without mutating the plan.",
            PlanChangeInput,
            request_plan_change,
        ),
        "read_backend": lambda: structured(
            "read_backend",
            "Read a bounded source slice from the read-only backend.",
            SourceReadInput,
            read_backend,
        ),
        "read_specs": lambda: structured(
            "read_specs", "Read a bounded Cypress spec or support file.", SourceReadInput, read_specs
        ),
        "read_plan": lambda: structured(
            "read_plan", "Read the immutable coverage plan or work-units artifact.", PlanReadInput, read_plan
        ),
        "read_reports": lambda: structured(
            "read_reports",
            "Read one immutable execution, triage, audit, or repair report.",
            ReportReadInput,
            read_reports,
        ),
        "run_readonly_check": lambda: structured(
            "run_readonly_check",
            "Run one deterministic read-only check from a fixed allowlist.",
            ReadonlyCheckInput,
            run_readonly_check,
        ),
        "read_approved_finding": lambda: structured(
            "read_approved_finding",
            "Read one finding explicitly approved for repair.",
            FindingReadInput,
            read_approved_finding,
        ),
        "apply_approved_patch": lambda: structured(
            "apply_approved_patch",
            "Apply patches only for one approved finding and its owned paths.",
            ApprovedPatchInput,
            apply_approved_patch,
        ),
    }


__all__ = [
    "ROLE_TOOL_ALLOWLISTS",
    "ToolContext",
    "build_role_tools",
    "tools_for_role",
]
