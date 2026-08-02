"""Explicit cost calculations; no built-in prices that can silently go stale."""

from __future__ import annotations

from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field

from qa_agents.models.usage import UsageRecord

_MILLION = Decimal(1_000_000)


class ModelPricing(BaseModel):
    """Caller-supplied USD prices per million tokens."""

    model_config = ConfigDict(extra="forbid")

    input_per_million: Decimal = Field(ge=0)
    output_per_million: Decimal = Field(ge=0)
    cached_input_per_million: Decimal | None = Field(default=None, ge=0)
    reasoning_output_per_million: Decimal | None = Field(default=None, ge=0)


def calculate_cost(record: UsageRecord, pricing: ModelPricing) -> Decimal | None:
    """Calculate cost only when every required token dimension was reported."""

    if record.input_tokens is None or record.output_tokens is None:
        return None

    cached = record.cached_input_tokens
    if pricing.cached_input_per_million is not None and cached is None:
        return None
    if cached is not None and cached > record.input_tokens:
        return None

    reasoning = record.reasoning_tokens
    if pricing.reasoning_output_per_million is not None and reasoning is None:
        return None
    if reasoning is not None and reasoning > record.output_tokens:
        return None

    cached_tokens = cached or 0
    regular_input = record.input_tokens - cached_tokens
    regular_output = record.output_tokens - (reasoning or 0)
    amount = Decimal(regular_input) * pricing.input_per_million
    amount += Decimal(regular_output) * pricing.output_per_million
    if cached_tokens:
        cached_rate = pricing.cached_input_per_million or pricing.input_per_million
        amount += Decimal(cached_tokens) * cached_rate
    if reasoning:
        reasoning_rate = pricing.reasoning_output_per_million or pricing.output_per_million
        amount += Decimal(reasoning) * reasoning_rate
    return amount / _MILLION


def cost_per_target(total_cost: Decimal | None, target_count: int | None) -> Decimal | None:
    """Return a metric only when both cost and a positive denominator are known."""

    if total_cost is None or target_count is None or target_count <= 0:
        return None
    return total_cost / Decimal(target_count)
