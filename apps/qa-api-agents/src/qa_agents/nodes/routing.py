"""Pure routing functions for deterministic conditional edges."""

from __future__ import annotations

from typing import Literal

from qa_agents.state import QaRunState


def unapproved_plan_change_requests(state: QaRunState) -> list[dict[str, object]]:
    approved = {
        str(item.get("target_id"))
        for item in state.get("approved_plan_change_requests", [])
        if item.get("target_id")
    }
    return [
        dict(item)
        for item in state.get("plan_change_requests", [])
        if str(item.get("target_id")) not in approved
    ]


def pending_approved_plan_change_requests(state: QaRunState) -> list[dict[str, object]]:
    implemented = set(state.get("implemented_plan_change_target_ids", []))
    return [
        dict(item)
        for item in state.get("approved_plan_change_requests", [])
        if str(item.get("target_id")) not in implemented
    ]


def after_discovery_agent(state: QaRunState) -> Literal["discovery_gate", "incomplete_report"]:
    return "incomplete_report" if state.get("status") == "provider_rejected" else "discovery_gate"


def after_planner_agent(state: QaRunState) -> Literal["manifest_gate", "incomplete_report"]:
    return "incomplete_report" if state.get("status") == "provider_rejected" else "manifest_gate"


def after_preflight(state: QaRunState) -> Literal["endpoint_inventory", "incomplete_report"]:
    return (
        "incomplete_report"
        if state.get("status") == "preflight_rejected" or state.get("decision") == "budget_exhausted"
        else "endpoint_inventory"
    )


def after_endpoint_inventory(
    state: QaRunState,
) -> Literal["discovery_shard_agent", "incomplete_report"]:
    return "incomplete_report" if state.get("decision") == "budget_exhausted" else "discovery_shard_agent"


def after_discovery_shard(
    state: QaRunState,
) -> Literal["discovery_shard_agent", "reduce_discovery", "incomplete_report"]:
    if state.get("status") == "provider_rejected" or state.get("decision") == "budget_exhausted":
        return "incomplete_report"
    if state.get("discovery_cursor", 0) < state.get("discovery_shard_count", 0):
        return "discovery_shard_agent"
    return "reduce_discovery"


def after_discovery(state: QaRunState) -> Literal["prepare_planning", "incomplete_report"]:
    return (
        "incomplete_report"
        if state.get("status") == "discovery_rejected" or state.get("decision") == "budget_exhausted"
        else "prepare_planning"
    )


def after_prepare_planning(
    state: QaRunState,
) -> Literal["planner_shard_agent", "incomplete_report"]:
    return "incomplete_report" if state.get("decision") == "budget_exhausted" else "planner_shard_agent"


def after_planning_shard(
    state: QaRunState,
) -> Literal["planner_shard_agent", "reduce_planning", "incomplete_report"]:
    if state.get("status") == "provider_rejected" or state.get("decision") == "budget_exhausted":
        return "incomplete_report"
    if state.get("planning_cursor", 0) < state.get("planning_shard_count", 0):
        return "planner_shard_agent"
    return "reduce_planning"


def after_reduce_planning(state: QaRunState) -> Literal["manifest_gate", "incomplete_report"]:
    return "incomplete_report" if state.get("status") == "provider_rejected" else "manifest_gate"


def after_manifest(state: QaRunState) -> Literal["foundation_builder", "final_report", "incomplete_report"]:
    if state.get("status") == "manifest_rejected":
        return "incomplete_report"
    if state.get("decision") == "budget_exhausted":
        return "incomplete_report"
    if state.get("condition") == "plan":
        return "final_report"
    return "foundation_builder"


def after_foundation(
    state: QaRunState,
) -> Literal["shard_work", "human_interrupt", "incomplete_report"]:
    if unapproved_plan_change_requests(state):
        return "human_interrupt"
    if state.get("status") == "foundation_rejected":
        return "incomplete_report"
    if state.get("status") == "provider_rejected":
        return "incomplete_report"
    if state.get("decision") == "budget_exhausted":
        return "incomplete_report"
    return "shard_work"


def after_merge(
    state: QaRunState,
) -> Literal["format_and_lint", "human_interrupt", "incomplete_report"]:
    if unapproved_plan_change_requests(state):
        return "human_interrupt"
    return (
        "incomplete_report"
        if state.get("status") == "builders_rejected" or state.get("decision") == "budget_exhausted"
        else "format_and_lint"
    )


def after_execution_analyst(
    state: QaRunState,
) -> Literal["independent_auditor", "incomplete_report"]:
    return (
        "incomplete_report"
        if state.get("decision") == "budget_exhausted" or state.get("status") == "provider_rejected"
        else "independent_auditor"
    )


def after_auditor(state: QaRunState) -> Literal["decision_gate", "incomplete_report"]:
    return "incomplete_report" if state.get("status") == "provider_rejected" else "decision_gate"


def after_repair(state: QaRunState) -> Literal["format_and_lint", "incomplete_report"]:
    return (
        "incomplete_report"
        if state.get("decision") in {"budget_exhausted", "incomplete"}
        or state.get("status") == "provider_rejected"
        else "format_and_lint"
    )


def after_structural(state: QaRunState) -> Literal["cypress_execution", "incomplete_report"]:
    if state.get("status") != "structural_rejected":
        return "cypress_execution"
    return "incomplete_report"


def after_decision(
    state: QaRunState,
) -> Literal["final_report", "repair_agent", "human_interrupt", "incomplete_report"]:
    decision = state.get("decision")
    if decision in {"final", "product_defect"}:
        return "final_report"
    if decision == "repair":
        return "repair_agent"
    if decision == "human":
        return "human_interrupt"
    return "incomplete_report"


def after_human(
    state: QaRunState,
) -> Literal["shard_work", "repair_agent", "final_report", "incomplete_report"]:
    action = (state.get("human_response") or {}).get("action")
    if (
        action == "approve_plan_change"
        and state.get("status") == "decision_plan_change_approved"
        and state.get("approved_plan_change_requests")
    ):
        return "repair_agent" if state.get("builder_results") else "shard_work"
    if action == "repair" and state.get("audit_ref"):
        return "repair_agent"
    if action == "accept_product_defect" and state.get("decision") == "product_defect":
        return "final_report"
    return "incomplete_report"
