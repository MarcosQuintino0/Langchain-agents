from __future__ import annotations

import shutil
import tomllib
from pathlib import Path

import pytest

import qa_agents.resources as packaged_resources
from qa_agents.exceptions import ConfigurationError

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _copy_resource_tree(destination: Path) -> Path:
    root = destination / "resources"
    shutil.copytree(PROJECT_ROOT / "configs", root / "configs")
    shutil.copytree(PROJECT_ROOT / "prompts", root / "prompts")
    return root


def test_explicit_resource_override_supports_reading_and_materialization() -> None:
    root = packaged_resources.resource_root(override=PROJECT_ROOT)

    assert root == PROJECT_ROOT.resolve()
    assert "default_model" in packaged_resources.read_resource_text(
        "configs/models.yaml", override=PROJECT_ROOT
    )
    assert packaged_resources.resource("prompts/common.md", override=PROJECT_ROOT).is_file()
    with packaged_resources.materialized_resource_path(
        "prompts/common.md", override=PROJECT_ROOT
    ) as prompt_path:
        assert prompt_path.is_file()
        assert prompt_path.read_text(encoding="utf-8")


def test_environment_override_is_used_without_cwd_dependency(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(packaged_resources.RESOURCE_ROOT_ENV, str(PROJECT_ROOT.resolve()))

    assert packaged_resources.resource_root() == PROJECT_ROOT.resolve()


def test_package_resources_are_resolved_with_importlib_traversable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    package = tmp_path / "installed-package"
    expected = _copy_resource_tree(package)
    monkeypatch.delenv(packaged_resources.RESOURCE_ROOT_ENV, raising=False)
    monkeypatch.setattr(packaged_resources, "files", lambda package_name: package)

    root = packaged_resources.resource_root()

    assert root == expected
    assert packaged_resources.read_resource_text("prompts/planner.md")
    with packaged_resources.materialized_resource_path("configs") as config_path:
        assert (config_path / "policies.yaml").is_file()


@pytest.mark.parametrize("value", ["relative/resources", "bad\npath"])
def test_resource_override_rejects_non_absolute_or_malformed_values(
    value: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(packaged_resources.RESOURCE_ROOT_ENV, value)

    with pytest.raises(ConfigurationError):
        packaged_resources.resource_root()


def test_resource_root_rejects_incomplete_overrides(tmp_path: Path) -> None:
    with pytest.raises(ConfigurationError, match="incomplete"):
        packaged_resources.resource_root(override=tmp_path)


@pytest.mark.parametrize(
    "relative_path",
    ["../pyproject.toml", "configs/../pyproject.toml", "/configs/models.yaml", "other/file.txt"],
)
def test_resource_lookup_rejects_escape_and_unknown_directories(relative_path: str) -> None:
    with pytest.raises(ConfigurationError):
        packaged_resources.resource(relative_path, override=PROJECT_ROOT)


def test_wheel_configuration_force_includes_only_public_runtime_resources() -> None:
    project = tomllib.loads((PROJECT_ROOT / "pyproject.toml").read_text(encoding="utf-8"))
    wheel = project["tool"]["hatch"]["build"]["targets"]["wheel"]

    assert wheel["force-include"] == {
        "configs": "qa_agents/resources/configs",
        "prompts": "qa_agents/resources/prompts",
    }
    exclusions = set(wheel["exclude"])
    assert {
        "**/.env",
        "**/.agents/state/**",
        "**/.qa-agents/**",
        "**/.mypy_cache/**",
        "**/.pytest_cache/**",
        "**/.ruff_cache/**",
        "**/__pycache__/**",
        "**/tests/**",
    }.issubset(exclusions)
