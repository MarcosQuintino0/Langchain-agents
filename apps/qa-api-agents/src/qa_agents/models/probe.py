"""Small, sanitized capability probe for the configured OpenRouter route."""

from __future__ import annotations

import re
from collections.abc import Callable
from datetime import UTC, datetime
from enum import StrEnum
from typing import Any

from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.tools import StructuredTool
from pydantic import BaseModel, ConfigDict, Field

from qa_agents.models.factory import StructuredAgentRunner
from qa_agents.models.openrouter import (
    OpenRouterConfig,
    OpenRouterMode,
    ProviderDataCollection,
    ReasoningEffort,
    build_openrouter_model,
)
from qa_agents.models.usage import usage_from_message


class ProbeStatus(StrEnum):
    PASS = "pass"  # noqa: S105 - status label, not a password
    FAIL = "fail"
    INCONCLUSIVE = "inconclusive"


class ProbeOutput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool
    value: str = Field(min_length=1, max_length=32)


class ProbeCheck(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str
    status: ProbeStatus
    details: dict[str, Any] = Field(default_factory=dict)
    error: dict[str, str] | None = None


class CapabilityProbeReport(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: int = 1
    requested_model: str
    routing_mode: OpenRouterMode
    generated_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    checks: list[ProbeCheck]
    effective_model: str | None = None
    effective_provider: str | None = None
    effective_endpoint: str | None = None


_SECRET_PATTERNS = (
    re.compile(r"sk-or-[A-Za-z0-9_-]+", re.IGNORECASE),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+"),
    re.compile(r"(?i)(api[_ -]?key\s*[:=]\s*)\S+"),
)


def _safe_error(error: BaseException) -> dict[str, str]:
    message = str(error).replace("\r", " ").replace("\n", " ")
    if re.search(r"(?i)(?:^|[\\/])(?:vault|\.env)(?:$|[\\/\.])", message):
        message = "[REDACTED_PATH_OR_ERROR]"
    for pattern in _SECRET_PATTERNS:
        message = pattern.sub(lambda match: f"{match.group(1) if match.lastindex else ''}[REDACTED]", message)
    return {"type": type(error).__name__, "message": message[:500]}


def _echo_probe(value: str) -> str:
    """Return the supplied probe value."""

    return value


ECHO_TOOL = StructuredTool.from_function(_echo_probe, name="probe_echo")


def _as_message(value: object) -> AIMessage:
    if not isinstance(value, AIMessage):
        raise TypeError("probe expected an AIMessage")
    return value


class CapabilityProbe:
    """Run independent low-volume checks without retaining prompt bodies."""

    def __init__(
        self,
        config: OpenRouterConfig,
        *,
        model_builder: Callable[[OpenRouterConfig], BaseChatModel] = build_openrouter_model,
    ) -> None:
        self.config = config
        self.model_builder = model_builder
        self.checks: list[ProbeCheck] = []
        self._text_message: AIMessage | None = None

    def _record(self, name: str, operation: Callable[[], dict[str, Any]]) -> None:
        try:
            details = operation()
        except Exception as exc:
            self.checks.append(ProbeCheck(name=name, status=ProbeStatus.FAIL, error=_safe_error(exc)))
        else:
            self.checks.append(ProbeCheck(name=name, status=ProbeStatus.PASS, details=details))

    def _text(self, config: OpenRouterConfig | None = None) -> AIMessage:
        model = self.model_builder(config or self.config)
        return _as_message(model.invoke("Reply with the single lowercase word ok."))

    def run(self) -> CapabilityProbeReport:
        self._record("text", self._probe_text)
        self._record("tool_calling", self._probe_tool_calling)
        self._record("strict_tool_calling", self._probe_strict_tool_calling)
        self._record("pydantic_structured_output", self._probe_pydantic)
        self._record("create_agent_tools_and_structured", self._probe_agent)
        self._record("reasoning_high", lambda: self._probe_reasoning(ReasoningEffort.HIGH))
        self._record("reasoning_xhigh", lambda: self._probe_reasoning(ReasoningEffort.XHIGH))
        self._record("usage_metadata", self._probe_usage)
        self._record("effective_model_and_provider", self._probe_identity)
        self._probe_fallback()
        self._record("require_parameters", self._probe_require_parameters)
        self._record("data_collection_deny", self._probe_data_collection)

        identity = self._identity(self._text_message) if self._text_message is not None else {}
        return CapabilityProbeReport(
            requested_model=self.config.model,
            routing_mode=self.config.mode,
            checks=self.checks,
            effective_model=identity.get("model"),
            effective_provider=identity.get("provider"),
            effective_endpoint=identity.get("endpoint"),
        )

    def _probe_text(self) -> dict[str, Any]:
        self._text_message = self._text()
        return {"has_text": bool(str(self._text_message.content).strip())}

    def _probe_tool_calling(self) -> dict[str, Any]:
        model = self.model_builder(self.config).bind_tools([ECHO_TOOL], tool_choice="probe_echo")
        message = _as_message(model.invoke("Call probe_echo with value ok."))
        return {"tool_names": [call["name"] for call in message.tool_calls]}

    def _probe_strict_tool_calling(self) -> dict[str, Any]:
        model = self.model_builder(self.config).bind_tools(
            [ProbeOutput], tool_choice="ProbeOutput", strict=True
        )
        message = _as_message(model.invoke("Return ok=true and value=ok through the required tool."))
        parsed = [ProbeOutput.model_validate(call["args"]) for call in message.tool_calls]
        if len(parsed) != 1:
            raise ValueError("strict tool probe expected exactly one structured tool call")
        return {"validated": True}

    def _probe_pydantic(self) -> dict[str, Any]:
        runnable = self.model_builder(self.config).with_structured_output(
            ProbeOutput, method="json_schema", strict=True
        )
        result = runnable.invoke("Return ok=true and value=ok.")
        ProbeOutput.model_validate(result)
        return {"validated": True, "strategy": "json_schema_strict"}

    def _probe_agent(self) -> dict[str, Any]:
        calls: list[str] = []

        def combined_echo(value: str) -> str:
            """Return and record the supplied capability-probe value."""

            calls.append(value)
            return value

        combined_tool = StructuredTool.from_function(combined_echo, name="probe_combined_echo")
        runner = StructuredAgentRunner(
            model=self.model_builder(self.config),
            schema=ProbeOutput,
            tools=[combined_tool],
            system_prompt="Use the provided tool when requested, then return the required schema.",
            name="provider_probe_agent",
        )
        result = runner.invoke("Call probe_combined_echo with ok, then return ok=true and value=ok.")
        if calls != ["ok"]:
            raise ValueError("create_agent probe did not execute its tool exactly once")
        return {
            "validated": True,
            "tool_executed": True,
            "strategy": result.strategy,
            "format_retries": result.format_retries,
        }

    def _probe_reasoning(self, effort: ReasoningEffort) -> dict[str, Any]:
        config = self.config.model_copy(update={"reasoning_effort": effort})
        message = self._text(config)
        return {"effort": effort.value, "has_response": bool(str(message.content).strip())}

    def _probe_usage(self) -> dict[str, Any]:
        if self._text_message is None:
            raise ValueError("text probe did not produce a response")
        usage = usage_from_message(
            self._text_message,
            call_id="probe-text",
            run_id="provider-probe",
            agent_role="provider_probe",
            requested_model=self.config.model,
        )
        fields = [
            name
            for name in ("input_tokens", "output_tokens", "total_tokens", "cost")
            if getattr(usage, name) is not None
        ]
        if not fields:
            raise ValueError("provider returned no usage metadata")
        return {"reported_fields": fields}

    @staticmethod
    def _identity(message: AIMessage | None) -> dict[str, str]:
        if message is None:
            return {}
        metadata = message.response_metadata
        model = metadata.get("model_name") or metadata.get("model") or metadata.get("model_id")
        provider = metadata.get("provider") or metadata.get("provider_name") or metadata.get("provider_slug")
        endpoint = (
            metadata.get("provider_endpoint") or metadata.get("endpoint") or metadata.get("endpoint_id")
        )
        result: dict[str, str] = {}
        if isinstance(model, str) and model:
            result["model"] = model
        if isinstance(provider, str) and provider:
            result["provider"] = provider
        if isinstance(endpoint, str) and endpoint:
            result["endpoint"] = endpoint
        return result

    def _probe_identity(self) -> dict[str, Any]:
        identity = self._identity(self._text_message)
        if not {"model", "provider", "endpoint"}.issubset(identity):
            raise ValueError("response did not identify effective model, provider, and endpoint")
        return identity

    def _probe_fallback(self) -> None:
        configured = self.config.provider_routing()["allow_fallbacks"]
        identity = self._identity(self._text_message)
        metadata = self._text_message.response_metadata if self._text_message is not None else {}
        observed = metadata.get("fallback_observed")
        status = ProbeStatus.PASS if isinstance(observed, bool) else ProbeStatus.INCONCLUSIVE
        self.checks.append(
            ProbeCheck(
                name="fallback_behavior",
                status=status,
                details={
                    "allow_fallbacks": configured,
                    "observed_provider": identity.get("provider"),
                    "router_attempt": metadata.get("router_attempt"),
                    "fallback_observed": observed if isinstance(observed, bool) else None,
                },
            )
        )

    def _probe_require_parameters(self) -> dict[str, Any]:
        config = self.config.model_copy(update={"require_parameters": True})
        message = self._text(config)
        return {"require_parameters": True, "has_response": bool(str(message.content).strip())}

    def _probe_data_collection(self) -> dict[str, Any]:
        config = self.config.model_copy(update={"data_collection": ProviderDataCollection.DENY})
        message = self._text(config)
        return {"data_collection": "deny", "has_response": bool(str(message.content).strip())}


def run_capability_probe(config: OpenRouterConfig) -> CapabilityProbeReport:
    return CapabilityProbe(config).run()
