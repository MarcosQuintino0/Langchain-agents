"""Deterministic LangChain chat model for offline tests and graph simulations."""

from __future__ import annotations

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from threading import Lock
from typing import Any, override

from langchain_core.callbacks import AsyncCallbackManagerForLLMRun, CallbackManagerForLLMRun
from langchain_core.language_models import LanguageModelInput
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import AIMessage, BaseMessage, HumanMessage
from langchain_core.outputs import ChatGeneration, ChatResult
from langchain_core.runnables import Runnable
from pydantic import BaseModel, ConfigDict, Field, PrivateAttr


class ScriptedModelExhausted(RuntimeError):
    """Raised instead of silently recycling responses."""


@dataclass(frozen=True, slots=True)
class ScriptedResponse:
    """A response envelope with optional provider-like metadata."""

    payload: object = ""
    usage_metadata: Mapping[str, Any] | None = None
    response_metadata: Mapping[str, Any] = field(default_factory=dict)


@dataclass(frozen=True, slots=True)
class ScriptedCall:
    """Prompt-free evidence of one model invocation."""

    message_count: int
    message_types: tuple[str, ...]
    kwarg_names: tuple[str, ...]
    tool_names: tuple[str, ...]


def _tool_name(tool: object) -> str | None:
    name = getattr(tool, "name", None)
    if isinstance(name, str):
        return name
    if isinstance(tool, type):
        return tool.__name__
    if isinstance(tool, Mapping):
        function = tool.get("function")
        if isinstance(function, Mapping) and isinstance(function.get("name"), str):
            return str(function["name"])
        if isinstance(tool.get("name"), str):
            return str(tool["name"])
    return None


class ScriptedChatModel(BaseChatModel):
    """A finite, concurrency-safe sequence of scripted chat responses.

    Pydantic objects and plain mappings automatically become provider JSON when a
    native ``response_format`` is bound, or a structured tool call when tools are
    bound.  This makes the same fixture usable for both structured-output strategies.
    No prompt text is retained in ``calls``.
    """

    model_config = ConfigDict(arbitrary_types_allowed=True)

    responses: list[Any] = Field(min_length=1)
    model_name: str = "scripted/offline"
    provider_name: str = "scripted"
    repeat_last: bool = False
    route_by_payload: bool = False
    initial_cursor: int = Field(default=0, ge=0)

    _cursor: int = PrivateAttr(default=0)
    _consumed: set[int] = PrivateAttr(default_factory=set)
    _calls: list[ScriptedCall] = PrivateAttr(default_factory=list)
    _lock: Lock = PrivateAttr(default_factory=Lock)

    def model_post_init(self, context: Any, /) -> None:
        del context
        self._cursor = self.initial_cursor
        self._consumed = set(range(min(self.initial_cursor, len(self.responses))))

    @property
    @override
    def _llm_type(self) -> str:
        return "qa-agents-scripted"

    @property
    @override
    def _identifying_params(self) -> dict[str, Any]:
        return {"model_name": self.model_name, "provider": self.provider_name}

    @property
    def calls(self) -> tuple[ScriptedCall, ...]:
        with self._lock:
            return tuple(self._calls)

    @property
    def call_count(self) -> int:
        with self._lock:
            return len(self._calls)

    def reset(self) -> None:
        with self._lock:
            self._cursor = 0
            self._consumed.clear()
            self._calls.clear()

    @staticmethod
    def _payload_mapping(messages: list[BaseMessage]) -> Mapping[str, Any] | None:
        human = next((message for message in reversed(messages) if isinstance(message, HumanMessage)), None)
        if human is None or not isinstance(human.content, str):
            return None
        try:
            value = json.loads(human.content)
        except json.JSONDecodeError:
            return None
        return value if isinstance(value, Mapping) else None

    @staticmethod
    def _step_mapping(step: Any) -> Mapping[str, Any] | None:
        payload = step.payload if isinstance(step, ScriptedResponse) else step
        if isinstance(payload, BaseModel):
            return payload.model_dump(mode="json")
        return payload if isinstance(payload, Mapping) else None

    def _routed_index(self, messages: list[BaseMessage]) -> int | None:
        if not self.route_by_payload:
            return None
        payload = self._payload_mapping(messages)
        mode = payload.get("mode") if payload is not None else None
        if mode not in {"foundation", "resource"}:
            return None
        work_unit = payload.get("work_unit") if payload is not None else None
        requested_id = work_unit.get("work_unit_id") if isinstance(work_unit, Mapping) else None
        for index, step in enumerate(self.responses):
            if index in self._consumed:
                continue
            candidate = self._step_mapping(step)
            if candidate is None or candidate.get("mode") != mode:
                continue
            if mode == "resource" and candidate.get("work_unit_id") != requested_id:
                continue
            return index
        raise ScriptedModelExhausted(f"no scripted {mode} response matches work_unit_id={requested_id!r}")

    @override
    def bind_tools(
        self,
        tools: Sequence[dict[str, Any] | type[BaseModel] | Any],
        *,
        tool_choice: dict[str, Any] | str | bool | None = None,
        strict: bool | None = None,
        parallel_tool_calls: bool | None = None,
        **kwargs: Any,
    ) -> Runnable[LanguageModelInput, AIMessage]:
        bind_kwargs = dict(kwargs)
        bind_kwargs["tools"] = list(tools)
        if tool_choice is not None:
            bind_kwargs["tool_choice"] = tool_choice
        if strict is not None:
            bind_kwargs["strict"] = strict
        if parallel_tool_calls is not None:
            bind_kwargs["parallel_tool_calls"] = parallel_tool_calls
        return self.bind(**bind_kwargs)

    def _next_step(self, messages: list[BaseMessage], kwargs: Mapping[str, Any]) -> tuple[int, Any]:
        tools = kwargs.get("tools")
        tool_names = (
            tuple(name for item in tools if (name := _tool_name(item)) is not None)
            if isinstance(tools, Sequence)
            else ()
        )
        call = ScriptedCall(
            message_count=len(messages),
            message_types=tuple(message.type for message in messages),
            kwarg_names=tuple(sorted(str(name) for name in kwargs)),
            tool_names=tool_names,
        )
        with self._lock:
            self._calls.append(call)
            routed = self._routed_index(messages)
            if routed is not None:
                index = routed
                self._consumed.add(index)
                return index, self.responses[index]
            while self._cursor in self._consumed:
                self._cursor += 1
            index = self._cursor
            if index >= len(self.responses):
                if not self.repeat_last:
                    raise ScriptedModelExhausted(
                        f"scripted responses exhausted after {len(self.responses)} calls"
                    )
                index = len(self.responses) - 1
            else:
                self._consumed.add(index)
                self._cursor += 1
            return index, self.responses[index]

    def _payload_message(self, payload: object, index: int, kwargs: Mapping[str, Any]) -> AIMessage:
        if isinstance(payload, AIMessage):
            return payload.model_copy(deep=True)

        if isinstance(payload, BaseModel):
            structured: dict[str, Any] = payload.model_dump(mode="json")
            schema_name = payload.__class__.__name__
        elif isinstance(payload, Mapping):
            message_keys = {"content", "tool_calls", "usage_metadata", "response_metadata"}
            if message_keys.intersection(payload):
                return AIMessage.model_validate(dict(payload))
            structured = dict(payload)
            schema_name = "structured_response"
        elif isinstance(payload, str):
            return AIMessage(content=payload)
        else:
            return AIMessage(content=json.dumps(payload, default=str, sort_keys=True))

        if "response_format" in kwargs:
            return AIMessage(content=json.dumps(structured, sort_keys=True, separators=(",", ":")))

        tools = kwargs.get("tools")
        names = (
            [name for item in tools if (name := _tool_name(item)) is not None]
            if isinstance(tools, Sequence)
            else []
        )
        selected_name = schema_name if schema_name in names else (names[-1] if names else None)
        if selected_name is not None:
            return AIMessage(
                content="",
                tool_calls=[
                    {
                        "name": selected_name,
                        "args": structured,
                        "id": f"scripted-{index + 1}",
                        "type": "tool_call",
                    }
                ],
            )
        return AIMessage(content=json.dumps(structured, sort_keys=True, separators=(",", ":")))

    def _message_from_step(self, step: Any, index: int, kwargs: Mapping[str, Any]) -> AIMessage:
        if isinstance(step, BaseException):
            raise step
        envelope = step if isinstance(step, ScriptedResponse) else ScriptedResponse(payload=step)
        message = self._payload_message(envelope.payload, index, kwargs)
        message.response_metadata.update(envelope.response_metadata)
        message.response_metadata.setdefault("model_name", self.model_name)
        message.response_metadata.setdefault("provider", self.provider_name)
        message.response_metadata.setdefault("finish_reason", "stop")
        if envelope.usage_metadata is not None:
            message.usage_metadata = dict(envelope.usage_metadata)  # type: ignore[assignment]
        return message

    @override
    def _generate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: CallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        del stop, run_manager
        index, step = self._next_step(messages, kwargs)
        message = self._message_from_step(step, index, kwargs)
        return ChatResult(
            generations=[ChatGeneration(message=message)],
            llm_output={"model_name": self.model_name, "provider": self.provider_name},
        )

    @override
    async def _agenerate(
        self,
        messages: list[BaseMessage],
        stop: list[str] | None = None,
        run_manager: AsyncCallbackManagerForLLMRun | None = None,
        **kwargs: Any,
    ) -> ChatResult:
        del run_manager
        return self._generate(messages, stop=stop, **kwargs)
