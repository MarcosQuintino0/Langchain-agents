from __future__ import annotations

import shutil
from pathlib import Path
from typing import get_args, get_type_hints

import pytest
from pydantic import ValidationError

from qa_agents.config import (
    AppConfig,
    LimitsConfig,
    OpenRouterSettings,
    ProfileConfig,
    ProviderConfig,
    RoleModelConfig,
    StructuredOutputConfig,
)
from qa_agents.exceptions import ConfigurationError
from qa_agents.state import QaRunState, ResourceBranchState, append_items, append_strings, merge_usage

PROJECT_ROOT = Path(__file__).resolve().parents[2]
OPENROUTER_ENV = (
    "OPENROUTER_API_KEY",
    "OPENROUTER_MODEL",
    "OPENROUTER_APP_TITLE",
    "OPENROUTER_APP_URL",
    "OPENROUTER_PROVIDER_ONLY",
    "OPENROUTER_PROVIDER_SORT",
    "OPENROUTER_REQUIRE_PARAMETERS",
    "OPENROUTER_DATA_COLLECTION",
    "OPENROUTER_ZDR",
    "LANGSMITH_TRACING",
    "LANGSMITH_API_KEY",
)
ROLES = {
    "discovery",
    "planner",
    "builder",
    "execution_analyst",
    "auditor",
    "repairer",
}


def _clear_model_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in OPENROUTER_ENV:
        monkeypatch.delenv(name, raising=False)


def _isolated_project(tmp_path: Path) -> Path:
    project = tmp_path / "project"
    shutil.copytree(PROJECT_ROOT / "configs", project / "configs")
    return project


def _all_roles(*, reasoning: str = "high") -> dict[str, dict[str, str]]:
    return {role: {"model": "deepseek/deepseek-v4-flash", "reasoning": reasoning} for role in ROLES}


def test_role_and_profile_configuration_forbid_unknown_fields() -> None:
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        RoleModelConfig.model_validate(
            {"model": "deepseek/deepseek-v4-flash", "reasoning": "high", "unknown": True}
        )

    payload = {"description": "profile", "roles": _all_roles(), "unknown": True}
    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        ProfileConfig.model_validate(payload)


def test_profile_requires_exactly_every_supported_role() -> None:
    roles = _all_roles()
    roles.pop("repairer")
    with pytest.raises(ValidationError, match="profile roles must be exactly"):
        ProfileConfig(description="incomplete", roles=roles)

    roles = _all_roles()
    roles["invented"] = roles.pop("repairer")
    with pytest.raises(ValidationError):
        ProfileConfig.model_validate({"description": "wrong role", "roles": roles})


@pytest.mark.parametrize("reasoning", ["low", "medium", "none", "HIGH"])
def test_role_reasoning_is_limited_to_supported_deepseek_levels(reasoning: str) -> None:
    with pytest.raises(ValidationError):
        RoleModelConfig(model="deepseek/deepseek-v4-flash", reasoning=reasoning)


def test_structured_output_contract_allows_at_most_one_repair() -> None:
    assert StructuredOutputConfig().format_repair_attempts == 1
    assert StructuredOutputConfig(format_repair_attempts=0).format_repair_attempts == 0

    with pytest.raises(ValidationError):
        StructuredOutputConfig(format_repair_attempts=2)
    with pytest.raises(ValidationError):
        StructuredOutputConfig(preferred="json_mode")
    with pytest.raises(ValidationError):
        StructuredOutputConfig(fallback="free_text")


def test_balanced_provider_defaults_are_privacy_preserving() -> None:
    provider = ProviderConfig()

    assert provider.mode == "balanced"
    assert provider.require_parameters is True
    assert provider.data_collection == "deny"
    assert provider.zdr is False
    assert provider.allow_fallbacks is True
    assert provider.only == []


@pytest.mark.parametrize(
    ("only", "allow_fallbacks", "message"),
    [
        ([], False, "exactly one discovered provider"),
        (["first", "second"], False, "exactly one discovered provider"),
        (["one"], True, "must disable provider fallback"),
    ],
)
def test_benchmark_provider_requires_one_route_without_fallback(
    only: list[str], allow_fallbacks: bool, message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        ProviderConfig(mode="benchmark", only=only, allow_fallbacks=allow_fallbacks)

    provider = ProviderConfig(mode="benchmark", only=["verified/provider"], allow_fallbacks=False)
    assert provider.only == ["verified/provider"]


def test_limits_reject_non_positive_resource_budgets() -> None:
    valid = {
        "max_repair_rounds": 0,
        "max_command_output_bytes": 1,
        "max_source_read_bytes": 1,
        "max_search_results": 1,
        "max_files_per_patch": 1,
        "max_patch_bytes": 1,
        "command_timeout_seconds": 1,
        "cypress_timeout_seconds": 1,
        "llm_timeout_seconds": 1,
        "max_llm_calls": 1,
        "max_total_tokens": None,
        "max_cost_usd": None,
    }
    limits = LimitsConfig.model_validate(valid)
    assert limits.max_repair_rounds == 0
    assert limits.max_model_calls_per_shard == 2

    for field in (
        "max_command_output_bytes",
        "max_source_read_bytes",
        "max_search_results",
        "max_files_per_patch",
        "max_patch_bytes",
        "command_timeout_seconds",
        "cypress_timeout_seconds",
        "llm_timeout_seconds",
        "max_llm_calls",
    ):
        with pytest.raises(ValidationError):
            LimitsConfig.model_validate({**valid, field: 0})


def test_openrouter_settings_parse_provider_list_and_keep_secrets_masked(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _clear_model_environment(monkeypatch)
    monkeypatch.setenv("OPENROUTER_API_KEY", "super-secret")
    monkeypatch.setenv("OPENROUTER_PROVIDER_ONLY", "alpha/fp8, beta/fp4, ,")

    settings = OpenRouterSettings(_env_file=None)

    assert settings.provider_only == ["alpha/fp8", "beta/fp4"]
    assert settings.api_key is not None
    assert settings.api_key.get_secret_value() == "super-secret"
    assert "super-secret" not in repr(settings)


def test_yaml_profiles_encode_the_expected_c2_c3_reasoning_distinction(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _clear_model_environment(monkeypatch)
    project = _isolated_project(tmp_path)

    c2 = AppConfig.load("C2", project_root=project)
    c3 = AppConfig.load("C3", project_root=project)

    assert set(c2.profile.roles) == ROLES
    assert {role.reasoning for role in c2.profile.roles.values()} == {"xhigh"}
    assert {role for role, config in c3.profile.roles.items() if config.reasoning == "xhigh"} == {
        "discovery",
        "planner",
        "auditor",
    }
    assert {role for role, config in c3.profile.roles.items() if config.reasoning == "high"} == {
        "builder",
        "execution_analyst",
        "repairer",
    }
    assert {config.model for config in c2.profile.roles.values()} == {"deepseek/deepseek-v4-flash"}
    assert {config.model for config in c3.profile.roles.values()} == {"deepseek/deepseek-v4-flash"}


def test_app_config_applies_environment_and_benchmark_overrides(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _clear_model_environment(monkeypatch)
    project = _isolated_project(tmp_path)
    monkeypatch.setenv("OPENROUTER_MODEL", "deepseek/deepseek-v4-flash-20260423")
    monkeypatch.setenv("OPENROUTER_PROVIDER_ONLY", "verified/fp8")
    monkeypatch.setenv("OPENROUTER_PROVIDER_SORT", "throughput")
    monkeypatch.setenv("OPENROUTER_ZDR", "true")

    config = AppConfig.load("C3", project_root=project, provider_mode="benchmark")

    assert config.project_root == project.resolve()
    assert config.models.default_model == "deepseek/deepseek-v4-flash-20260423"
    assert {role.model for role in config.profile.roles.values()} == {"deepseek/deepseek-v4-flash-20260423"}
    assert config.models.provider.mode == "benchmark"
    assert config.models.provider.only == ["verified/fp8"]
    assert config.models.provider.sort == "throughput"
    assert config.models.provider.zdr is True
    assert config.models.provider.allow_fallbacks is False


def test_profile_role_models_are_preserved_without_an_environment_override(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _clear_model_environment(monkeypatch)
    project = _isolated_project(tmp_path)
    profiles_path = project / "configs" / "profiles.yaml"
    profiles = profiles_path.read_text(encoding="utf-8")
    profiles = profiles.replace(
        "builder: { model: deepseek/deepseek-v4-flash, reasoning: high }",
        "builder: { model: economical/future-model, reasoning: high }",
        1,
    )
    profiles_path.write_text(profiles, encoding="utf-8")

    config = AppConfig.load("C3", project_root=project, load_dotenv=False)

    assert config.profile.roles["builder"].model == "economical/future-model"
    assert config.profile.roles["planner"].model == "deepseek/deepseek-v4-flash"


def test_app_config_normalizes_invalid_benchmark_configuration(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _clear_model_environment(monkeypatch)
    project = _isolated_project(tmp_path)

    with pytest.raises(ConfigurationError, match="Invalid QA Agents configuration"):
        AppConfig.load("C2", project_root=project, provider_mode="benchmark")


def test_app_config_wraps_invalid_yaml_as_configuration_error(tmp_path: Path) -> None:
    project = tmp_path / "bad-project"
    config_dir = project / "configs"
    config_dir.mkdir(parents=True)
    (config_dir / "models.yaml").write_text("- not\n- a\n- mapping\n", encoding="utf-8")

    with pytest.raises(ConfigurationError, match="Expected a YAML mapping"):
        AppConfig.load(project_root=project)


@pytest.mark.parametrize(
    ("left", "right", "expected"),
    [
        (None, None, []),
        (None, [{"id": "right"}], [{"id": "right"}]),
        ([{"id": "left"}], None, [{"id": "left"}]),
        (
            [{"id": "left"}],
            [{"id": "right"}],
            [{"id": "left"}, {"id": "right"}],
        ),
    ],
)
def test_append_items_handles_absent_branches(
    left: list[dict[str, str]] | None,
    right: list[dict[str, str]] | None,
    expected: list[dict[str, str]],
) -> None:
    assert append_items(left, right) == expected


def test_append_items_does_not_mutate_checkpoint_values() -> None:
    left = [{"id": "left"}]
    right = [{"id": "right"}]

    result = append_items(left, right)
    result.append({"id": "new"})

    assert left == [{"id": "left"}]
    assert right == [{"id": "right"}]


def test_merge_usage_recursively_sums_only_present_numbers() -> None:
    left = {
        "input_tokens": 10,
        "cost_usd": 0.2,
        "input_token_details": {"cache_read": 3},
        "provider": "first",
    }
    right = {
        "output_tokens": 4,
        "cost_usd": 0.1,
        "input_token_details": {"cache_read": 2, "cache_creation": 1},
        "provider": "second",
    }

    assert merge_usage(left, right) == {
        "input_tokens": 10,
        "output_tokens": 4,
        "cost_usd": pytest.approx(0.3),
        "input_token_details": {"cache_read": 5, "cache_creation": 1},
        "provider": "second",
    }
    assert left["cost_usd"] == 0.2
    assert left["input_token_details"] == {"cache_read": 3}


def test_merge_usage_preserves_absence_instead_of_inventing_zeroes() -> None:
    assert merge_usage(None, None) == {}
    assert merge_usage(None, {"output_tokens": 7}) == {"output_tokens": 7}
    assert merge_usage({"input_tokens": 5}, None) == {"input_tokens": 5}
    assert merge_usage({"input_tokens": 5}, {"cost_usd": None}) == {"input_tokens": 5}


def test_langgraph_state_fields_keep_the_expected_reducers() -> None:
    hints = get_type_hints(QaRunState, include_extras=True)

    for field in ("builder_results", "blockers", "events", "plan_change_requests"):
        assert get_args(hints[field])[-1] is append_items
    assert get_args(hints["implemented_plan_change_target_ids"])[-1] is append_strings
    assert get_args(hints["usage"])[-1] is merge_usage


def test_resource_branch_state_requires_only_branch_local_inputs() -> None:
    assert ResourceBranchState.__required_keys__ == {
        "run_id",
        "profile",
        "workspace_path",
        "backend_path",
        "cypress_path",
        "skill_snapshot_path",
        "skill_hash",
        "run_dir",
        "backend_hash",
        "work_unit",
        "coverage_plan_ref",
        "manifest_baseline",
        "owned_paths",
        "task_path",
        "offline",
        "provider_mode",
        "approved_plan_change_requests",
    }
    assert QaRunState.__required_keys__ == frozenset()
