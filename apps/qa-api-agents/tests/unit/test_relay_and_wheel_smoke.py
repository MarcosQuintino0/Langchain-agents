from __future__ import annotations

import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest
from pydantic import SecretStr, ValidationError

from qa_agents import doctor as doctor_module
from qa_agents.config import OpenRouterSettings
from qa_agents.models.openrouter import (
    OpenRouterConfig,
    OpenRouterMode,
    ProviderDataCollection,
    ReasoningEffort,
    build_openrouter_model,
)

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_API_BASE = "https://openrouter.ai/api/v1"
_OPENROUTER_ENVIRONMENT = (
    "OPENROUTER_API_BASE",
    "OPENROUTER_API_KEY",
    "OPENROUTER_RELAY_TOKEN",
    "OPENROUTER_MODEL",
    "OPENROUTER_MODE",
    "OPENROUTER_REASONING_EFFORT",
    "OPENROUTER_REASONING_SUMMARY",
    "OPENROUTER_APP_TITLE",
    "OPENROUTER_APP_URL",
    "OPENROUTER_PROVIDER_ONLY",
    "OPENROUTER_PROVIDER_SORT",
    "OPENROUTER_REQUIRE_PARAMETERS",
    "OPENROUTER_DATA_COLLECTION",
    "OPENROUTER_ZDR",
    "OPENROUTER_ROUTER_METADATA",
)


@pytest.fixture(autouse=True)
def clean_openrouter_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in _OPENROUTER_ENVIRONMENT:
        monkeypatch.delenv(name, raising=False)


def test_openrouter_api_base_defaults_to_the_public_endpoint() -> None:
    settings = OpenRouterSettings(_env_file=None)
    model_config = OpenRouterConfig.from_environment()

    assert settings.api_base == DEFAULT_API_BASE
    assert model_config.base_url == DEFAULT_API_BASE


def test_openrouter_api_base_accepts_and_normalizes_an_internal_relay(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("OPENROUTER_API_BASE", "HTTP://Relay.Internal:8080/openrouter/v1/")

    settings = OpenRouterSettings(_env_file=None)
    model_config = OpenRouterConfig.from_environment()

    assert settings.api_base == "http://relay.internal:8080/openrouter/v1"
    assert model_config.base_url == settings.api_base


@pytest.mark.parametrize(
    "unsafe_url",
    [
        "https://user:DO_NOT_LEAK@relay.internal/v1",
        "https://relay.internal/v1?token=DO_NOT_LEAK",
        "https://relay.internal/v1#DO_NOT_LEAK",
        "ftp://DO_NOT_LEAK.internal/v1",
        "https://relay.internal/DO_NOT_LEAK\\v1",
        "https://relay.internal/v1\nDO_NOT_LEAK",
        "https://relay.internal:DO_NOT_LEAK/v1",
    ],
)
def test_openrouter_api_base_rejections_do_not_echo_the_rejected_url(
    unsafe_url: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("OPENROUTER_API_BASE", unsafe_url)

    with pytest.raises(ValidationError) as captured:
        OpenRouterSettings(_env_file=None)

    message = str(captured.value)
    assert "DO_NOT_LEAK" not in message
    assert unsafe_url not in message


def test_ephemeral_relay_token_precedes_the_router_key(monkeypatch: pytest.MonkeyPatch) -> None:
    router_key = "persistent-router-key-value"
    relay_token = "ephemeral-relay-token-value"
    monkeypatch.setenv("OPENROUTER_API_KEY", router_key)
    monkeypatch.setenv("OPENROUTER_RELAY_TOKEN", relay_token)

    settings = OpenRouterSettings(_env_file=None)
    model_config = OpenRouterConfig.from_environment()

    assert settings.credential is not None
    assert settings.credential.get_secret_value() == relay_token
    assert model_config.api_key is not None
    assert model_config.api_key.get_secret_value() == relay_token
    assert router_key not in repr(settings)
    assert relay_token not in repr(settings)
    assert router_key not in repr(model_config)
    assert relay_token not in repr(model_config)


def test_openrouter_model_receives_relay_base_and_preserves_routing_policies() -> None:
    config = OpenRouterConfig(
        api_key=SecretStr("ephemeral-test-token"),
        base_url="http://relay.internal:8080/openrouter/v1",
        mode=OpenRouterMode.BENCHMARK,
        provider_only=("verified/provider",),
        provider_sort="throughput",
        require_parameters=True,
        data_collection=ProviderDataCollection.DENY,
        zdr=True,
        reasoning_effort=ReasoningEffort.XHIGH,
    )

    model = build_openrouter_model(config)

    assert model.openrouter_api_base == config.base_url
    assert model.openrouter_api_key is not None
    assert model.openrouter_api_key.get_secret_value() == "ephemeral-test-token"
    assert model.openrouter_provider == {
        "allow_fallbacks": False,
        "require_parameters": True,
        "data_collection": "deny",
        "zdr": True,
        "only": ["verified/provider"],
        "sort": "throughput",
    }
    assert model.reasoning == {"effort": "xhigh", "summary": "auto"}
    assert model.default_headers == {"X-OpenRouter-Metadata": "enabled"}


def test_built_wheel_runs_help_and_offline_doctor_outside_the_checkout(tmp_path: Path) -> None:
    uv = shutil.which("uv")
    assert uv is not None, "uv is required for the mandatory wheel smoke"
    wheel_dir = tmp_path / "wheel"
    build = subprocess.run(
        [uv, "build", "--wheel", "--out-dir", str(wheel_dir)],
        cwd=PROJECT_ROOT,
        capture_output=True,
        text=True,
        check=False,
        shell=False,
    )
    assert build.returncode == 0, f"uv build failed:\n{build.stdout[-2000:]}\n{build.stderr[-2000:]}"
    wheels = list(wheel_dir.glob("*.whl"))
    assert len(wheels) == 1

    extracted = tmp_path / "installed-wheel"
    extracted.mkdir()
    with zipfile.ZipFile(wheels[0]) as archive:
        names = set(archive.namelist())
        assert all(".." not in Path(name).parts and not Path(name).is_absolute() for name in names)
        archive.extractall(extracted)

    required = {
        "qa_agents/resources/configs/limits.yaml",
        "qa_agents/resources/configs/models.yaml",
        "qa_agents/resources/configs/policies.yaml",
        "qa_agents/resources/configs/profiles.yaml",
        "qa_agents/resources/prompts/common.md",
        "qa_agents/resources/prompts/discovery.md",
        "qa_agents/resources/prompts/planner.md",
    }
    assert required.issubset(names)
    forbidden_parts = {
        ".env",
        ".agents",
        ".qa-agents",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        "__pycache__",
        "tests",
    }
    assert not [name for name in names if forbidden_parts.intersection(name.lower().split("/"))]

    foreign_cwd = tmp_path / "unrelated-working-directory"
    foreign_cwd.mkdir()
    environment = os.environ.copy()
    for name in (*_OPENROUTER_ENVIRONMENT, "QA_AGENTS_RESOURCE_ROOT", "PYTHONPATH"):
        environment.pop(name, None)
    environment["PYTHONPATH"] = str(extracted)
    environment["QA_AGENTS_HOME"] = str(tmp_path / "runtime-state")

    origin = _run_isolated(
        [
            sys.executable,
            "-c",
            "from pathlib import Path; import qa_agents; print(Path(qa_agents.__file__).resolve())",
        ],
        cwd=foreign_cwd,
        environment=environment,
    )
    assert Path(origin.stdout.strip()).is_relative_to(extracted)

    help_result = _run_isolated(
        [sys.executable, "-m", "qa_agents.cli", "--help"],
        cwd=foreign_cwd,
        environment=environment,
    )
    assert "doctor" in help_result.stdout

    doctor = _run_isolated(
        [sys.executable, "-m", "qa_agents.cli", "doctor"],
        cwd=foreign_cwd,
        environment=environment,
    )
    assert "QA API Agents doctor" in doctor.stdout


def test_doctor_prefers_console_script_from_the_active_environment(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    scripts = tmp_path / ("Scripts" if os.name == "nt" else "bin")
    scripts.mkdir()
    python = scripts / ("python.exe" if os.name == "nt" else "python")
    graphify = scripts / ("graphify.exe" if os.name == "nt" else "graphify")
    python.touch()
    graphify.touch()
    graphify.chmod(0o755)
    monkeypatch.setattr(doctor_module.sys, "executable", str(python))
    monkeypatch.setattr(
        doctor_module.subprocess,
        "run",
        lambda *args, **kwargs: subprocess.CompletedProcess(
            args=args[0], returncode=0, stdout="graphify 0.9.26\n", stderr=""
        ),
    )

    result = doctor_module._version_check(
        "graphify",
        ["graphify", "--version"],
        exact="0.9.26",
    )

    assert result["status"] == "pass"
    assert Path(result["details"]["executable"]).resolve() == graphify.resolve()


def _run_isolated(
    argv: list[str],
    *,
    cwd: Path,
    environment: dict[str, str],
) -> subprocess.CompletedProcess[str]:
    completed = subprocess.run(
        argv,
        cwd=cwd,
        env=environment,
        capture_output=True,
        text=True,
        check=False,
        shell=False,
    )
    assert completed.returncode == 0, (
        f"isolated command failed ({completed.returncode}): {argv!r}\n"
        f"stdout:\n{completed.stdout[-2000:]}\nstderr:\n{completed.stderr[-2000:]}"
    )
    return completed
