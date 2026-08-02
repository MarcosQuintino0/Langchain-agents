"""Typed YAML and environment configuration."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Annotated, Any, Literal, cast
from urllib.parse import urlsplit, urlunsplit

import yaml
from pydantic import BaseModel, ConfigDict, Field, SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from qa_agents.exceptions import ConfigurationError
from qa_agents.resources import read_resource_text

RoleName = Literal["discovery", "planner", "builder", "execution_analyst", "auditor", "repairer"]
ProfileName = Literal["C2", "C3"]
ProviderMode = Literal["balanced", "benchmark"]


class RoleModelConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str
    reasoning: Literal["high", "xhigh"]


class ProfileConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    description: str
    roles: dict[RoleName, RoleModelConfig]

    @model_validator(mode="after")
    def has_every_role(self) -> ProfileConfig:
        expected: set[str] = {"discovery", "planner", "builder", "execution_analyst", "auditor", "repairer"}
        if set(self.roles) != expected:
            raise ValueError(f"profile roles must be exactly {sorted(expected)}")
        return self


class StructuredOutputConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    preferred: Literal["json_schema"] = "json_schema"
    fallback: Literal["tool_calling"] = "tool_calling"
    format_repair_attempts: int = Field(default=1, ge=0, le=1)


class ProviderConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: ProviderMode = "balanced"
    require_parameters: bool = True
    data_collection: Literal["deny", "allow"] = "deny"
    zdr: bool = False
    allow_fallbacks: bool = True
    only: list[str] = Field(default_factory=list)
    sort: str | None = None

    @model_validator(mode="after")
    def benchmark_is_reproducible(self) -> ProviderConfig:
        if self.mode == "benchmark":
            if len(self.only) != 1:
                raise ValueError("benchmark mode requires exactly one discovered provider in provider.only")
            if self.allow_fallbacks:
                raise ValueError("benchmark mode must disable provider fallback")
        return self


class ModelsConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    default_model: str
    app_title: str
    max_tokens: int = Field(gt=0)
    max_retries: int = Field(ge=0)
    temperature: float
    structured_output: StructuredOutputConfig
    provider: ProviderConfig


class LimitsConfig(BaseModel):
    model_config = ConfigDict(extra="forbid")
    max_repair_rounds: int = Field(default=2, ge=0)
    max_command_output_bytes: int = Field(gt=0)
    max_source_read_bytes: int = Field(gt=0)
    max_search_results: int = Field(gt=0)
    max_files_per_patch: int = Field(gt=0)
    max_patch_bytes: int = Field(gt=0)
    command_timeout_seconds: int = Field(gt=0)
    cypress_timeout_seconds: int = Field(gt=0)
    llm_timeout_seconds: int = Field(gt=0)
    max_llm_calls: int = Field(gt=0)
    max_total_tokens: int | None = Field(default=None, gt=0)
    max_cost_usd: float | None = Field(default=None, gt=0)
    max_discovery_endpoints_per_shard: int = Field(default=1, ge=1, le=8)
    max_planning_endpoints_per_shard: int = Field(default=1, ge=1, le=4)
    model_context_window_tokens: int = Field(default=131_072, gt=0)
    discovery_max_output_tokens: int = Field(default=12_288, gt=0)
    planner_max_output_tokens: int = Field(default=16_384, gt=0)
    reasoning_output_reserve_tokens: int = Field(default=2_048, ge=0)
    max_model_calls_per_shard: int = Field(default=2, ge=1, le=2)
    max_tool_calls_per_shard: int = Field(default=64, ge=0)
    max_graph_steps: int = Field(default=256, ge=32, le=4096)
    role_context_window_tokens: dict[RoleName, int] = Field(default_factory=dict)
    role_max_output_tokens: dict[RoleName, int] = Field(default_factory=dict)

    @model_validator(mode="after")
    def shard_capacity_is_coherent(self) -> LimitsConfig:
        expected = {
            "discovery",
            "planner",
            "builder",
            "execution_analyst",
            "auditor",
            "repairer",
        }
        for name, values in (
            ("role_context_window_tokens", self.role_context_window_tokens),
            ("role_max_output_tokens", self.role_max_output_tokens),
        ):
            unknown = set(values) - expected
            if unknown or any(value <= 0 for value in values.values()):
                raise ValueError(f"{name} contains invalid roles or token limits: {sorted(unknown)}")
        if self.reasoning_output_reserve_tokens >= min(
            self.discovery_max_output_tokens,
            self.planner_max_output_tokens,
        ):
            raise ValueError("reasoning output reserve must be smaller than every shard output limit")
        return self


def normalize_openrouter_base_url(value: str) -> str:
    """Return a safe HTTP(S) API base without echoing rejected input."""

    if any(ord(character) < 32 for character in value) or "\\" in value:
        raise ValueError("OpenRouter API base URL is invalid")
    parsed = urlsplit(value.strip())
    if (
        parsed.scheme not in {"http", "https"}
        or not parsed.hostname
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
    ):
        raise ValueError("OpenRouter API base URL is invalid")
    try:
        parsed_port = parsed.port
    except ValueError as error:
        raise ValueError("OpenRouter API base URL is invalid") from error
    port = f":{parsed_port}" if parsed_port is not None else ""
    host = parsed.hostname or ""
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    path = parsed.path.rstrip("/") or ""
    return urlunsplit((parsed.scheme.lower(), f"{host.lower()}{port}", path, "", ""))


class OpenRouterSettings(BaseSettings):
    """Secret-bearing settings loaded only by the application boundary."""

    model_config = SettingsConfigDict(
        extra="ignore",
        case_sensitive=True,
        env_file_encoding="utf-8",
        hide_input_in_errors=True,
    )

    api_key: SecretStr | None = Field(default=None, validation_alias="OPENROUTER_API_KEY")
    relay_token: SecretStr | None = Field(default=None, validation_alias="OPENROUTER_RELAY_TOKEN")
    api_base: str = Field(
        default="https://openrouter.ai/api/v1",
        validation_alias="OPENROUTER_API_BASE",
    )
    model: str = Field(default="deepseek/deepseek-v4-flash", validation_alias="OPENROUTER_MODEL")
    app_title: str = Field(default="QA API Agents", validation_alias="OPENROUTER_APP_TITLE")
    app_url: str = Field(default="", validation_alias="OPENROUTER_APP_URL")
    provider_only: Annotated[list[str], NoDecode] = Field(
        default_factory=list, validation_alias="OPENROUTER_PROVIDER_ONLY"
    )
    provider_sort: str | None = Field(default=None, validation_alias="OPENROUTER_PROVIDER_SORT")
    require_parameters: bool = Field(default=True, validation_alias="OPENROUTER_REQUIRE_PARAMETERS")
    data_collection: Literal["deny", "allow"] = Field(
        default="deny", validation_alias="OPENROUTER_DATA_COLLECTION"
    )
    zdr: bool = Field(default=False, validation_alias="OPENROUTER_ZDR")
    langsmith_tracing: bool = Field(default=False, validation_alias="LANGSMITH_TRACING")
    langsmith_api_key: SecretStr | None = Field(default=None, validation_alias="LANGSMITH_API_KEY")
    langsmith_project: str = Field(default="qa-api-agents", validation_alias="LANGSMITH_PROJECT")
    langsmith_endpoint: str | None = Field(default=None, validation_alias="LANGSMITH_ENDPOINT")

    @field_validator("provider_only", mode="before")
    @classmethod
    def parse_provider_list(cls, value: object) -> object:
        if isinstance(value, str):
            return [item.strip() for item in value.split(",") if item.strip()]
        return value

    @field_validator("api_base")
    @classmethod
    def safe_api_base(cls, value: str) -> str:
        return normalize_openrouter_base_url(value)

    @property
    def credential(self) -> SecretStr | None:
        """Prefer an ephemeral relay token over a persisted router key."""

        return self.relay_token or self.api_key


class AppConfig(BaseModel):
    """Fully resolved non-secret runtime configuration."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    project_root: Path
    state_root: Path
    resource_override: Path | None = None
    profile_name: ProfileName
    profile: ProfileConfig
    models: ModelsConfig
    limits: LimitsConfig
    policy_map: dict[str, list[str]]
    openrouter: OpenRouterSettings

    @classmethod
    def load(
        cls,
        profile: ProfileName = "C2",
        *,
        project_root: Path | None = None,
        provider_mode: ProviderMode | None = None,
        load_dotenv: bool = True,
    ) -> AppConfig:
        source_candidate = Path(__file__).resolve().parents[2]
        root = (project_root or source_candidate).resolve()
        config_override = root if (root / "configs").is_dir() else None
        override = root if (root / "configs").is_dir() and (root / "prompts").is_dir() else None
        if project_root is not None or override is not None:
            state_root = root / ".qa-agents"
        else:
            configured_home = os.getenv("QA_AGENTS_HOME")
            state_root = (
                Path(configured_home).expanduser().resolve()
                if configured_home
                else (Path.home() / ".qa-agents").resolve()
            )
        try:
            models_raw = _load_yaml_resource("configs/models.yaml", override=config_override)
            profiles_raw = _load_yaml_resource("configs/profiles.yaml", override=config_override)
            limits_raw = _load_yaml_resource("configs/limits.yaml", override=config_override)
            policy_raw = _load_yaml_resource("configs/policies.yaml", override=config_override)
            profiles = cast(dict[str, Any], profiles_raw["profiles"])
            profile_config = ProfileConfig.model_validate(profiles[profile])
            models_config = ModelsConfig.model_validate(models_raw)
            limits_config = LimitsConfig.model_validate(limits_raw)
            policy_map = {str(role): [str(path) for path in paths] for role, paths in policy_raw.items()}
            settings = OpenRouterSettings(_env_file=state_root / ".env" if load_dotenv else None)
        except (KeyError, OSError, TypeError, ValueError) as error:
            raise ConfigurationError(f"Invalid QA Agents configuration: {error}") from error

        models_config.default_model = settings.model or models_config.default_model
        if "model" in settings.model_fields_set:
            for role_config in profile_config.roles.values():
                role_config.model = models_config.default_model
        models_config.app_title = settings.app_title or models_config.app_title
        models_config.provider.require_parameters = settings.require_parameters
        models_config.provider.data_collection = settings.data_collection
        models_config.provider.zdr = settings.zdr
        if settings.provider_only:
            models_config.provider.only = settings.provider_only
        if settings.provider_sort:
            models_config.provider.sort = settings.provider_sort
        if provider_mode is not None:
            models_config.provider.mode = provider_mode
        if models_config.provider.mode == "benchmark":
            models_config.provider.allow_fallbacks = False
            try:
                models_config.provider = ProviderConfig.model_validate(models_config.provider.model_dump())
            except ValueError as error:
                raise ConfigurationError(
                    f"Invalid QA Agents configuration: benchmark provider: {error}"
                ) from error
        return cls(
            project_root=root,
            state_root=state_root,
            resource_override=override,
            profile_name=profile,
            profile=profile_config,
            models=models_config,
            limits=limits_config,
            policy_map=policy_map,
            openrouter=settings,
        )

    def role(self, role: RoleName) -> RoleModelConfig:
        return self.profile.roles[role]


def _load_yaml_resource(relative: str, *, override: Path | None) -> dict[str, Any]:
    text = (
        (override / relative).read_text(encoding="utf-8")
        if override is not None
        else read_resource_text(relative)
    )
    data = yaml.safe_load(text)
    if not isinstance(data, dict):
        raise ConfigurationError(f"Expected a YAML mapping in packaged resource {relative}")
    return cast(dict[str, Any], data)
