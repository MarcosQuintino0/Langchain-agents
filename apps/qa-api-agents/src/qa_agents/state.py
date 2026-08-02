"""Compact LangGraph state and fan-out-safe reducers."""

from __future__ import annotations

from collections.abc import Mapping
from typing import Annotated, Any, TypedDict


def append_items(
    left: list[dict[str, Any]] | None, right: list[dict[str, Any]] | None
) -> list[dict[str, Any]]:
    """Append branch results and events without mutating checkpoint values."""

    return [*(left or []), *(right or [])]


def append_strings(left: list[str] | None, right: list[str] | None) -> list[str]:
    return [*(left or []), *(right or [])]


def merge_usage(
    left: dict[str, Any] | None,
    right: dict[str, Any] | None,
) -> dict[str, Any]:
    """Merge present usage numbers only; absence remains absence."""

    result: dict[str, Any] = dict(left or {})
    for key, value in (right or {}).items():
        previous = result.get(key)
        if isinstance(previous, Mapping) and isinstance(value, Mapping):
            result[key] = merge_usage(dict(previous), dict(value))
        elif isinstance(previous, (int, float)) and isinstance(value, (int, float)):
            result[key] = previous + value
        elif value is not None:
            result[key] = value
    return result


class QaRunState(TypedDict, total=False):
    run_id: str
    condition: str
    profile: str
    workspace_path: str
    backend_path: str
    cypress_path: str
    task_path: str | None
    lab_schema_path: str | None
    skill_snapshot_path: str
    skill_hash: str
    run_dir: str
    backend_hash: str
    cypress_baseline_ref: str
    execution_target_fingerprint: str
    execution_target_confirmed_fingerprint: str | None
    graphify_lock_hash: str | None
    graphify_evidence: dict[str, Any]
    offline_discovery_backend_hash_after: str | None
    endpoint_inventory_ref: str | None
    discovery_queue_ref: str | None
    discovery_index_ref: str | None
    discovery_shard_refs: list[str]
    discovery_cursor: int
    discovery_shard_count: int
    discovery_ref: str | None
    planning_queue_ref: str | None
    planning_index_ref: str | None
    planning_shard_refs: list[str]
    planning_cursor: int
    planning_shard_count: int
    coverage_plan_ref: str | None
    work_units_ref: str | None
    manifest_index_ref: str | None
    manifest_hashes: dict[str, str]
    manifest_baseline: dict[str, str]
    resources: list[str]
    pending_work_units: list[dict[str, Any]]
    foundation_owned_paths: list[str]
    foundation_result_ref: str | None
    builder_results: Annotated[list[dict[str, Any]], append_items]
    static_validation_ref: str | None
    execution_ref: str | None
    triage_ref: str | None
    audit_ref: str | None
    repair_ref: str | None
    final_report_ref: str | None
    lab_submission_ref: str | None
    lab_usage_ref: str | None
    repair_round: int
    max_repair_rounds: int
    status: str
    decision: str | None
    blockers: Annotated[list[dict[str, Any]], append_items]
    active_blockers: list[dict[str, Any]]
    usage: Annotated[dict[str, Any], merge_usage]
    shard_usage: Annotated[list[dict[str, Any]], append_items]
    events: Annotated[list[dict[str, Any]], append_items]
    changed_files: Annotated[list[str], append_strings]
    owned_paths: dict[str, list[str]]
    plan_change_requests: Annotated[list[dict[str, Any]], append_items]
    approved_plan_change_requests: list[dict[str, Any]]
    implemented_plan_change_target_ids: Annotated[list[str], append_strings]
    offline: bool
    provider_mode: str
    human_response: dict[str, Any] | None


class ResourceBranchState(TypedDict):
    run_id: str
    profile: str
    workspace_path: str
    backend_path: str
    cypress_path: str
    skill_snapshot_path: str
    skill_hash: str
    run_dir: str
    backend_hash: str
    work_unit: dict[str, Any]
    coverage_plan_ref: str
    manifest_baseline: dict[str, str]
    owned_paths: dict[str, list[str]]
    task_path: str | None
    offline: bool
    provider_mode: str
    approved_plan_change_requests: list[dict[str, Any]]
