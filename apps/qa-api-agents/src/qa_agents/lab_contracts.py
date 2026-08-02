"""Canonical public-laboratory contracts and deterministic exporters.

This module deliberately knows only public inputs.  Schema discovery uses an
exact, non-recursive candidate list, Cypress traceability is reconstructed from
the generated public specs, and usage export copies no prompt or response body.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum
from pathlib import Path
from typing import Annotated, Any, Literal, Self

from jsonschema import Draft202012Validator, FormatChecker
from jsonschema.exceptions import SchemaError
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator, model_validator

from qa_agents.artifacts import atomic_write, canonical_json, sha256_file
from qa_agents.models.usage import UsageRecord
from qa_agents.observability.local_trace import TraceEvent
from qa_agents.path_safety import reject_sensitive_path
from qa_agents.schemas.base import normalize_public_relative_path
from qa_agents.schemas.coverage import Category, CoveragePlan, CoverageTarget, TargetStatus
from qa_agents.schemas.discovery import DiscoveryReport
from qa_agents.schemas.execution import CypressExecutionReport, ExecutionAnalysis

RUN_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{2,95}$")
LAB_TAG_PATTERN = re.compile(r"^@[-_a-zA-Z0-9:.{/}]+$")
_TARGET_TAG_VALUE = re.compile(r"^[-_a-zA-Z0-9:.{/}]+$")
_DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema"
_MAX_SCHEMA_BYTES = 1_048_576


class LabContractError(ValueError):
    """A public contract could not be located, verified, or materialized."""


def validate_run_id(value: str) -> str:
    """Validate the one run/thread identifier accepted by the public lab."""

    if not isinstance(value, str) or RUN_ID_PATTERN.fullmatch(value) is None:
        raise LabContractError("run ID must match ^[a-z0-9][a-z0-9-]{2,95}$")
    return value


class _LabModel(BaseModel):
    model_config = ConfigDict(
        extra="forbid",
        strict=True,
        populate_by_name=True,
        validate_assignment=True,
        str_strip_whitespace=True,
    )


class LabMethod(StrEnum):
    GET = "GET"
    POST = "POST"
    PUT = "PUT"
    PATCH = "PATCH"
    DELETE = "DELETE"
    HEAD = "HEAD"
    OPTIONS = "OPTIONS"


class LabCategory(StrEnum):
    CAT01 = "CAT01"
    CAT02 = "CAT02"
    CAT03 = "CAT03"
    CAT04 = "CAT04"
    CAT05 = "CAT05"
    CAT06 = "CAT06"
    CAT07 = "CAT07"
    CAT08 = "CAT08"
    CAT09 = "CAT09"
    CAT10 = "CAT10"
    CAT11 = "CAT11"
    CAT12 = "CAT12"


class LabScenarioStatus(StrEnum):
    IMPLEMENTED = "implemented"
    NOT_APPLICABLE = "not_applicable"
    BLOCKED = "blocked"


class LabAvailability(StrEnum):
    AVAILABLE = "available"
    PARTIAL = "partial"
    UNAVAILABLE = "unavailable"


class LabReferenceKind(StrEnum):
    BACKEND = "backend"
    CONTRACT = "contract"
    OTHER = "other"


ShortText = Annotated[str, StringConstraints(min_length=1, max_length=500)]
LongText = Annotated[str, StringConstraints(min_length=3, max_length=1000)]
DescriptionText = Annotated[str, StringConstraints(min_length=10, max_length=1000)]
LabTag = Annotated[str, StringConstraints(pattern=r"^@[-_a-zA-Z0-9:.{/}]+$")]
Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]


class LabTest(_LabModel):
    file: ShortText
    title: ShortText

    @field_validator("file")
    @classmethod
    def file_is_public_and_relative(cls, value: str) -> str:
        return normalize_public_relative_path(value)


class LabReference(_LabModel):
    kind: LabReferenceKind
    location: Annotated[str, StringConstraints(min_length=1, max_length=1000)]


class LabScenario(_LabModel):
    method: LabMethod
    route: Annotated[str, StringConstraints(pattern=r"^/", max_length=300)]
    category: LabCategory
    description: DescriptionText
    test: LabTest | None = None
    preconditions: list[ShortText] = Field(default_factory=list)
    primary_oracle: LongText = Field(alias="primaryOracle")
    status: LabScenarioStatus
    not_applicable_justification: DescriptionText | None = Field(
        default=None, alias="notApplicableJustification"
    )
    blocked_reason: DescriptionText | None = Field(default=None, alias="blockedReason")
    reference: LabReference | None = None
    tags: list[LabTag] = Field(default_factory=list)

    @field_validator("preconditions", "tags")
    @classmethod
    def list_values_are_unique(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("scenario list values must be unique")
        return values

    @model_validator(mode="after")
    def conditional_fields_match_status(self) -> Self:
        if self.status == LabScenarioStatus.IMPLEMENTED:
            if self.test is None:
                raise ValueError("implemented scenario requires test")
            if self.not_applicable_justification is not None or self.blocked_reason is not None:
                raise ValueError("implemented scenario cannot carry an exclusion reason")
        elif self.status == LabScenarioStatus.NOT_APPLICABLE:
            if self.not_applicable_justification is None:
                raise ValueError("not_applicable scenario requires notApplicableJustification")
            if self.test is not None or self.blocked_reason is not None:
                raise ValueError("not_applicable scenario cannot carry test or blockedReason")
        else:
            if self.blocked_reason is None:
                raise ValueError("blocked scenario requires blockedReason")
            if self.test is not None or self.not_applicable_justification is not None:
                raise ValueError("blocked scenario cannot carry test or notApplicableJustification")
        return self


class LabSubmission(_LabModel):
    schema_version: Literal[1] = Field(default=1, alias="schemaVersion")
    run_id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{2,95}$")] | None = Field(
        default=None, alias="runId"
    )
    notes: Annotated[str, StringConstraints(max_length=4000)] | None = None
    scenarios: list[LabScenario]

    @field_validator("run_id")
    @classmethod
    def run_id_is_canonical(cls, value: str | None) -> str | None:
        return validate_run_id(value) if value is not None else None


class PricingSnapshot(_LabModel):
    captured_at: datetime = Field(alias="capturedAt")
    source: Annotated[str, StringConstraints(min_length=1)]
    input_per_million: float | None = Field(default=None, ge=0, alias="inputPerMillion")
    cached_input_per_million: float | None = Field(default=None, ge=0, alias="cachedInputPerMillion")
    output_per_million: float | None = Field(default=None, ge=0, alias="outputPerMillion")
    reasoning_per_million: float | None = Field(default=None, ge=0, alias="reasoningPerMillion")
    notes: str | None = None

    @field_validator("captured_at")
    @classmethod
    def captured_at_has_timezone(cls, value: datetime) -> datetime:
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("pricing snapshot capturedAt must include a timezone")
        return value


class MonetaryCost(_LabModel):
    amount: float = Field(ge=0)
    currency: Currency
    pricing_snapshot: PricingSnapshot = Field(alias="pricingSnapshot")


class LabUsageEvent(_LabModel):
    type: Annotated[str, StringConstraints(min_length=1)]
    at: datetime | None = None
    duration_ms: float | None = Field(default=None, ge=0, alias="durationMs")
    tokens: int | None = Field(default=None, ge=0)
    metadata: dict[str, Any] | None = None


class LabUsage(_LabModel):
    schema_version: Literal[1] = Field(default=1, alias="schemaVersion")
    run_id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{2,95}$")] = Field(alias="runId")
    provider: Annotated[str, StringConstraints(min_length=1)]
    model: Annotated[str, StringConstraints(min_length=1)] | None = None
    model_version: Annotated[str, StringConstraints(min_length=1)] | None = Field(
        default=None, alias="modelVersion"
    )
    reasoning_effort: Annotated[str, StringConstraints(min_length=1)] | None = Field(
        default=None, alias="reasoningEffort"
    )
    availability: LabAvailability
    unavailable_reason: Annotated[str, StringConstraints(min_length=1)] | None = Field(
        default=None, alias="unavailableReason"
    )
    input_tokens: int | None = Field(default=None, ge=0, alias="inputTokens")
    output_tokens: int | None = Field(default=None, ge=0, alias="outputTokens")
    cached_input_tokens: int | None = Field(default=None, ge=0, alias="cachedInputTokens")
    reasoning_tokens: int | None = Field(default=None, ge=0, alias="reasoningTokens")
    total_tokens: int | None = Field(default=None, ge=0, alias="totalTokens")
    model_calls: int | None = Field(default=None, ge=0, alias="modelCalls")
    tool_calls: int | None = Field(default=None, ge=0, alias="toolCalls")
    retries: int | None = Field(default=None, ge=0)
    human_intervention_minutes: float | None = Field(default=None, ge=0, alias="humanInterventionMinutes")
    monetary_cost: MonetaryCost | None = Field(default=None, alias="monetaryCost")
    events: list[LabUsageEvent] | None = None
    raw_reference: Annotated[str, StringConstraints(min_length=1)] | None = Field(
        default=None, alias="rawReference"
    )

    @field_validator("run_id")
    @classmethod
    def run_id_is_canonical(cls, value: str) -> str:
        return validate_run_id(value)

    @field_validator("raw_reference")
    @classmethod
    def raw_reference_is_public(cls, value: str | None) -> str | None:
        return normalize_public_relative_path(value) if value is not None else None

    @model_validator(mode="after")
    def usage_is_internally_honest(self) -> Self:
        if self.availability == LabAvailability.UNAVAILABLE and self.unavailable_reason is None:
            raise ValueError("unavailable usage requires unavailableReason")
        if self.availability != LabAvailability.UNAVAILABLE and self.unavailable_reason is not None:
            raise ValueError("unavailableReason is valid only for unavailable usage")
        if self.availability == LabAvailability.UNAVAILABLE:
            forbidden = (
                self.model,
                self.model_version,
                self.reasoning_effort,
                self.input_tokens,
                self.output_tokens,
                self.cached_input_tokens,
                self.reasoning_tokens,
                self.total_tokens,
                self.model_calls,
                self.tool_calls,
                self.retries,
                self.human_intervention_minutes,
                self.monetary_cost,
                self.events,
                self.raw_reference,
            )
            if any(value is not None for value in forbidden):
                raise ValueError("unavailable usage cannot include observed metrics or references")
        if self.cached_input_tokens is not None and (
            self.input_tokens is None or self.cached_input_tokens > self.input_tokens
        ):
            raise ValueError("cachedInputTokens must be a subcount of inputTokens")
        if self.reasoning_tokens is not None and (
            self.output_tokens is None or self.reasoning_tokens > self.output_tokens
        ):
            raise ValueError("reasoningTokens must be a subcount of outputTokens")
        if self.total_tokens is not None:
            known_base = (self.input_tokens or 0) + (self.output_tokens or 0)
            if (
                self.input_tokens is not None
                and self.output_tokens is not None
                and self.total_tokens < known_base
            ):
                raise ValueError("totalTokens cannot be smaller than inputTokens + outputTokens")
        return self


class LabSchemaKind(StrEnum):
    SUBMISSION = "submission"
    USAGE = "usage"


@dataclass(frozen=True, slots=True)
class LocatedLabSchema:
    kind: LabSchemaKind
    path: Path
    sha256: str
    value: dict[str, Any]


def _reject_schema_path(path: Path) -> None:
    reject_sensitive_path(path)
    forbidden = {"private", "results", "runs", "canary", "canaries"}
    if any(part.casefold() in forbidden for part in path.parts):
        raise LabContractError("schema path enters a non-public laboratory area")


def _schema_name(kind: LabSchemaKind) -> str:
    return "lab-submission.schema.json" if kind == LabSchemaKind.SUBMISSION else "usage.schema.json"


def _load_public_schema(kind: LabSchemaKind, path: Path) -> LocatedLabSchema:
    _reject_schema_path(path)
    resolved = path.resolve(strict=True)
    _reject_schema_path(resolved)
    if not resolved.is_file() or resolved.stat().st_size > _MAX_SCHEMA_BYTES:
        raise LabContractError("public lab schema must be a bounded regular file")
    try:
        value = json.loads(resolved.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise LabContractError("public lab schema is not valid UTF-8 JSON") from error
    if not isinstance(value, dict) or value.get("$schema") != _DRAFT_2020_12:
        raise LabContractError("public lab schema must declare JSON Schema draft 2020-12")
    for reference in _schema_references(value):
        if not reference.startswith("#"):
            raise LabContractError("public lab schema may contain only local JSON references")
    try:
        Draft202012Validator.check_schema(value)
    except SchemaError as error:
        raise LabContractError("public lab schema failed draft 2020-12 meta-validation") from error
    return LocatedLabSchema(kind=kind, path=resolved, sha256=sha256_file(resolved), value=value)


def _schema_references(value: object) -> list[str]:
    references: list[str] = []
    if isinstance(value, Mapping):
        reference = value.get("$ref")
        if isinstance(reference, str):
            references.append(reference)
        for child in value.values():
            references.extend(_schema_references(child))
    elif isinstance(value, list):
        for child in value:
            references.extend(_schema_references(child))
    return references


def locate_lab_schema(
    kind: LabSchemaKind,
    *,
    workspace: Path | None = None,
    task_path: Path | None = None,
    explicit: Path | None = None,
) -> LocatedLabSchema | None:
    """Locate one public schema without recursively searching the workspace."""

    name = _schema_name(kind)
    if explicit is not None:
        _reject_schema_path(explicit)
        resolved_explicit = explicit.resolve(strict=True)
        _reject_schema_path(resolved_explicit)
        if resolved_explicit.is_dir():
            candidate = resolved_explicit / name
        elif resolved_explicit.name == name:
            candidate = resolved_explicit
        else:
            # A run needs both contracts.  If the operator selected one schema
            # file, allow the other exporter to use its canonical sibling.
            candidate = resolved_explicit.parent / name
            if not candidate.is_file():
                return None
        if not candidate.is_file():
            raise LabContractError(f"explicit schema must identify {name}")
        return _load_public_schema(kind, candidate)

    candidates: list[Path] = []
    if task_path is not None:
        _reject_schema_path(task_path)
        resolved_task = task_path.resolve(strict=True)
        _reject_schema_path(resolved_task)
        if resolved_task.is_file() and resolved_task.name == name:
            candidates.append(resolved_task)
        else:
            task_root = resolved_task.parent if resolved_task.is_file() else resolved_task
            candidates.append(task_root / "schemas" / name)
    if workspace is not None:
        _reject_schema_path(workspace)
        resolved_workspace = workspace.resolve(strict=True)
        _reject_schema_path(resolved_workspace)
        if not resolved_workspace.is_dir():
            raise LabContractError("workspace must be a public directory")
        candidates.extend(
            (
                resolved_workspace / "contract" / "schemas" / name,
                resolved_workspace / "schemas" / name,
            )
        )
    if not candidates:
        raise LabContractError("workspace or an explicit public schema is required")

    found = [_load_public_schema(kind, candidate) for candidate in candidates if candidate.is_file()]
    if not found:
        return None
    hashes = {item.sha256 for item in found}
    if len(hashes) != 1:
        raise LabContractError("conflicting public lab schemas were found; pass an explicit schema")
    return found[0]


def lab_json(model: BaseModel) -> dict[str, Any]:
    """Return the exact public camelCase representation, omitting absent optionals."""

    return model.model_dump(mode="json", by_alias=True, exclude_none=True)


def validate_public_instance(instance: Mapping[str, Any], schema: LocatedLabSchema) -> None:
    validator = Draft202012Validator(schema.value, format_checker=FormatChecker())
    errors = sorted(
        validator.iter_errors(dict(instance)),
        key=lambda error: (tuple(str(part) for part in error.absolute_path), error.message),
    )
    if errors:
        first = errors[0]
        location = "/".join(str(part) for part in first.absolute_path) or "$"
        raise LabContractError(f"public {schema.kind.value} validation failed at {location}: {first.message}")


class TraceExecutionResult(StrEnum):
    PASSED_SCOPE = "passed_scope"
    FAILED = "failed"
    FAILED_SCOPE = "failed_scope"
    SKIPPED = "skipped"
    NOT_OBSERVED = "not_observed"


class CypressTraceBinding(_LabModel):
    target_id: Annotated[str, StringConstraints(pattern=r"^[-_a-zA-Z0-9:.{/}]+$")]
    file: ShortText
    suite: list[ShortText] = Field(default_factory=list)
    title: ShortText
    tags: list[LabTag]
    method: LabMethod
    route: Annotated[str, StringConstraints(pattern=r"^/", max_length=300)]
    category: LabCategory
    file_sha256: Annotated[str, StringConstraints(pattern=r"^[a-f0-9]{64}$")]
    execution_result: TraceExecutionResult = TraceExecutionResult.NOT_OBSERVED

    @field_validator("file")
    @classmethod
    def file_is_safe(cls, value: str) -> str:
        return normalize_public_relative_path(value)

    @field_validator("suite", "tags")
    @classmethod
    def values_are_unique(cls, values: list[str]) -> list[str]:
        if len(values) != len(set(values)):
            raise ValueError("traceability values must be unique")
        return values


class TraceabilityError(_LabModel):
    code: Annotated[str, StringConstraints(min_length=1)]
    message: Annotated[str, StringConstraints(min_length=1)]
    target_id: str | None = None
    file: str | None = None


class CypressTraceability(_LabModel):
    schema_version: Literal[1] = 1
    run_id: Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{2,95}$")]
    bindings: list[CypressTraceBinding] = Field(default_factory=list)
    errors: list[TraceabilityError] = Field(default_factory=list)


@dataclass(frozen=True, slots=True)
class _Metadata:
    method: str
    route: str
    category: str
    target_id: str
    tags: tuple[str, ...]
    line: int


@dataclass(frozen=True, slots=True)
class _ParsedTest:
    metadata: _Metadata
    suite: tuple[str, ...]
    title: str
    skipped: bool


_ENDPOINT_MARKER = re.compile(r"@endpoint\s+(?P<method>[A-Za-z]+)\s+(?P<route>/\S+)")
_CATEGORY_MARKER = re.compile(r"@cat\s+(?P<category>CAT-\d{2})")
_TARGET_MARKER = re.compile(r"@alvo\s+(?P<target>\S+)")
_TAG = re.compile(r"@[-_a-zA-Z0-9:.{/}]+")
_LITERAL = r'(?:(?P<double>"(?:\\.|[^"\\])*")|(?P<single>\'(?:\\.|[^\'\\])*\'))'
_SUITE_CALL = re.compile(rf"\b(?:describe|context)(?:\.(?:only|skip))?\s*\(\s*{_LITERAL}")
_TEST_CALL = re.compile(rf"\b(?:it|test|specify)(?P<modifier>\.(?:only|skip))?\s*\(\s*{_LITERAL}")


def _decode_js_literal(value: str) -> str:
    quote = value[0]
    raw = value[1:-1]
    result: list[str] = []
    index = 0
    simple = {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "v": "\v", "0": "\0"}
    while index < len(raw):
        character = raw[index]
        if character != "\\":
            result.append(character)
            index += 1
            continue
        index += 1
        if index >= len(raw):
            raise LabContractError("unterminated escape in Cypress title")
        escaped = raw[index]
        if escaped in {"\\", "'", '"'}:
            result.append(escaped)
            index += 1
        elif escaped in simple:
            result.append(simple[escaped])
            index += 1
        elif escaped in {"x", "u"}:
            size = 2 if escaped == "x" else 4
            digits = raw[index + 1 : index + 1 + size]
            if len(digits) != size or re.fullmatch(r"[0-9a-fA-F]+", digits) is None:
                raise LabContractError("unsupported escape in Cypress title")
            result.append(chr(int(digits, 16)))
            index += size + 1
        else:
            result.append(escaped)
            index += 1
    decoded = "".join(result)
    if not decoded.strip() or "\x00" in decoded or quote not in {"'", '"'}:
        raise LabContractError("Cypress title must be a non-empty static string")
    return decoded


def _match_literal(match: re.Match[str]) -> str:
    value = match.group("double") or match.group("single")
    if value is None:
        raise LabContractError("Cypress title must be a static string")
    return _decode_js_literal(value)


def _brace_delta(line: str) -> int:
    result = 0
    quote: str | None = None
    escaped = False
    index = 0
    while index < len(line):
        character = line[index]
        if quote is not None:
            if escaped:
                escaped = False
            elif character == "\\":
                escaped = True
            elif character == quote:
                quote = None
            index += 1
            continue
        if line[index : index + 2] == "//":
            break
        if character in {"'", '"', "`"}:
            quote = character
        elif character == "{":
            result += 1
        elif character == "}":
            result -= 1
        index += 1
    return result


def _metadata_from_line(line: str, line_number: int) -> _Metadata | None:
    endpoint = _ENDPOINT_MARKER.search(line)
    category = _CATEGORY_MARKER.search(line)
    target = _TARGET_MARKER.search(line)
    if not any((endpoint, category, target)):
        return None
    if endpoint is None or category is None or target is None:
        raise LabContractError(f"incomplete Cypress traceability markers at line {line_number}")
    target_id = target.group("target")
    if _TARGET_TAG_VALUE.fullmatch(target_id) is None:
        raise LabContractError(f"unsafe @alvo value at line {line_number}")
    tags = tuple(dict.fromkeys(_TAG.findall(line)))
    if any(LAB_TAG_PATTERN.fullmatch(tag) is None for tag in tags):
        raise LabContractError(f"invalid Cypress tag at line {line_number}")
    return _Metadata(
        method=endpoint.group("method").upper(),
        route=endpoint.group("route"),
        category=category.group("category"),
        target_id=target_id,
        tags=tags,
        line=line_number,
    )


def _parse_cypress_tests(path: Path) -> list[_ParsedTest]:
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except (OSError, UnicodeDecodeError) as error:
        raise LabContractError("Cypress spec is not readable UTF-8") from error
    depth = 0
    suites: list[tuple[int, str]] = []
    pending: _Metadata | None = None
    parsed: list[_ParsedTest] = []
    for line_number, line in enumerate(lines, start=1):
        while suites and depth < suites[-1][0]:
            suites.pop()
        metadata = _metadata_from_line(line, line_number)
        if metadata is not None:
            if pending is not None:
                raise LabContractError(f"@alvo at line {pending.line} has no static Cypress test")
            pending = metadata
        suite_match = _SUITE_CALL.search(line)
        if suite_match is not None:
            suites.append((depth + 1, _match_literal(suite_match)))
        test_match = _TEST_CALL.search(line)
        if test_match is not None and pending is not None:
            parsed.append(
                _ParsedTest(
                    metadata=pending,
                    suite=tuple(title for _, title in suites),
                    title=_match_literal(test_match),
                    skipped=test_match.group("modifier") == ".skip",
                )
            )
            pending = None
        depth += _brace_delta(line)
        if depth < 0:
            depth = 0
    if pending is not None:
        raise LabContractError(f"@alvo at line {pending.line} has no static Cypress test")
    return parsed


def category_to_lab(category: Category) -> LabCategory:
    return LabCategory(category.value.replace("-", ""))


def target_status_to_lab(status: TargetStatus, *, implemented: bool) -> LabScenarioStatus:
    if status == TargetStatus.NOT_APPLICABLE:
        return LabScenarioStatus.NOT_APPLICABLE
    if status in {TargetStatus.PLANNED, TargetStatus.COVERED} and implemented:
        return LabScenarioStatus.IMPLEMENTED
    return LabScenarioStatus.BLOCKED


def _execution_result(
    binding: CypressTraceBinding,
    *,
    statically_skipped: bool,
    execution: CypressExecutionReport | None,
    analysis: ExecutionAnalysis | None,
) -> tuple[TraceExecutionResult, TraceabilityError | None]:
    if statically_skipped:
        return TraceExecutionResult.SKIPPED, None
    failures = [
        item for item in (analysis.failures if analysis else []) if item.target_id == binding.target_id
    ]
    if failures:
        failure = failures[0]
        failure_file = failure.spec.replace("\\", "/").strip("/")
        if failure_file != binding.file or failure.title != binding.title:
            return (
                TraceExecutionResult.FAILED,
                TraceabilityError(
                    code="execution_mapping_mismatch",
                    message="execution analysis title or file differs from the verified Cypress test",
                    target_id=binding.target_id,
                    file=binding.file,
                ),
            )
        return TraceExecutionResult.FAILED, None
    if execution is None or not execution.executed:
        return TraceExecutionResult.NOT_OBSERVED, None
    scopes = sorted(execution.scopes, key=lambda scope: 0 if scope.name == "broad" else 1)
    for scope in scopes:
        relevant = scope.name == "broad" or binding.file in {item.replace("\\", "/") for item in scope.specs}
        if not relevant:
            continue
        if scope.command.exit_code == 0 and not scope.command.timed_out:
            return TraceExecutionResult.PASSED_SCOPE, None
        return TraceExecutionResult.FAILED_SCOPE, None
    return TraceExecutionResult.NOT_OBSERVED, None


def extract_cypress_traceability(
    *,
    run_id: str,
    cypress_path: Path,
    discovery: DiscoveryReport,
    plan: CoveragePlan,
    expected_target_ids: Collection[str] = (),
    execution: CypressExecutionReport | None = None,
    analysis: ExecutionAnalysis | None = None,
    raise_on_error: bool = False,
) -> CypressTraceability:
    """Verify target markers against final Cypress files and optional execution evidence."""

    identifier = validate_run_id(run_id)
    reject_sensitive_path(cypress_path)
    root = cypress_path.resolve(strict=True)
    reject_sensitive_path(root)
    if not root.is_dir():
        raise LabContractError("Cypress path must be a public directory")

    targets = plan.targets
    targets_by_id = {target.target_id: target for target in targets}
    if len(targets_by_id) != len(targets):
        raise LabContractError("coverage plan target IDs must be unique")
    expected_values = list(expected_target_ids)
    if len(expected_values) != len(set(expected_values)):
        raise LabContractError("expected target IDs must be unique")
    unknown_expected = sorted(set(expected_values) - set(targets_by_id))
    if unknown_expected:
        raise LabContractError(f"implemented target is absent from the plan: {unknown_expected[0]}")
    endpoints = {endpoint.endpoint_id: endpoint for endpoint in discovery.endpoints}

    errors: list[TraceabilityError] = []
    found: defaultdict[str, list[CypressTraceBinding]] = defaultdict(list)
    parsed_skip: dict[tuple[str, str], bool] = {}
    paths = sorted({target.spec_path for target in targets if target.spec_path is not None})
    for relative in paths:
        assert relative is not None
        normalized = normalize_public_relative_path(relative)
        candidate = root / normalized
        if not candidate.exists():
            continue
        if candidate.is_symlink() or candidate.is_junction() or not candidate.is_file():
            raise LabContractError("Cypress traceability rejects links and non-files")
        resolved = candidate.resolve(strict=True)
        if not resolved.is_relative_to(root):
            raise LabContractError("Cypress spec escapes the public project")
        try:
            parsed_tests = _parse_cypress_tests(resolved)
        except LabContractError as error:
            errors.append(TraceabilityError(code="spec_parse_error", message=str(error), file=normalized))
            continue
        digest = sha256_file(resolved)
        for parsed in parsed_tests:
            target = targets_by_id.get(parsed.metadata.target_id)
            if target is None:
                errors.append(
                    TraceabilityError(
                        code="unknown_target_marker",
                        message="Cypress @alvo does not exist in the coverage plan",
                        target_id=parsed.metadata.target_id,
                        file=normalized,
                    )
                )
                continue
            endpoint = endpoints.get(target.endpoint_id)
            if endpoint is None:
                errors.append(
                    TraceabilityError(
                        code="marker_contract_mismatch",
                        message="Cypress target refers to an endpoint absent from discovery",
                        target_id=target.target_id,
                        file=normalized,
                    )
                )
                continue
            mismatch = (
                target.spec_path != normalized
                or endpoint.method.upper() != parsed.metadata.method
                or endpoint.route != parsed.metadata.route
                or target.category.value != parsed.metadata.category
            )
            if mismatch:
                errors.append(
                    TraceabilityError(
                        code="marker_contract_mismatch",
                        message="Cypress markers differ from discovery or the coverage plan",
                        target_id=target.target_id,
                        file=normalized,
                    )
                )
                continue
            binding = CypressTraceBinding(
                target_id=target.target_id,
                file=normalized,
                suite=list(parsed.suite),
                title=parsed.title,
                tags=list(parsed.metadata.tags),
                method=LabMethod(endpoint.method.upper()),
                route=endpoint.route,
                category=category_to_lab(target.category),
                file_sha256=digest,
            )
            found[target.target_id].append(binding)
            parsed_skip[(target.target_id, normalized)] = parsed.skipped

    bindings: list[CypressTraceBinding] = []
    for target_id, candidates in sorted(found.items()):
        if len(candidates) != 1:
            errors.append(
                TraceabilityError(
                    code="duplicate_target_mapping",
                    message="target maps to more than one Cypress test",
                    target_id=target_id,
                )
            )
            continue
        binding = candidates[0]
        result, execution_error = _execution_result(
            binding,
            statically_skipped=parsed_skip[(target_id, binding.file)],
            execution=execution,
            analysis=analysis,
        )
        bindings.append(binding.model_copy(update={"execution_result": result}))
        if execution_error is not None:
            errors.append(execution_error)
    mapped = {binding.target_id for binding in bindings}
    for target_id in sorted(set(expected_values) - mapped):
        target = targets_by_id[target_id]
        errors.append(
            TraceabilityError(
                code="implemented_target_without_test",
                message="implemented target has no verified static Cypress test",
                target_id=target_id,
                file=target.spec_path,
            )
        )
    report = CypressTraceability(
        run_id=identifier,
        bindings=sorted(bindings, key=lambda item: item.target_id),
        errors=errors,
    )
    if raise_on_error and report.errors:
        raise LabContractError(report.errors[0].message)
    return report


def _derived_text(value: str, *, prefix: str, minimum: int, maximum: int) -> str:
    result = value.strip()
    if len(result) < minimum:
        result = f"{prefix}: {result}"
    if len(result) < minimum or len(result) > maximum:
        raise LabContractError(f"derived {prefix.casefold()} does not fit the public schema")
    return result


def _oracle(target: CoverageTarget) -> str:
    if target.oracle is None:
        return _derived_text(
            target.justification or "No executable oracle is available for this target",
            prefix="Oracle",
            minimum=3,
            maximum=1000,
        )
    value = (
        f"{target.oracle.expected_behavior}; response proof: {target.oracle.response_proof}; "
        f"state proof: {target.oracle.state_proof}"
    )
    return _derived_text(value, prefix="Oracle", minimum=3, maximum=1000)


def _preconditions(target: CoverageTarget) -> list[str]:
    if target.oracle is None:
        return []
    values = (
        target.oracle.initial_state,
        target.oracle.test_data,
        f"Executor identity: {target.oracle.executor_identity}",
        f"Observer identity: {target.oracle.observer_identity}",
        f"Cleanup: {target.oracle.cleanup}",
    )
    unique = list(dict.fromkeys(value.strip() for value in values))
    if any(not value or len(value) > 500 for value in unique):
        raise LabContractError("derived precondition does not fit the public schema")
    return unique


def _reference(target: CoverageTarget) -> LabReference:
    source = target.source
    location = source.path
    if source.line is not None:
        location = f"{location}:{source.line}"
    if source.symbol:
        location = f"{location}#{source.symbol}"
    return LabReference(kind=LabReferenceKind.BACKEND, location=location)


def build_lab_submission(
    *,
    run_id: str,
    cypress_path: Path,
    discovery: DiscoveryReport,
    plan: CoveragePlan,
    implemented_target_ids: Collection[str] = (),
    execution: CypressExecutionReport | None = None,
    analysis: ExecutionAnalysis | None = None,
    notes: str | None = None,
    require_complete: bool = False,
) -> tuple[LabSubmission, CypressTraceability]:
    identifier = validate_run_id(run_id)
    implemented_values = list(implemented_target_ids)
    traceability = extract_cypress_traceability(
        run_id=identifier,
        cypress_path=cypress_path,
        discovery=discovery,
        plan=plan,
        expected_target_ids=implemented_values,
        execution=execution,
        analysis=analysis,
    )
    bindings = {binding.target_id: binding for binding in traceability.bindings}
    endpoints = {endpoint.endpoint_id: endpoint for endpoint in discovery.endpoints}
    scenarios: list[LabScenario] = []
    incomplete: list[str] = []
    implemented = set(implemented_values)
    for target in plan.targets:
        endpoint = endpoints.get(target.endpoint_id)
        if endpoint is None:
            raise LabContractError(f"coverage target references unknown endpoint {target.endpoint_id}")
        binding = bindings.get(target.target_id)
        verified = target.target_id in implemented and binding is not None
        status = target_status_to_lab(target.status, implemented=verified)
        test: LabTest | None = None
        not_applicable: str | None = None
        blocked: str | None = None
        tags: list[str] = []
        if status == LabScenarioStatus.IMPLEMENTED:
            assert binding is not None
            test = LabTest(file=binding.file, title=binding.title)
            tags = binding.tags
        elif status == LabScenarioStatus.NOT_APPLICABLE:
            not_applicable = _derived_text(
                target.justification or "No applicable behavior is present",
                prefix="Not applicable",
                minimum=10,
                maximum=1000,
            )
        else:
            if target.target_id in implemented and binding is None:
                reason = "Implemented target lacks a verified Cypress test mapping"
            else:
                reason = target.justification or "Coverage target was not implemented in this run"
            blocked = _derived_text(reason, prefix="Blocked", minimum=10, maximum=1000)
            if target.status in {TargetStatus.PLANNED, TargetStatus.COVERED}:
                incomplete.append(target.target_id)
        scenarios.append(
            LabScenario(
                method=LabMethod(endpoint.method.upper()),
                route=endpoint.route,
                category=category_to_lab(target.category),
                description=_derived_text(
                    target.subject,
                    prefix=f"Coverage {target.category.value}",
                    minimum=10,
                    maximum=1000,
                ),
                test=test,
                preconditions=_preconditions(target),
                primary_oracle=_oracle(target),
                status=status,
                not_applicable_justification=not_applicable,
                blocked_reason=blocked,
                reference=_reference(target),
                tags=tags,
            )
        )
    if len(scenarios) != len(plan.targets):
        raise LabContractError("submission scenarios differ from the coverage plan")
    if require_complete and (incomplete or traceability.errors):
        raise LabContractError("complete submission requires every applicable target to be traceable")
    submission = LabSubmission(run_id=identifier, notes=notes, scenarios=scenarios)
    return submission, traceability


@dataclass(frozen=True, slots=True)
class LabSubmissionExport:
    path: Path
    sha256: str
    schema: LocatedLabSchema
    submission: LabSubmission
    traceability: CypressTraceability


def export_lab_submission(
    *,
    run_id: str,
    workspace: Path,
    cypress_path: Path,
    discovery: DiscoveryReport,
    plan: CoveragePlan,
    implemented_target_ids: Collection[str] = (),
    task_path: Path | None = None,
    explicit_schema: Path | None = None,
    execution: CypressExecutionReport | None = None,
    analysis: ExecutionAnalysis | None = None,
    notes: str | None = None,
    require_complete: bool = False,
) -> LabSubmissionExport:
    reject_sensitive_path(workspace)
    workspace_root = workspace.resolve(strict=True)
    reject_sensitive_path(cypress_path)
    cypress_root = cypress_path.resolve(strict=True)
    if not cypress_root.is_relative_to(workspace_root):
        raise LabContractError("authoritative Cypress submission must stay inside the public workspace")
    schema = locate_lab_schema(
        LabSchemaKind.SUBMISSION,
        workspace=workspace_root,
        task_path=task_path,
        explicit=explicit_schema,
    )
    if schema is None:
        raise LabContractError("public lab-submission schema was not found")
    submission, traceability = build_lab_submission(
        run_id=run_id,
        cypress_path=cypress_root,
        discovery=discovery,
        plan=plan,
        implemented_target_ids=implemented_target_ids,
        execution=execution,
        analysis=analysis,
        notes=notes,
        require_complete=require_complete,
    )
    payload = lab_json(submission)
    validate_public_instance(payload, schema)
    target = cypress_root / "lab-submission.json"
    atomic_write(target, canonical_json(payload))
    validate_public_instance(json.loads(target.read_text(encoding="utf-8")), schema)
    return LabSubmissionExport(
        path=target,
        sha256=sha256_file(target),
        schema=schema,
        submission=submission,
        traceability=traceability,
    )


def _call_ids(events: Sequence[TraceEvent], records: Sequence[UsageRecord]) -> set[str]:
    identifiers = {record.call_id for record in records}
    for event in events:
        if event.event_type != "llm_start":
            continue
        value = event.metadata.get("llm_run_id")
        identifiers.add(value if isinstance(value, str) and value else event.event_id)
    return identifiers


def _complete_total(
    records: Sequence[UsageRecord],
    call_count: int,
    field_name: Literal[
        "input_tokens",
        "output_tokens",
        "cached_input_tokens",
        "reasoning_tokens",
        "total_tokens",
        "retries",
    ],
    *,
    valid: Collection[str],
) -> int | None:
    if call_count == 0 or len(records) != call_count or field_name not in valid:
        return None
    values = [getattr(record, field_name) for record in records]
    if any(value is None for value in values):
        return None
    return sum(int(value) for value in values if value is not None)


def _valid_usage_dimensions(records: Sequence[UsageRecord]) -> tuple[set[str], list[str]]:
    valid = {
        "input_tokens",
        "output_tokens",
        "cached_input_tokens",
        "reasoning_tokens",
        "total_tokens",
        "retries",
    }
    anomalies: list[str] = []
    for record in records:
        if (
            record.cached_input_tokens is not None
            and record.input_tokens is not None
            and record.cached_input_tokens > record.input_tokens
        ):
            valid.discard("cached_input_tokens")
            anomalies.append("cached_input_tokens_exceeds_input")
        if (
            record.reasoning_tokens is not None
            and record.output_tokens is not None
            and record.reasoning_tokens > record.output_tokens
        ):
            valid.discard("reasoning_tokens")
            anomalies.append("reasoning_tokens_exceeds_output")
        if (
            record.total_tokens is not None
            and record.input_tokens is not None
            and record.output_tokens is not None
            and record.total_tokens < record.input_tokens + record.output_tokens
        ):
            valid.discard("total_tokens")
            anomalies.append("total_tokens_smaller_than_base_counts")
    return valid, list(dict.fromkeys(anomalies))


def _role_usage_events(
    records: Sequence[UsageRecord],
    events: Sequence[TraceEvent],
) -> list[LabUsageEvent]:
    records_by_role: defaultdict[str, list[UsageRecord]] = defaultdict(list)
    calls_by_role: defaultdict[str, set[str]] = defaultdict(set)
    for record in records:
        records_by_role[record.agent_role].append(record)
        calls_by_role[record.agent_role].add(record.call_id)
    for event in events:
        if event.event_type != "llm_start":
            continue
        role = event.agent_role or "unassigned"
        call_id = event.metadata.get("llm_run_id")
        calls_by_role[role].add(call_id if isinstance(call_id, str) and call_id else event.event_id)
    result: list[LabUsageEvent] = []
    for role in sorted(set(records_by_role) | set(calls_by_role)):
        role_records = records_by_role[role]
        call_count = len(calls_by_role[role])
        metadata: dict[str, Any] = {
            "agentRole": role,
            "modelCalls": call_count,
            "usageRecords": len(role_records),
        }
        providers = sorted({item.provider for item in role_records if item.provider})
        models = sorted({item.effective_model for item in role_records if item.effective_model})
        if providers:
            metadata["effectiveProviders"] = providers
        if models:
            metadata["effectiveModels"] = models
        for field_name in ("input_tokens", "output_tokens", "total_tokens"):
            known = [
                getattr(item, field_name) for item in role_records if getattr(item, field_name) is not None
            ]
            metadata[f"known{''.join(part.title() for part in field_name.split('_'))}"] = sum(known)
            metadata[f"missing{''.join(part.title() for part in field_name.split('_'))}"] = call_count - len(
                known
            )
        result.append(LabUsageEvent(type="role_usage", metadata=metadata))
    return result


def build_lab_usage(
    *,
    run_id: str,
    records: Sequence[UsageRecord],
    trace_events: Sequence[TraceEvent] = (),
    provider: str = "openrouter",
    model_version: str | None = None,
    monetary_cost: MonetaryCost | None = None,
    human_intervention_minutes: float | None = None,
    raw_reference: str | None = None,
) -> LabUsage:
    """Build an honest canonical usage object from sanitized observable facts."""

    identifier = validate_run_id(run_id)
    if not provider.strip():
        raise LabContractError("usage provider is required")
    record_ids = [record.call_id for record in records]
    if len(record_ids) != len(set(record_ids)):
        raise LabContractError("usage records must have unique call IDs")
    if any(record.run_id != identifier for record in records):
        raise LabContractError("usage record run ID differs from the canonical run ID")
    if any(event.run_id != identifier for event in trace_events):
        raise LabContractError("trace event run ID differs from the canonical run ID")
    calls = _call_ids(trace_events, records)
    call_count = len(calls)
    tool_count = sum(event.event_type == "tool_start" for event in trace_events)
    valid, anomalies = _valid_usage_dimensions(records)
    input_tokens = _complete_total(records, call_count, "input_tokens", valid=valid)
    output_tokens = _complete_total(records, call_count, "output_tokens", valid=valid)
    cached_tokens = _complete_total(records, call_count, "cached_input_tokens", valid=valid)
    reasoning_tokens = _complete_total(records, call_count, "reasoning_tokens", valid=valid)
    total_tokens = _complete_total(records, call_count, "total_tokens", valid=valid)
    retries = _complete_total(records, call_count, "retries", valid=valid)

    any_base = any(
        value is not None
        for record in records
        for value in (record.input_tokens, record.output_tokens, record.total_tokens)
    )
    complete_base = (
        call_count > 0
        and len(records) == call_count
        and input_tokens is not None
        and output_tokens is not None
        and total_tokens is not None
        and not anomalies
    )
    has_non_token_observation = bool(
        records
        or trace_events
        or model_version is not None
        or monetary_cost is not None
        or human_intervention_minutes is not None
    )
    effective_providers = {record.provider for record in records if record.provider}
    root_provider = next(iter(effective_providers)) if len(effective_providers) == 1 else provider.strip()
    effective_models = {record.effective_model for record in records if record.effective_model}
    model = next(iter(effective_models)) if len(effective_models) == 1 else None
    efforts = {record.reasoning_effort for record in records if record.reasoning_effort}
    reasoning_effort = next(iter(efforts)) if len(efforts) == 1 else None
    complete_public_record = (
        complete_base
        and model is not None
        and model_version is not None
        and retries is not None
        and human_intervention_minutes is not None
    )
    if not any_base and not has_non_token_observation:
        availability = LabAvailability.UNAVAILABLE
        unavailable_reason = "No provider token metrics were observed for this run"
    elif complete_public_record:
        availability = LabAvailability.AVAILABLE
        unavailable_reason = None
    else:
        availability = LabAvailability.PARTIAL
        unavailable_reason = None

    usage_events = _role_usage_events(records, trace_events)
    for event in trace_events:
        if event.event_type != "llm_first_token" or event.duration_seconds is None:
            continue
        metadata = {
            key: value
            for key, value in {
                "agentRole": event.agent_role,
                "phase": event.phase,
                "requestedModel": event.requested_model,
                "effectiveModel": event.effective_model,
                "provider": event.provider,
            }.items()
            if value is not None
        }
        usage_events.append(
            LabUsageEvent(
                type="ttft",
                at=event.timestamp,
                duration_ms=event.duration_seconds * 1000,
                metadata=metadata,
            )
        )
    if anomalies:
        usage_events.append(LabUsageEvent(type="usage_anomaly", metadata={"codes": anomalies}))

    unavailable = availability == LabAvailability.UNAVAILABLE
    return LabUsage(
        run_id=identifier,
        provider=root_provider,
        model=None if unavailable else model,
        model_version=None if unavailable else model_version,
        reasoning_effort=None if unavailable else reasoning_effort,
        availability=availability,
        unavailable_reason=unavailable_reason,
        input_tokens=input_tokens,
        output_tokens=output_tokens,
        cached_input_tokens=cached_tokens,
        reasoning_tokens=reasoning_tokens,
        total_tokens=total_tokens,
        model_calls=None if unavailable else call_count,
        tool_calls=None if unavailable else tool_count,
        retries=retries,
        human_intervention_minutes=None if unavailable else human_intervention_minutes,
        monetary_cost=None if unavailable else monetary_cost,
        events=None if unavailable else usage_events,
        raw_reference=None if unavailable else raw_reference,
    )


@dataclass(frozen=True, slots=True)
class LabUsageExport:
    path: Path
    sha256: str
    schema: LocatedLabSchema
    usage: LabUsage


def export_lab_usage(
    *,
    run_id: str,
    run_dir: Path,
    records: Sequence[UsageRecord],
    trace_events: Sequence[TraceEvent] = (),
    provider: str = "openrouter",
    workspace: Path | None = None,
    task_path: Path | None = None,
    explicit_schema: Path | None = None,
    model_version: str | None = None,
    monetary_cost: MonetaryCost | None = None,
    human_intervention_minutes: float | None = None,
) -> LabUsageExport:
    identifier = validate_run_id(run_id)
    reject_sensitive_path(run_dir)
    resolved_run_dir = run_dir.resolve(strict=True)
    if not resolved_run_dir.is_dir() or resolved_run_dir.name != identifier:
        raise LabContractError("run directory name differs from the canonical run ID")
    schema = locate_lab_schema(
        LabSchemaKind.USAGE,
        workspace=workspace,
        task_path=task_path,
        explicit=explicit_schema,
    )
    if schema is None:
        raise LabContractError("public usage schema was not found")
    raw_reference = "usage.json" if (resolved_run_dir / "usage.json").is_file() else None
    usage = build_lab_usage(
        run_id=identifier,
        records=records,
        trace_events=trace_events,
        provider=provider,
        model_version=model_version,
        monetary_cost=monetary_cost,
        human_intervention_minutes=human_intervention_minutes,
        raw_reference=raw_reference,
    )
    payload = lab_json(usage)
    validate_public_instance(payload, schema)
    target = resolved_run_dir / "lab-usage.json"
    atomic_write(target, canonical_json(payload))
    validate_public_instance(json.loads(target.read_text(encoding="utf-8")), schema)
    return LabUsageExport(path=target, sha256=sha256_file(target), schema=schema, usage=usage)


__all__ = [
    "CypressTraceBinding",
    "CypressTraceability",
    "LabAvailability",
    "LabCategory",
    "LabContractError",
    "LabMethod",
    "LabReference",
    "LabScenario",
    "LabScenarioStatus",
    "LabSchemaKind",
    "LabSubmission",
    "LabSubmissionExport",
    "LabTest",
    "LabUsage",
    "LabUsageEvent",
    "LabUsageExport",
    "LocatedLabSchema",
    "MonetaryCost",
    "PricingSnapshot",
    "TraceExecutionResult",
    "build_lab_submission",
    "build_lab_usage",
    "category_to_lab",
    "export_lab_submission",
    "export_lab_usage",
    "extract_cypress_traceability",
    "lab_json",
    "locate_lab_schema",
    "target_status_to_lab",
    "validate_public_instance",
    "validate_run_id",
]
