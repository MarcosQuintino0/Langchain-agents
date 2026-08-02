"""Model factory and bounded structured-output agent invocation."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, override

from langchain.agents import create_agent
from langchain.agents.middleware import AgentMiddleware
from langchain.agents.structured_output import (
    MultipleStructuredOutputsError,
    ProviderStrategy,
    StructuredOutputValidationError,
    ToolStrategy,
)
from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.exceptions import OutputParserException
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage
from langchain_core.runnables import RunnableConfig
from pydantic import BaseModel, ValidationError

from qa_agents.exceptions import (
    ConfigurationError,
    ProviderCapabilityError,
)
from qa_agents.exceptions import (
    StructuredOutputError as QaStructuredOutputError,
)
from qa_agents.models.openrouter import OpenRouterConfig, build_openrouter_model
from qa_agents.models.scripted import ScriptedChatModel


class _MissingStructuredResponse(ValueError):
    pass


class _RejectFreeTextToolOutput(AgentMiddleware):
    """Turn a tool-strategy free-text response into our bounded format error."""

    @staticmethod
    def _check(state: Mapping[str, Any]) -> None:
        if state.get("structured_response") is not None:
            return
        messages = state.get("messages", [])
        last_ai = next((item for item in reversed(messages) if isinstance(item, AIMessage)), None)
        if last_ai is not None and not last_ai.tool_calls:
            raise _MissingStructuredResponse("tool strategy returned free text instead of a tool call")

    @override
    def after_model(self, state: Any, runtime: Any) -> dict[str, Any] | None:
        del runtime
        self._check(state)
        return None

    @override
    async def aafter_model(self, state: Any, runtime: Any) -> dict[str, Any] | None:
        del runtime
        self._check(state)
        return None


@dataclass(frozen=True, slots=True)
class StructuredInvocation[ResponseT: BaseModel]:
    """Validated response and the strategy that produced it."""

    value: ResponseT
    strategy: str
    format_retries: int


def _capability_error(error: BaseException) -> bool:
    if isinstance(error, ProviderCapabilityError):
        return True
    text = str(error).lower()
    markers = (
        "response_format is not supported",
        "response format is not supported",
        "json_schema is not supported",
        "json schema is not supported",
        "unsupported parameter: response_format",
        "does not support structured output",
        "tool calling is not supported",
        "tools are not supported",
        "does not support tool calling",
        "unsupported parameter: tools",
        "no endpoints found that support",
        "require_parameters",
    )
    return any(marker in text for marker in markers)


def _format_error(error: BaseException) -> bool:
    return isinstance(
        error,
        (
            _MissingStructuredResponse,
            StructuredOutputValidationError,
            MultipleStructuredOutputsError,
            OutputParserException,
            ValidationError,
            json.JSONDecodeError,
        ),
    )


def _retry_input(inputs: Mapping[str, Any]) -> dict[str, Any]:
    retry = dict(inputs)
    messages = list(inputs.get("messages", []))
    messages.append(
        {
            "role": "user",
            "content": (
                "The previous response did not satisfy the required schema. "
                "Return exactly one response matching the bound schema; do not add free text."
            ),
        }
    )
    retry["messages"] = messages
    return retry


class StructuredAgentRunner[ResponseT: BaseModel]:
    """Provider-native structured output with one controlled format retry.

    LangChain's tool strategy is configured with ``handle_errors=False`` so it cannot
    perform hidden format retries.  A provider capability failure switches once to a
    Pydantic-validated tool strategy; validation failures get exactly one retry total
    for the selected strategy.
    """

    def __init__(
        self,
        *,
        model: BaseChatModel,
        schema: type[ResponseT],
        tools: Sequence[Any] = (),
        system_prompt: str | None = None,
        name: str | None = None,
        format_repair_attempts: int = 1,
    ) -> None:
        if format_repair_attempts not in {0, 1}:
            raise ValueError("format_repair_attempts must be zero or one")
        self.model = model
        self.schema = schema
        self.tools = tuple(tools)
        self.system_prompt = system_prompt
        self.name = name
        self.format_repair_attempts = format_repair_attempts
        self._agents: dict[str, Any] = {}

    def _agent(self, strategy: str) -> Any:
        if strategy not in self._agents:
            response_format: ProviderStrategy[ResponseT] | ToolStrategy[ResponseT]
            if strategy == "provider":
                response_format = ProviderStrategy(self.schema, strict=True)
            elif strategy == "tool":
                response_format = ToolStrategy(self.schema, handle_errors=False)
            else:  # pragma: no cover - private invariant
                raise ValueError(f"unknown structured-output strategy: {strategy}")
            self._agents[strategy] = create_agent(
                model=self.model,
                tools=list(self.tools),
                system_prompt=self.system_prompt,
                middleware=[_RejectFreeTextToolOutput()] if strategy == "tool" else (),
                response_format=response_format,
                name=self.name,
            )
        return self._agents[strategy]

    def _validate_result(self, result: Mapping[str, Any]) -> ResponseT:
        if "structured_response" not in result:
            raise _MissingStructuredResponse("agent returned no structured_response")
        value = result["structured_response"]
        if isinstance(value, self.schema):
            return value
        return self.schema.model_validate(value)

    @staticmethod
    def _inputs(value: str | Mapping[str, Any]) -> dict[str, Any]:
        if isinstance(value, str):
            return {"messages": [{"role": "user", "content": value}]}
        return dict(value)

    def _invoke_strategy(
        self,
        strategy: str,
        inputs: Mapping[str, Any],
        config: RunnableConfig | None,
    ) -> StructuredInvocation[ResponseT]:
        current = dict(inputs)
        for attempt in range(self.format_repair_attempts + 1):
            try:
                raw = self._agent(strategy).invoke(current, config=config)
                if not isinstance(raw, Mapping):
                    raise _MissingStructuredResponse("agent result must be a mapping")
                value = self._validate_result(raw)
                return StructuredInvocation(value=value, strategy=strategy, format_retries=attempt)
            except Exception as exc:
                if not _format_error(exc):
                    raise
                if attempt < self.format_repair_attempts:
                    current = _retry_input(inputs)
                    continue
                raise QaStructuredOutputError(
                    f"{strategy} structured output remained invalid "
                    + (
                        "after one format retry"
                        if self.format_repair_attempts == 1
                        else "without a format retry"
                    )
                ) from exc
        raise AssertionError("unreachable")

    def invoke(
        self,
        inputs: str | Mapping[str, Any],
        *,
        config: RunnableConfig | None = None,
    ) -> StructuredInvocation[ResponseT]:
        normalized = self._inputs(inputs)
        try:
            return self._invoke_strategy("provider", normalized, config)
        except Exception as exc:
            if not _capability_error(exc):
                raise
        try:
            return self._invoke_strategy("tool", normalized, config)
        except Exception as exc:
            if _capability_error(exc):
                raise ProviderCapabilityError(
                    "The selected OpenRouter route does not support the mandatory structured contract"
                ) from exc
            raise

    async def _ainvoke_strategy(
        self,
        strategy: str,
        inputs: Mapping[str, Any],
        config: RunnableConfig | None,
    ) -> StructuredInvocation[ResponseT]:
        current = dict(inputs)
        for attempt in range(self.format_repair_attempts + 1):
            try:
                raw = await self._agent(strategy).ainvoke(current, config=config)
                if not isinstance(raw, Mapping):
                    raise _MissingStructuredResponse("agent result must be a mapping")
                value = self._validate_result(raw)
                return StructuredInvocation(value=value, strategy=strategy, format_retries=attempt)
            except Exception as exc:
                if not _format_error(exc):
                    raise
                if attempt < self.format_repair_attempts:
                    current = _retry_input(inputs)
                    continue
                raise QaStructuredOutputError(
                    f"{strategy} structured output remained invalid "
                    + (
                        "after one format retry"
                        if self.format_repair_attempts == 1
                        else "without a format retry"
                    )
                ) from exc
        raise AssertionError("unreachable")

    async def ainvoke(
        self,
        inputs: str | Mapping[str, Any],
        *,
        config: RunnableConfig | None = None,
    ) -> StructuredInvocation[ResponseT]:
        normalized = self._inputs(inputs)
        try:
            return await self._ainvoke_strategy("provider", normalized, config)
        except Exception as exc:
            if not _capability_error(exc):
                raise
        try:
            return await self._ainvoke_strategy("tool", normalized, config)
        except Exception as exc:
            if _capability_error(exc):
                raise ProviderCapabilityError(
                    "The selected OpenRouter route does not support the mandatory structured contract"
                ) from exc
            raise


class ModelFactory:
    """Role-aware model registry with injectable offline scripts."""

    def __init__(
        self,
        openrouter_by_role: Mapping[str, OpenRouterConfig] | OpenRouterConfig | None = None,
        scripted_outputs_by_role: Mapping[str, Sequence[Any]] | None = None,
        callbacks: Sequence[BaseCallbackHandler] = (),
        callbacks_by_role: Mapping[str, Sequence[BaseCallbackHandler]] | None = None,
        format_repair_attempts: int = 1,
        scripted_offsets: Mapping[str, int] | None = None,
    ) -> None:
        if format_repair_attempts not in {0, 1}:
            raise ConfigurationError("format_repair_attempts must be zero or one")
        if isinstance(openrouter_by_role, OpenRouterConfig):
            self._openrouter_by_role = {"*": openrouter_by_role}
        else:
            self._openrouter_by_role = dict(openrouter_by_role or {})
        self._callbacks = tuple(callbacks)
        self._callbacks_by_role = {
            role: tuple(handlers) for role, handlers in (callbacks_by_role or {}).items()
        }
        self._models: dict[str, BaseChatModel] = {}
        self.format_repair_attempts = format_repair_attempts
        self._invoker: AgentInvoker | None = None
        for role, outputs in (scripted_outputs_by_role or {}).items():
            self.inject_scripted(role, outputs, initial_cursor=(scripted_offsets or {}).get(role, 0))

    @classmethod
    def from_openrouter(
        cls,
        config: OpenRouterConfig,
        *,
        callbacks: Sequence[BaseCallbackHandler] = (),
    ) -> ModelFactory:
        return cls(config, callbacks=callbacks)

    def inject_scripted(
        self,
        role: str,
        outputs: Sequence[Any],
        *,
        repeat_last: bool = False,
        initial_cursor: int = 0,
    ) -> None:
        """Replace one role with a finite deterministic response sequence."""

        if not role.strip():
            raise ConfigurationError("scripted model role cannot be empty")
        self._models[role] = ScriptedChatModel(
            responses=list(outputs),
            repeat_last=repeat_last,
            route_by_payload=role == "builder",
            initial_cursor=initial_cursor,
            model_name=f"scripted/{role}",
        )
        if self._invoker is not None:
            self._invoker.clear_role(role)

    def model_for(self, role: str) -> BaseChatModel:
        if role in self._models:
            return self._models[role]
        config = self._openrouter_by_role.get(role) or self._openrouter_by_role.get("*")
        if config is None:
            raise ConfigurationError(f"no model or scripted outputs configured for role '{role}'")
        model = build_openrouter_model(config)
        self._models[role] = model
        return model

    def callbacks_for(self, role: str) -> tuple[BaseCallbackHandler, ...]:
        """Return callbacks for the complete agent run, including its tools."""

        return (
            *self._callbacks,
            *self._callbacks_by_role.get("*", ()),
            *self._callbacks_by_role.get(role, ()),
        )

    def invoke_structured[ResponseT: BaseModel](
        self,
        role: str,
        schema: type[ResponseT],
        system_prompt: str,
        user_payload: str | Mapping[str, Any],
        tools: Sequence[Any] = (),
        fresh: bool = True,
    ) -> ResponseT:
        if self._invoker is None:
            self._invoker = AgentInvoker(self)
        return self._invoker.invoke_structured(
            role,
            schema,
            system_prompt,
            user_payload,
            tools,
            fresh,
        )


class AgentInvoker:
    """Stable facade used by role modules and deterministic graph nodes."""

    def __init__(self, factory: ModelFactory) -> None:
        self.factory = factory
        self._runners: dict[tuple[object, ...], StructuredAgentRunner[Any]] = {}

    def clear_role(self, role: str) -> None:
        self._runners = {key: runner for key, runner in self._runners.items() if key[0] != role}

    @staticmethod
    def _payload_input(payload: str | Mapping[str, Any]) -> str | Mapping[str, Any]:
        if isinstance(payload, str) or "messages" in payload:
            return payload
        return json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str)

    @staticmethod
    def _tool_identity(tool: Any) -> str:
        name = getattr(tool, "name", None) or getattr(tool, "__name__", None)
        return str(name or type(tool).__qualname__)

    def _runner[ResponseT: BaseModel](
        self,
        role: str,
        schema: type[ResponseT],
        system_prompt: str,
        tools: Sequence[Any],
        fresh: bool,
    ) -> StructuredAgentRunner[ResponseT]:
        key = (
            role,
            schema,
            system_prompt,
            tuple(self._tool_identity(tool) for tool in tools),
        )
        if fresh or key not in self._runners:
            runner: StructuredAgentRunner[ResponseT] = StructuredAgentRunner(
                model=self.factory.model_for(role),
                schema=schema,
                tools=tools,
                system_prompt=system_prompt,
                name=f"{role}_agent",
                format_repair_attempts=self.factory.format_repair_attempts,
            )
            if not fresh:
                self._runners[key] = runner
            return runner
        return self._runners[key]

    def invoke_structured[ResponseT: BaseModel](
        self,
        role: str,
        schema: type[ResponseT],
        system_prompt: str,
        user_payload: str | Mapping[str, Any],
        tools: Sequence[Any] = (),
        fresh: bool = True,
    ) -> ResponseT:
        """Return only the validated schema instance expected by agent modules."""

        runner = self._runner(role, schema, system_prompt, tools, fresh)
        callbacks = self.factory.callbacks_for(role)
        config: RunnableConfig | None = {"callbacks": list(callbacks)} if callbacks else None
        return runner.invoke(self._payload_input(user_payload), config=config).value

    async def ainvoke_structured[ResponseT: BaseModel](
        self,
        role: str,
        schema: type[ResponseT],
        system_prompt: str,
        user_payload: str | Mapping[str, Any],
        tools: Sequence[Any] = (),
        fresh: bool = True,
    ) -> ResponseT:
        runner = self._runner(role, schema, system_prompt, tools, fresh)
        callbacks = self.factory.callbacks_for(role)
        config: RunnableConfig | None = {"callbacks": list(callbacks)} if callbacks else None
        result = await runner.ainvoke(self._payload_input(user_payload), config=config)
        return result.value
