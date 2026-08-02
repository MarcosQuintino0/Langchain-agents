from __future__ import annotations

import shutil
from pathlib import Path

import pytest

from qa_agents.config import AppConfig
from tests.scenario_helpers import LabWorkspace

PROJECT_ROOT = Path(__file__).resolve().parents[1]
LAB_FIXTURE = Path(__file__).resolve().parent / "fixtures" / "lab-workspace"
MODEL_ENVIRONMENT = (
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
    "LANGSMITH_PROJECT",
    "LANGSMITH_ENDPOINT",
    "CYPRESS_BASE_URL",
)


@pytest.fixture
def app_config(monkeypatch: pytest.MonkeyPatch) -> AppConfig:
    for name in MODEL_ENVIRONMENT:
        monkeypatch.delenv(name, raising=False)
    return AppConfig.load("C2", project_root=PROJECT_ROOT, load_dotenv=False)


@pytest.fixture
def lab_workspace(tmp_path: Path) -> LabWorkspace:
    destination = tmp_path / "lab-workspace"
    shutil.copytree(LAB_FIXTURE, destination)
    return LabWorkspace(
        root=destination,
        backend=destination / "backend",
        cypress=destination / "cypress",
        skills=destination / ".agents" / "skills",
    )
