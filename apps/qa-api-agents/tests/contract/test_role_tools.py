from __future__ import annotations

import json
from pathlib import Path

import pytest
from langchain_core.tools import BaseTool, StructuredTool
from pydantic import BaseModel, ValidationError

from qa_agents.config import LimitsConfig
from qa_agents.tools import ROLE_TOOL_ALLOWLISTS, ToolContext, build_role_tools

pytestmark = pytest.mark.contract

EXPECTED_ROLE_TOOLS = {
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
    "planner": (
        "read_discovery",
        "read_source",
        "read_contract",
        "write_plan_artifact",
        "write_manifest",
    ),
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


def _limits() -> LimitsConfig:
    return LimitsConfig(
        max_repair_rounds=2,
        max_command_output_bytes=4096,
        max_source_read_bytes=1024,
        max_search_results=10,
        max_files_per_patch=4,
        max_patch_bytes=8192,
        command_timeout_seconds=10,
        cypress_timeout_seconds=30,
        llm_timeout_seconds=30,
        max_llm_calls=20,
    )


def _context(tmp_path: Path) -> ToolContext:
    workspace = tmp_path / "workspace"
    backend = tmp_path / "backend"
    cypress = workspace / "cypress"
    run_dir = workspace / ".agents/state/qa-api/runs/run-1"
    snapshot = run_dir / "skill-snapshot"
    for root in (backend / "src", cypress, snapshot):
        root.mkdir(parents=True, exist_ok=True)
    (backend / "src/api.ts").write_text("export const api = true;\nsecond line\n", encoding="utf-8")
    return ToolContext(
        workspace_path=workspace,
        backend_path=backend,
        cypress_path=cypress,
        skill_snapshot_path=snapshot,
        run_dir=run_dir,
        limits=_limits(),
        owner_id="builder-a",
        owned_paths=("e2e/users",),
        ownership={"builder-a": ("e2e/users",)},
        assigned_source_paths=("src",),
    )


def test_role_allowlists_are_exact_and_constructed_in_declared_order(tmp_path: Path) -> None:
    context = _context(tmp_path)

    assert ROLE_TOOL_ALLOWLISTS == EXPECTED_ROLE_TOOLS
    for role, expected_names in EXPECTED_ROLE_TOOLS.items():
        tools = build_role_tools(role, context)
        assert tuple(tool.name for tool in tools) == expected_names
        assert len({tool.name for tool in tools}) == len(tools)


def test_every_role_tool_is_a_strict_typed_langchain_structured_tool(tmp_path: Path) -> None:
    context = _context(tmp_path)

    for role in EXPECTED_ROLE_TOOLS:
        for tool in build_role_tools(role, context):
            assert isinstance(tool, BaseTool)
            assert isinstance(tool, StructuredTool)
            schema = tool.get_input_schema()
            assert issubclass(schema, BaseModel)
            assert schema.model_json_schema().get("additionalProperties") is False


def test_role_boundaries_do_not_expose_cross_role_mutation_or_arbitrary_commands(tmp_path: Path) -> None:
    context = _context(tmp_path)
    role_names = {
        role: {tool.name for tool in build_role_tools(role, context)} for role in EXPECTED_ROLE_TOOLS
    }

    assert role_names["discovery"].isdisjoint(
        {"write_plan_artifact", "write_manifest", "apply_owned_patch", "apply_approved_patch"}
    )
    assert role_names["planner"].isdisjoint({"apply_owned_patch", "apply_approved_patch"})
    assert role_names["builder"].isdisjoint({"write_manifest", "run_readonly_check"})
    assert role_names["execution_analyst"].isdisjoint(
        {"run_readonly_check", "apply_owned_patch", "apply_approved_patch"}
    )
    assert role_names["auditor"].isdisjoint({"apply_owned_patch", "apply_approved_patch"})
    assert role_names["repairer"] == {
        "read_approved_finding",
        "read_owned_file",
        "apply_approved_patch",
    }

    for role in EXPECTED_ROLE_TOOLS:
        for tool in build_role_tools(role, context):
            properties = tool.get_input_schema().model_json_schema().get("properties", {})
            assert "argv" not in properties
            assert "environment" not in properties
            assert "executable" not in properties


def test_typed_read_tool_validates_input_and_returns_a_bounded_source_slice(tmp_path: Path) -> None:
    context = _context(tmp_path)
    discovery = {tool.name: tool for tool in build_role_tools("discovery", context)}
    read_source = discovery["read_source"]

    payload = json.loads(read_source.invoke({"path": "src/api.ts", "max_lines": 1}))

    assert payload["path"] == "src/api.ts"
    assert payload["content"] == "1: export const api = true;\n"
    assert payload["truncated"] is True
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        read_source.invoke({"path": "src/api.ts", "shell": "powershell"})
