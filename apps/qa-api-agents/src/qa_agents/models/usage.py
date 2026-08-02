"""Provider-neutral usage extraction and honest aggregation."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from decimal import Decimal, InvalidOperation
from typing import Any

from langchain_core.messages import AIMessage
from pydantic import BaseModel, ConfigDict, Field


class UsageRecord(BaseModel):
    """Usage for one LLM call; absent provider values stay ``None``."""

    model_config = ConfigDict(extra="forbid")

    call_id: str
    run_id: str
    agent_role: str
    phase: str | None = None
    requested_model: str | None = None
    effective_model: str | None = None
    provider: str | None = None
    endpoint: str | None = None
    reasoning_effort: str | None = None
    input_tokens: int | None = Field(default=None, ge=0)
    cached_input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    reasoning_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    cost: Decimal | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    retries: int | None = Field(default=None, ge=0)
    tool_calls: tuple[str, ...] = ()
    finish_reason: str | None = None


class UsageTotals(BaseModel):
    """Known totals plus explicit counts of records where data was absent."""

    calls: int = Field(ge=0)
    input_tokens: int | None = Field(default=None, ge=0)
    cached_input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    reasoning_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)
    cost: Decimal | None = Field(default=None, ge=0)
    duration_seconds: float | None = Field(default=None, ge=0)
    retries: int | None = Field(default=None, ge=0)
    missing: dict[str, int] = Field(default_factory=dict)


class UsageAggregate(BaseModel):
    totals: UsageTotals
    by_agent: dict[str, UsageTotals] = Field(default_factory=dict)
    by_phase: dict[str, UsageTotals] = Field(default_factory=dict)


def _known_int(mapping: Mapping[str, Any], key: str) -> int | None:
    if key not in mapping or mapping[key] is None:
        return None
    value = mapping[key]
    if isinstance(value, bool):
        return None
    try:
        converted = int(value)
    except (TypeError, ValueError):
        return None
    return converted if converted >= 0 else None


def _known_decimal(value: object) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        converted = Decimal(str(value))
    except (InvalidOperation, ValueError):
        return None
    return converted if converted >= 0 else None


def _first_text(mapping: Mapping[str, Any], *keys: str) -> str | None:
    for key in keys:
        value = mapping.get(key)
        if isinstance(value, str) and value:
            return value
    return None


def usage_from_message(
    message: AIMessage,
    *,
    call_id: str,
    run_id: str,
    agent_role: str,
    phase: str | None = None,
    requested_model: str | None = None,
    reasoning_effort: str | None = None,
    duration_seconds: float | None = None,
    retries: int | None = None,
    llm_output: Mapping[str, Any] | None = None,
) -> UsageRecord:
    """Extract standardized metadata without deriving unreported token counts."""

    usage: Mapping[str, Any] = message.usage_metadata or {}
    input_details = usage.get("input_token_details")
    output_details = usage.get("output_token_details")
    input_details = input_details if isinstance(input_details, Mapping) else {}
    output_details = output_details if isinstance(output_details, Mapping) else {}
    response = message.response_metadata
    output = llm_output or {}

    cost = _known_decimal(response.get("cost"))
    if cost is None:
        token_usage = output.get("token_usage")
        if isinstance(token_usage, Mapping):
            cost = _known_decimal(token_usage.get("cost"))

    effective_model = _first_text(response, "model_name", "model", "model_id")
    if effective_model is None:
        effective_model = _first_text(output, "model_name", "model", "model_id")
    provider = _first_text(response, "provider", "provider_name", "provider_slug")
    if provider is None:
        provider = _first_text(output, "provider", "provider_name", "provider_slug")
    endpoint = _first_text(response, "endpoint", "endpoint_id", "provider_endpoint")
    if endpoint is None:
        endpoint = _first_text(output, "endpoint", "endpoint_id", "provider_endpoint")

    return UsageRecord(
        call_id=call_id,
        run_id=run_id,
        agent_role=agent_role,
        phase=phase,
        requested_model=requested_model,
        effective_model=effective_model,
        provider=provider,
        endpoint=endpoint,
        reasoning_effort=reasoning_effort,
        input_tokens=_known_int(usage, "input_tokens"),
        cached_input_tokens=_known_int(input_details, "cache_read"),
        output_tokens=_known_int(usage, "output_tokens"),
        reasoning_tokens=_known_int(output_details, "reasoning"),
        total_tokens=_known_int(usage, "total_tokens"),
        cost=cost,
        duration_seconds=duration_seconds,
        retries=retries,
        tool_calls=tuple(call.get("name", "unknown") for call in message.tool_calls),
        finish_reason=_first_text(response, "native_finish_reason", "finish_reason"),
    )


_TOTAL_FIELDS = (
    "input_tokens",
    "cached_input_tokens",
    "output_tokens",
    "reasoning_tokens",
    "total_tokens",
    "cost",
    "duration_seconds",
    "retries",
)


def _totals(records: list[UsageRecord]) -> UsageTotals:
    values: dict[str, Any] = {"calls": len(records), "missing": {}}
    for field_name in _TOTAL_FIELDS:
        known = [getattr(record, field_name) for record in records if getattr(record, field_name) is not None]
        missing = len(records) - len(known)
        values[field_name] = sum(known) if known else None
        if missing:
            values["missing"][field_name] = missing
    return UsageTotals.model_validate(values)


def aggregate_usage(records: Iterable[UsageRecord]) -> UsageAggregate:
    """Aggregate only known values and expose every incomplete dimension."""

    materialized = list(records)
    by_agent: defaultdict[str, list[UsageRecord]] = defaultdict(list)
    by_phase: defaultdict[str, list[UsageRecord]] = defaultdict(list)
    for record in materialized:
        by_agent[record.agent_role].append(record)
        by_phase[record.phase or "unassigned"].append(record)
    return UsageAggregate(
        totals=_totals(materialized),
        by_agent={key: _totals(group) for key, group in sorted(by_agent.items())},
        by_phase={key: _totals(group) for key, group in sorted(by_phase.items())},
    )
