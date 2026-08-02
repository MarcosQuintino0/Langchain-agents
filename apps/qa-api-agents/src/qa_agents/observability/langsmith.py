"""Privacy-conservative optional LangSmith tracing adapter."""

from __future__ import annotations

import os
from collections.abc import Iterator, Mapping
from contextlib import AbstractContextManager, contextmanager, nullcontext
from typing import Any, Self, cast

from pydantic import BaseModel, ConfigDict, SecretStr

from qa_agents.exceptions import ConfigurationError
from qa_agents.observability.local_trace import sanitize_data


def _env_enabled() -> bool:
    value = os.getenv("LANGSMITH_TRACING", "false").strip().lower()
    if value in {"1", "true", "yes", "on"}:
        return True
    if value in {"0", "false", "no", "off", ""}:
        return False
    raise ConfigurationError("LANGSMITH_TRACING must be a boolean value")


class LangSmithSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    enabled: bool = False
    api_key: SecretStr | None = None
    project: str = "qa-api-agents"
    endpoint: str | None = None

    @classmethod
    def from_environment(cls) -> Self:
        return cls(
            enabled=_env_enabled(),
            api_key=os.getenv("LANGSMITH_API_KEY") or None,
            project=os.getenv("LANGSMITH_PROJECT") or "qa-api-agents",
            endpoint=os.getenv("LANGSMITH_ENDPOINT") or None,
        )


def _safe_metadata(value: Mapping[str, Any]) -> dict[str, Any]:
    allow = {"run_id", "thread_id", "agent_role", "profile", "phase"}
    sanitized = sanitize_data({key: item for key, item in value.items() if key in allow})
    return cast("dict[str, Any]", sanitized)


class LangSmithAdapter:
    """Create a tracing context only when explicitly enabled.

    Inputs and outputs are hidden at the client boundary.  This prevents backend
    source, prompts, vault content, and consumer payloads from being uploaded.
    """

    def __init__(self, settings: LangSmithSettings | None = None) -> None:
        self.settings = settings or LangSmithSettings()
        self._client: Any | None = None

    @property
    def enabled(self) -> bool:
        return self.settings.enabled

    def _get_client(self) -> Any:
        if self._client is not None:
            return self._client
        if self.settings.api_key is None or not self.settings.api_key.get_secret_value():
            raise ConfigurationError("LANGSMITH_API_KEY is required when LANGSMITH_TRACING=true")
        try:
            from langsmith import Client
        except ImportError as exc:  # pragma: no cover - dependency is currently transitive
            raise ConfigurationError("LangSmith tracing was enabled but langsmith is not installed") from exc
        self._client = Client(
            api_url=self.settings.endpoint,
            api_key=self.settings.api_key.get_secret_value(),
            hide_inputs=True,
            hide_outputs=True,
            hide_metadata=_safe_metadata,
            omit_traced_runtime_info=True,
        )
        return self._client

    def context(
        self,
        *,
        run_id: str,
        agent_role: str,
        profile: str,
        phase: str | None = None,
    ) -> AbstractContextManager[None]:
        if not self.enabled:
            return nullcontext()
        return self._enabled_context(
            run_id=run_id,
            agent_role=agent_role,
            profile=profile,
            phase=phase,
        )

    @contextmanager
    def _enabled_context(
        self,
        *,
        run_id: str,
        agent_role: str,
        profile: str,
        phase: str | None,
    ) -> Iterator[None]:
        from langsmith.run_helpers import tracing_context

        metadata = _safe_metadata(
            {
                "run_id": run_id,
                "thread_id": run_id,
                "agent_role": agent_role,
                "profile": profile,
                "phase": phase,
            }
        )
        with tracing_context(
            project_name=self.settings.project,
            tags=[agent_role, profile],
            metadata=metadata,
            enabled=True,
            client=self._get_client(),
        ):
            yield
