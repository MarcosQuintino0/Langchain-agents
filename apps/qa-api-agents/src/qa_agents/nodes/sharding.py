"""Stable dynamic builder dispatch using LangGraph Send."""

from __future__ import annotations

from langgraph.types import Send

from qa_agents.state import QaRunState


def dispatch_resource_builders(state: QaRunState) -> list[Send] | str:
    units = sorted(state.get("pending_work_units", []), key=lambda item: str(item["work_unit_id"]))
    if not units:
        return "merge_gate"
    common = {
        "run_id": state["run_id"],
        "profile": state["profile"],
        "workspace_path": state["workspace_path"],
        "backend_path": state["backend_path"],
        "cypress_path": state["cypress_path"],
        "skill_snapshot_path": state["skill_snapshot_path"],
        "skill_hash": state["skill_hash"],
        "run_dir": state["run_dir"],
        "backend_hash": state["backend_hash"],
        "coverage_plan_ref": state["coverage_plan_ref"],
        "manifest_baseline": state["manifest_baseline"],
        "owned_paths": state.get("owned_paths", {}),
        "task_path": state.get("task_path"),
        "offline": state.get("offline", False),
        "provider_mode": state.get("provider_mode", "balanced"),
        "approved_plan_change_requests": state.get("approved_plan_change_requests", []),
    }
    return [Send("resource_builder", {**common, "work_unit": unit}) for unit in units]
