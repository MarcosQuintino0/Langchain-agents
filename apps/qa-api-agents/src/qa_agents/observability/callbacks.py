"""LangChain callbacks that emit prompt-free local trace events."""

from __future__ import annotations

from collections.abc import Mapping
from threading import Lock
from time import monotonic
from typing import Any, cast, override
from uuid import UUID

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage, BaseMessage
from langchain_core.outputs import ChatGeneration, LLMResult

from qa_agents.models.usage import usage_from_message
from qa_agents.observability.local_trace import LocalTraceWriter, TraceEvent, sanitize_data

_ALLOWED_METADATA = {
    "thread_id",
    "profile",
    "agent_role",
    "phase",
    "structured_strategy",
    "attempt",
    "format_retry",
}


def _metadata_subset(metadata: Mapping[str, Any] | None) -> dict[str, Any]:
    if not metadata:
        return {}
    selected = {key: metadata[key] for key in _ALLOWED_METADATA if key in metadata}
    sanitized = sanitize_data(selected)
    return cast("dict[str, Any]", sanitized)


class LocalTraceCallbackHandler(BaseCallbackHandler):
    """Record lifecycle, usage, provider identity, and tool names locally."""

    def __init__(
        self,
        writer: LocalTraceWriter,
        *,
        agent_role: str,
        requested_model: str,
        reasoning_effort: str | None = None,
        phase: str | None = None,
    ) -> None:
        self.writer = writer
        self.agent_role = agent_role
        self.requested_model = requested_model
        self.reasoning_effort = reasoning_effort
        self.phase = phase
        self._started: dict[UUID, float] = {}
        self._tool_started: dict[UUID, float] = {}
        self._lock = Lock()

    def _start(self, run_id: UUID) -> None:
        with self._lock:
            self._started[run_id] = monotonic()

    def _duration(self, run_id: UUID) -> float | None:
        with self._lock:
            started = self._started.pop(run_id, None)
        return None if started is None else max(0.0, monotonic() - started)

    @override
    def on_chat_model_start(
        self,
        serialized: dict[str, Any],
        messages: list[list[BaseMessage]],
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> None:
        del serialized, tags, kwargs
        self._start(run_id)
        self.writer.emit(
            "llm_start",
            agent_role=self.agent_role,
            phase=self.phase,
            requested_model=self.requested_model,
            reasoning_effort=self.reasoning_effort,
            status="started",
            metadata={
                "llm_run_id": str(run_id),
                "parent_run_id": str(parent_run_id) if parent_run_id else None,
                "batch_size": len(messages),
                "message_counts": [len(batch) for batch in messages],
                **_metadata_subset(metadata),
            },
        )

    @override
    def on_llm_start(
        self,
        serialized: dict[str, Any],
        prompts: list[str],
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> None:
        del serialized, tags, kwargs
        self._start(run_id)
        self.writer.emit(
            "llm_start",
            agent_role=self.agent_role,
            phase=self.phase,
            requested_model=self.requested_model,
            reasoning_effort=self.reasoning_effort,
            status="started",
            metadata={
                "llm_run_id": str(run_id),
                "parent_run_id": str(parent_run_id) if parent_run_id else None,
                "batch_size": len(prompts),
                **_metadata_subset(metadata),
            },
        )

    @staticmethod
    def _message(response: LLMResult) -> AIMessage | None:
        for candidates in response.generations:
            if candidates and isinstance(candidates[0], ChatGeneration):
                message = candidates[0].message
                if isinstance(message, AIMessage):
                    return message
        return None

    @override
    def on_llm_end(
        self,
        response: LLMResult,
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        **kwargs: Any,
    ) -> None:
        del tags, kwargs
        duration = self._duration(run_id)
        message = self._message(response)
        if message is None:
            self.writer.emit(
                "llm_end",
                agent_role=self.agent_role,
                phase=self.phase,
                requested_model=self.requested_model,
                reasoning_effort=self.reasoning_effort,
                duration_seconds=duration,
                status="completed_without_ai_message",
                metadata={"llm_run_id": str(run_id)},
            )
            return

        usage = usage_from_message(
            message,
            call_id=str(run_id),
            run_id=self.writer.run_id,
            agent_role=self.agent_role,
            phase=self.phase,
            requested_model=self.requested_model,
            reasoning_effort=self.reasoning_effort,
            duration_seconds=duration,
            retries=None,
            llm_output=response.llm_output,
        )
        self.writer.record(
            TraceEvent(
                event_type="llm_end",
                run_id=self.writer.run_id,
                agent_role=self.agent_role,
                phase=self.phase,
                requested_model=self.requested_model,
                effective_model=usage.effective_model,
                provider=usage.provider,
                endpoint=usage.endpoint,
                reasoning_effort=self.reasoning_effort,
                duration_seconds=duration,
                retries=usage.retries,
                tool_calls=usage.tool_calls,
                finish_reason=usage.finish_reason,
                status="completed",
                usage=usage,
                metadata={
                    "llm_run_id": str(run_id),
                    "parent_run_id": str(parent_run_id) if parent_run_id else None,
                    "router_attempt": message.response_metadata.get("router_attempt"),
                    "router_strategy": message.response_metadata.get("router_strategy"),
                    "fallback_observed": message.response_metadata.get("fallback_observed"),
                },
            )
        )

    @override
    def on_llm_error(
        self,
        error: BaseException,
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        **kwargs: Any,
    ) -> None:
        del tags, kwargs
        self.writer.emit(
            "llm_error",
            agent_role=self.agent_role,
            phase=self.phase,
            requested_model=self.requested_model,
            reasoning_effort=self.reasoning_effort,
            duration_seconds=self._duration(run_id),
            status="error",
            error=cast("dict[str, Any]", sanitize_data(error)),
            metadata={
                "llm_run_id": str(run_id),
                "parent_run_id": str(parent_run_id) if parent_run_id else None,
            },
        )

    @override
    def on_tool_start(
        self,
        serialized: dict[str, Any],
        input_str: str,
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        metadata: dict[str, Any] | None = None,
        inputs: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> None:
        del input_str, tags, metadata, inputs, kwargs
        with self._lock:
            self._tool_started[run_id] = monotonic()
        name = serialized.get("name") if isinstance(serialized.get("name"), str) else "unknown"
        self.writer.emit(
            "tool_start",
            agent_role=self.agent_role,
            phase=self.phase,
            tool_calls=(name,),
            status="started",
            metadata={
                "tool_run_id": str(run_id),
                "parent_run_id": str(parent_run_id) if parent_run_id else None,
            },
        )

    @override
    def on_tool_end(
        self,
        output: Any,
        *,
        run_id: UUID,
        parent_run_id: UUID | None = None,
        tags: list[str] | None = None,
        **kwargs: Any,
    ) -> None:
        del output, tags, kwargs
        with self._lock:
            started = self._tool_started.pop(run_id, None)
        duration = None if started is None else max(0.0, monotonic() - started)
        self.writer.emit(
            "tool_end",
            agent_role=self.agent_role,
            phase=self.phase,
            duration_seconds=duration,
            status="completed",
            metadata={
                "tool_run_id": str(run_id),
                "parent_run_id": str(parent_run_id) if parent_run_id else None,
            },
        )
