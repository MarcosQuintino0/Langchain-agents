"""Canonical public run identity validation and propagation checks."""

from __future__ import annotations

import re
from collections.abc import Mapping
from pathlib import Path
from typing import Any

from qa_agents.exceptions import ConfigurationError

RUN_ID_PATTERN = re.compile(r"^[a-z0-9][a-z0-9-]{2,95}$")


def validate_run_id(value: str) -> str:
    """Validate the exact public laboratory run identifier contract."""

    if RUN_ID_PATTERN.fullmatch(value) is None:
        raise ConfigurationError("run_id must match ^[a-z0-9][a-z0-9-]{2,95}$")
    return value


def validate_run_identity(
    run_id: str,
    *,
    run_dir: Path | None = None,
    state: Mapping[str, Any] | None = None,
    metadata: Mapping[str, Any] | None = None,
) -> str:
    """Fail closed when any persisted identity diverges from the requested ID."""

    identifier = validate_run_id(run_id)
    observed: dict[str, object] = {}
    if run_dir is not None:
        observed["run directory"] = run_dir.name
    if state is not None and state.get("run_id") is not None:
        observed["checkpoint"] = state.get("run_id")
    if metadata is not None and metadata.get("run_id") is not None:
        observed["registry"] = metadata.get("run_id")
    divergent = sorted(name for name, value in observed.items() if value != identifier)
    if divergent:
        raise ConfigurationError(f"run identity diverges across persisted state: {', '.join(divergent)}")
    return identifier
