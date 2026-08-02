"""Sanitized local tracing and deterministic report materialization."""

from __future__ import annotations

import csv
import json
import os
import re
from collections import Counter, defaultdict
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from threading import Lock
from typing import Any, Self
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

from qa_agents.logging import EVENT_FILE_LOCK
from qa_agents.models.usage import UsageRecord, UsageTotals, aggregate_usage
from qa_agents.observability.costs import cost_per_target

REDACTED = "[REDACTED]"
_SENSITIVE_KEY = re.compile(
    r"(?i)(api[_-]?key|authorization|cookie|credential|password|secret|access[_-]?token|"
    r"refresh[_-]?token|^prompt(?:s|_.*)?$|^messages$|^(?:input|output)$|(?:request|response)_body)"
)
_VAULT_OR_ENV = re.compile(r"(?i)(?:^|[\\/])(?:vault|\.env)(?:$|[\\/\.])")
_SECRET_PATTERNS = (
    re.compile(r"sk-or-[A-Za-z0-9_-]+", re.IGNORECASE),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+"),
    re.compile(r"(?i)(api[_ -]?key\s*[:=]\s*)\S+"),
    re.compile(r"(?i)(password\s*[:=]\s*)\S+"),
)


def sanitize_text(value: str, *, limit: int = 2048) -> str:
    """Redact common secrets and private lab paths, then bound output size."""

    text = value.replace("\x00", "")
    if _VAULT_OR_ENV.search(text):
        return "[REDACTED_PATH]"
    for pattern in _SECRET_PATTERNS:
        text = pattern.sub(lambda match: f"{match.group(1) if match.lastindex else ''}{REDACTED}", text)
    if len(text) > limit:
        return f"{text[:limit]}...[TRUNCATED:{len(text) - limit}]"
    return text


def sanitize_data(value: object, *, depth: int = 0) -> Any:
    """Recursively produce a JSON-safe, bounded, secret-free value."""

    if depth > 8:
        return "[MAX_DEPTH]"
    if isinstance(value, SecretStr):
        return REDACTED
    if isinstance(value, BaseException):
        return {"type": type(value).__name__, "message": sanitize_text(str(value), limit=500)}
    if isinstance(value, BaseModel):
        return sanitize_data(value.model_dump(mode="json"), depth=depth + 1)
    if isinstance(value, Mapping):
        sanitized: dict[str, Any] = {}
        for index, (raw_key, item) in enumerate(value.items()):
            if index >= 100:
                sanitized["[TRUNCATED_ITEMS]"] = len(value) - 100
                break
            key = sanitize_text(str(raw_key), limit=120)
            sanitized[key] = REDACTED if _SENSITIVE_KEY.search(key) else sanitize_data(item, depth=depth + 1)
        return sanitized
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray)):
        items = list(value)
        sanitized_items = [sanitize_data(item, depth=depth + 1) for item in items[:100]]
        if len(items) > 100:
            sanitized_items.append(f"[TRUNCATED_ITEMS:{len(items) - 100}]")
        return sanitized_items
    if isinstance(value, bytes | bytearray):
        return f"[BINARY:{len(value)}]"
    if isinstance(value, Path):
        return sanitize_text(str(value))
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, str):
        return sanitize_text(value)
    if value is None or isinstance(value, int | float | bool):
        return value
    return sanitize_text(str(value))


class TraceEvent(BaseModel):
    """One local event. Prompt and response bodies are intentionally absent."""

    model_config = ConfigDict(extra="forbid")

    event_id: str = Field(default_factory=lambda: str(uuid4()))
    timestamp: datetime = Field(default_factory=lambda: datetime.now(UTC))
    event_type: str
    kind: str | None = None
    run_id: str
    agent_role: str | None = None
    phase: str | None = None
    requested_model: str | None = None
    effective_model: str | None = None
    provider: str | None = None
    endpoint: str | None = None
    reasoning_effort: str | None = None
    duration_seconds: float | None = Field(default=None, ge=0)
    retries: int | None = Field(default=None, ge=0)
    tool_calls: tuple[str, ...] = ()
    finish_reason: str | None = None
    status: str | None = None
    usage: UsageRecord | None = None
    error: dict[str, Any] | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)

    @field_validator("error", "metadata", mode="before")
    @classmethod
    def sanitize_mapping(cls, value: object) -> object:
        if value is None:
            return None
        sanitized = sanitize_data(value)
        if not isinstance(sanitized, dict):
            raise ValueError("trace mapping must be an object")
        return sanitized

    @model_validator(mode="after")
    def usage_matches_event(self) -> Self:
        if self.usage is not None and self.usage.run_id != self.run_id:
            raise ValueError("usage run_id must match event run_id")
        return self


class LocalTraceWriter:
    """Append NDJSON during a run and materialize all required local reports."""

    def __init__(self, output_dir: Path | str, run_id: str) -> None:
        self.output_dir = Path(output_dir).resolve()
        self.run_id = run_id
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.events_path = self.output_dir / "events.ndjson"
        self._lock = Lock()
        self._load_existing()

    def _load_existing(self) -> list[TraceEvent]:
        if not self.events_path.exists():
            return []
        events: list[TraceEvent] = []
        with EVENT_FILE_LOCK, self.events_path.open("r", encoding="utf-8") as stream:
            for line_number, line in enumerate(stream, start=1):
                if not line.strip():
                    continue
                try:
                    event = TraceEvent.model_validate_json(line)
                except Exception as exc:
                    raise ValueError(f"invalid local trace at line {line_number}") from exc
                if event.run_id != self.run_id:
                    raise ValueError("local trace contains a different run_id")
                events.append(event)
        return events

    @property
    def events(self) -> tuple[TraceEvent, ...]:
        with self._lock:
            return tuple(self._load_existing())

    def record(self, event: TraceEvent | Mapping[str, Any]) -> TraceEvent:
        parsed = event if isinstance(event, TraceEvent) else TraceEvent.model_validate(event)
        if parsed.run_id != self.run_id:
            raise ValueError("event run_id does not match writer run_id")
        payload = json.dumps(
            sanitize_data(parsed.model_dump(mode="json")),
            ensure_ascii=False,
            separators=(",", ":"),
            sort_keys=True,
        )
        with (
            self._lock,
            EVENT_FILE_LOCK,
            self.events_path.open("a", encoding="utf-8", newline="\n") as stream,
        ):
            stream.write(f"{payload}\n")
            stream.flush()
            os.fsync(stream.fileno())
        return parsed

    def emit(self, event_type: str, **values: Any) -> TraceEvent:
        return self.record(TraceEvent(event_type=event_type, run_id=self.run_id, **values))

    def _atomic_json(self, filename: str, value: object) -> Path:
        target = self.output_dir / filename
        temporary = self.output_dir / f".{filename}.{uuid4().hex}.tmp"
        payload = json.dumps(sanitize_data(value), ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        temporary.write_text(payload, encoding="utf-8", newline="\n")
        os.replace(temporary, target)
        return target

    def _write_usage_csv(self, records: list[UsageRecord]) -> Path:
        target = self.output_dir / "usage.csv"
        temporary = self.output_dir / f".usage.csv.{uuid4().hex}.tmp"
        fieldnames = list(UsageRecord.model_fields)
        with temporary.open("w", encoding="utf-8", newline="") as stream:
            writer = csv.DictWriter(stream, fieldnames=fieldnames, lineterminator="\n")
            writer.writeheader()
            for record in records:
                row = record.model_dump(mode="json")
                row["tool_calls"] = ";".join(record.tool_calls)
                writer.writerow({key: "" if value is None else value for key, value in row.items()})
        os.replace(temporary, target)
        return target

    def finalize(
        self,
        *,
        status: str | None = None,
        targets_implemented: int | None = None,
        targets_approved: int | None = None,
    ) -> dict[str, Path]:
        """Write usage, trajectory, and summary from the immutable event sequence."""

        events = list(self.events)
        records = [event.usage for event in events if event.usage is not None]
        usage = aggregate_usage(records)
        usage_payload = {
            "schema_version": 1,
            "run_id": self.run_id,
            "records": [record.model_dump(mode="json") for record in records],
            "aggregate": usage.model_dump(mode="json"),
        }
        usage_json = self._atomic_json("usage.json", usage_payload)
        usage_csv = self._write_usage_csv(records)

        trajectory = {
            "schema_version": 1,
            "run_id": self.run_id,
            "events": [
                {
                    "sequence": index,
                    "event_id": event.event_id,
                    "timestamp": event.timestamp,
                    "event_type": event.event_type,
                    "agent_role": event.agent_role,
                    "phase": event.phase,
                    "status": event.status,
                    "tool_calls": event.tool_calls,
                }
                for index, event in enumerate(events, start=1)
            ],
        }
        trajectory_json = self._atomic_json("trajectory.json", trajectory)

        event_counts = Counter(event.event_type for event in events)
        errors_by_agent: Counter[str] = Counter(
            event.agent_role or "unassigned" for event in events if event.error is not None
        )
        calls_by_agent: defaultdict[str, int] = defaultdict(int)
        for record in records:
            calls_by_agent[record.agent_role] += 1
        roles = sorted(
            {event.agent_role or "unassigned" for event in events}
            | set(usage.by_agent)
            | set(errors_by_agent)
        )
        total_cost = usage.totals.cost
        summary = {
            "schema_version": 1,
            "run_id": self.run_id,
            "status": status,
            "event_count": len(events),
            "event_types": dict(sorted(event_counts.items())),
            "llm_calls": len(records),
            "errors": sum(errors_by_agent.values()),
            "agents": {
                role: {
                    "llm_calls": calls_by_agent.get(role, 0),
                    "errors": errors_by_agent.get(role, 0),
                    "usage": usage.by_agent.get(role, UsageTotals(calls=0)).model_dump(mode="json"),
                }
                for role in roles
            },
            "cost_by_phase": {phase: totals.cost for phase, totals in usage.by_phase.items()},
            "cost_per_target_implemented": cost_per_target(total_cost, targets_implemented),
            "cost_per_target_approved": cost_per_target(total_cost, targets_approved),
            "usage": usage.totals.model_dump(mode="json"),
        }
        summary_json = self._atomic_json("run-summary.json", summary)
        return {
            "events": self.events_path,
            "usage_json": usage_json,
            "usage_csv": usage_csv,
            "trajectory": trajectory_json,
            "run_summary": summary_json,
        }
