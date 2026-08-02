"""OpenRouter model construction with explicit, reproducible routing policies."""

from __future__ import annotations

import os
from collections.abc import Mapping, Sequence
from enum import StrEnum
from typing import Any, Self, override

from langchain_core.callbacks import BaseCallbackHandler
from langchain_core.messages import AIMessage
from langchain_core.outputs import ChatResult
from langchain_openrouter import ChatOpenRouter
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator

from qa_agents.config import normalize_openrouter_base_url
from qa_agents.exceptions import ConfigurationError

DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-v4-flash"


class OpenRouterMode(StrEnum):
    """Provider routing modes exposed by the application."""

    BALANCED = "balanced"
    BENCHMARK = "benchmark"


class ReasoningEffort(StrEnum):
    """Reasoning efforts accepted by the installed ChatOpenRouter integration."""

    XHIGH = "xhigh"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    MINIMAL = "minimal"
    NONE = "none"


class ReasoningSummary(StrEnum):
    AUTO = "auto"
    CONCISE = "concise"
    DETAILED = "detailed"


class ProviderDataCollection(StrEnum):
    ALLOW = "allow"
    DENY = "deny"


def _optional_env(name: str) -> str | None:
    value = os.getenv(name)
    if value is None or not value.strip():
        return None
    return value.strip()


def _env_bool(name: str, default: bool) -> bool:
    raw = _optional_env(name)
    if raw is None:
        return default
    normalized = raw.lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise ConfigurationError(f"{name} must be a boolean value")


def _env_number(name: str, converter: type[int] | type[float]) -> int | float | None:
    raw = _optional_env(name)
    if raw is None:
        return None
    try:
        return converter(raw)
    except ValueError as exc:
        raise ConfigurationError(f"{name} must be a valid {converter.__name__}") from exc


class OpenRouterConfig(BaseModel):
    """Validated configuration for a dedicated :class:`ChatOpenRouter` instance.

    Provider slugs are always supplied by configuration or a capability probe.  This
    class deliberately never guesses a provider slug.
    """

    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, hide_input_in_errors=True)

    model: str = DEFAULT_OPENROUTER_MODEL
    api_key: SecretStr | None = Field(default=None, repr=False)
    base_url: str = "https://openrouter.ai/api/v1"
    mode: OpenRouterMode = OpenRouterMode.BALANCED
    reasoning_effort: ReasoningEffort = ReasoningEffort.HIGH
    reasoning_summary: ReasoningSummary = ReasoningSummary.AUTO
    temperature: float = 0
    max_tokens: int | None = Field(default=None, gt=0)
    max_retries: int = Field(default=2, ge=0, le=10)
    timeout_ms: int | None = Field(default=None, gt=0)
    app_title: str = "QA API Agents"
    app_url: str | None = None
    provider_only: tuple[str, ...] = ()
    provider_sort: str | None = None
    require_parameters: bool = True
    data_collection: ProviderDataCollection = ProviderDataCollection.DENY
    zdr: bool = False
    router_metadata: bool = True

    @field_validator("base_url")
    @classmethod
    def safe_base_url(cls, value: str) -> str:
        return normalize_openrouter_base_url(value)

    @field_validator("provider_only", mode="before")
    @classmethod
    def parse_provider_only(cls, value: object) -> object:
        if value is None or value == "":
            return ()
        if isinstance(value, str):
            return tuple(part.strip() for part in value.split(",") if part.strip())
        return value

    @field_validator("provider_only")
    @classmethod
    def unique_provider_slugs(cls, value: tuple[str, ...]) -> tuple[str, ...]:
        if any(not item.strip() for item in value):
            raise ValueError("provider slugs cannot be empty")
        return tuple(dict.fromkeys(item.strip() for item in value))

    @model_validator(mode="after")
    def benchmark_has_one_provider(self) -> Self:
        if self.mode == OpenRouterMode.BENCHMARK and len(self.provider_only) != 1:
            raise ValueError("benchmark mode requires exactly one configured provider slug")
        return self

    @classmethod
    def from_environment(cls, overrides: Mapping[str, Any] | None = None) -> Self:
        """Load public settings and the optional secret from process environment."""

        values: dict[str, Any] = {
            "model": _optional_env("OPENROUTER_MODEL") or DEFAULT_OPENROUTER_MODEL,
            "api_key": _optional_env("OPENROUTER_RELAY_TOKEN") or _optional_env("OPENROUTER_API_KEY"),
            "base_url": _optional_env("OPENROUTER_API_BASE") or "https://openrouter.ai/api/v1",
            "mode": _optional_env("OPENROUTER_MODE") or OpenRouterMode.BALANCED,
            "reasoning_effort": _optional_env("OPENROUTER_REASONING_EFFORT") or ReasoningEffort.HIGH,
            "reasoning_summary": _optional_env("OPENROUTER_REASONING_SUMMARY") or ReasoningSummary.AUTO,
            "app_title": _optional_env("OPENROUTER_APP_TITLE") or "QA API Agents",
            "app_url": _optional_env("OPENROUTER_APP_URL"),
            "provider_only": _optional_env("OPENROUTER_PROVIDER_ONLY") or (),
            "provider_sort": _optional_env("OPENROUTER_PROVIDER_SORT"),
            "require_parameters": _env_bool("OPENROUTER_REQUIRE_PARAMETERS", True),
            "data_collection": _optional_env("OPENROUTER_DATA_COLLECTION") or "deny",
            "zdr": _env_bool("OPENROUTER_ZDR", False),
            "router_metadata": _env_bool("OPENROUTER_ROUTER_METADATA", True),
        }
        optional_values = {
            "temperature": _env_number("OPENROUTER_TEMPERATURE", float),
            "max_tokens": _env_number("OPENROUTER_MAX_TOKENS", int),
            "max_retries": _env_number("OPENROUTER_MAX_RETRIES", int),
            "timeout_ms": _env_number("OPENROUTER_TIMEOUT_MS", int),
        }
        values.update({key: value for key, value in optional_values.items() if value is not None})
        if overrides:
            values.update(overrides)
        return cls.model_validate(values)

    def provider_routing(self) -> dict[str, Any]:
        """Return the OpenRouter ``provider`` object without implicit slugs."""

        routing: dict[str, Any] = {
            "allow_fallbacks": self.mode == OpenRouterMode.BALANCED,
            "require_parameters": self.require_parameters,
            "data_collection": self.data_collection.value,
            "zdr": self.zdr,
        }
        if self.provider_only:
            routing["only"] = list(self.provider_only)
        if self.provider_sort:
            routing["sort"] = self.provider_sort
        return routing

    def reasoning(self) -> dict[str, str]:
        return {
            "effort": self.reasoning_effort.value,
            "summary": self.reasoning_summary.value,
        }


class ObservableChatOpenRouter(ChatOpenRouter):
    """Dedicated integration that retains OpenRouter's opt-in routing evidence."""

    @override
    def _create_chat_result(self, response: Any) -> ChatResult:
        raw = response if isinstance(response, dict) else response.model_dump(by_alias=True)
        result = super()._create_chat_result(raw)
        router = raw.get("openrouter_metadata")
        if not isinstance(router, Mapping):
            return result

        selected: Mapping[str, Any] | None = None
        endpoints = router.get("endpoints")
        if isinstance(endpoints, Mapping):
            available = endpoints.get("available")
            if isinstance(available, list):
                selected = next(
                    (
                        item
                        for item in available
                        if isinstance(item, Mapping) and item.get("selected") is True
                    ),
                    None,
                )
        provider = selected.get("provider") if selected is not None else None
        effective_model = selected.get("model") if selected is not None else raw.get("model")
        endpoint = selected.get("endpoint") if selected is not None else None
        if endpoint is None and selected is not None:
            endpoint = selected.get("model")
        attempt = router.get("attempt")
        routing_metadata = {
            "provider": provider,
            "effective_model": effective_model,
            "provider_endpoint": endpoint,
            "router_strategy": router.get("strategy"),
            "router_region": router.get("region"),
            "router_attempt": attempt,
            "fallback_observed": isinstance(attempt, int) and attempt > 1,
        }
        filtered = {key: value for key, value in routing_metadata.items() if value is not None}
        if result.llm_output is None:
            result.llm_output = {}
        result.llm_output.update(filtered)
        for generation in result.generations:
            if isinstance(generation.message, AIMessage):
                generation.message.response_metadata.update(filtered)
                if isinstance(effective_model, str):
                    generation.message.response_metadata["model_name"] = effective_model
        return result


def build_openrouter_model(
    config: OpenRouterConfig,
    *,
    callbacks: Sequence[BaseCallbackHandler] = (),
) -> ChatOpenRouter:
    """Build the installed dedicated OpenRouter integration.

    Construction fails before any network request when the key is absent.  Offline
    workflows should select :class:`qa_agents.models.scripted.ScriptedChatModel`.
    """

    if config.api_key is None or not config.api_key.get_secret_value():
        raise ConfigurationError(
            "OpenRouter authentication is required for online calls; configure a key or ephemeral relay "
            "token, or use the scripted model offline"
        )

    headers = {"X-OpenRouter-Metadata": "enabled"} if config.router_metadata else None
    return ObservableChatOpenRouter(
        model_name=config.model,
        api_key=config.api_key,
        base_url=config.base_url,
        temperature=config.temperature,
        max_tokens=config.max_tokens,
        max_retries=config.max_retries,
        timeout=config.timeout_ms,
        reasoning=config.reasoning(),
        openrouter_provider=config.provider_routing(),
        app_title=config.app_title,
        app_url=config.app_url,
        callbacks=list(callbacks),
        default_headers=headers,
    )
