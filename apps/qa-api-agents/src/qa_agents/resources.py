"""Safe access to immutable configuration and prompt package resources."""

from __future__ import annotations

import os
from collections.abc import Iterator
from contextlib import contextmanager
from importlib.resources import as_file, files
from importlib.resources.abc import Traversable
from pathlib import Path, PurePosixPath

from qa_agents.exceptions import ConfigurationError
from qa_agents.path_safety import reject_sensitive_path

RESOURCE_ROOT_ENV = "QA_AGENTS_RESOURCE_ROOT"

_RESOURCE_DIRECTORIES = frozenset({"configs", "prompts"})
_REQUIRED_RESOURCES = (
    "configs/limits.yaml",
    "configs/models.yaml",
    "configs/policies.yaml",
    "configs/profiles.yaml",
    "prompts/auditor.md",
    "prompts/builder.md",
    "prompts/common.md",
    "prompts/discovery.md",
    "prompts/execution_analyst.md",
    "prompts/planner.md",
    "prompts/repairer.md",
)


def resource_root(*, override: Path | str | None = None) -> Traversable:
    """Return the validated immutable resource root.

    Installed applications use package resources. Development callers may explicitly
    override that root with an absolute directory containing ``configs`` and
    ``prompts``. The environment override is intentionally absolute so behavior never
    depends on the process working directory.
    """

    selected = override
    if selected is None:
        environment_value = os.getenv(RESOURCE_ROOT_ENV)
        selected = environment_value.strip() if environment_value else None

    root = files("qa_agents").joinpath("resources") if selected is None else _validated_override(selected)

    _validate_root(root)
    return root


def resource(relative_path: str | PurePosixPath, *, override: Path | str | None = None) -> Traversable:
    """Resolve a bounded config or prompt resource without materializing it."""

    parts = _resource_parts(relative_path)
    candidate = resource_root(override=override).joinpath(*parts)
    if not candidate.is_file() and not candidate.is_dir():
        raise ConfigurationError("Requested QA Agents resource is missing")
    return candidate


def read_resource_text(
    relative_path: str | PurePosixPath,
    *,
    override: Path | str | None = None,
    encoding: str = "utf-8",
) -> str:
    """Read one packaged or explicitly overridden text resource."""

    candidate = resource(relative_path, override=override)
    if not candidate.is_file():
        raise ConfigurationError("Requested QA Agents text resource is not a file")
    try:
        return candidate.read_text(encoding=encoding)
    except OSError as error:
        raise ConfigurationError("Could not read a QA Agents resource") from error


@contextmanager
def materialized_resource_path(
    relative_path: str | PurePosixPath | None = None,
    *,
    override: Path | str | None = None,
) -> Iterator[Path]:
    """Yield a real path for APIs that cannot consume a ``Traversable``.

    The yielded path is valid only inside the context manager. Normal text consumers
    should prefer :func:`read_resource_text` or :func:`resource`.
    """

    target = (
        resource_root(override=override)
        if relative_path is None
        else resource(relative_path, override=override)
    )
    with as_file(target) as materialized:
        yield materialized


def _validated_override(value: Path | str) -> Path:
    raw = str(value)
    if not raw or any(character in raw for character in "\x00\r\n"):
        raise ConfigurationError(f"{RESOURCE_ROOT_ENV} must be a non-empty absolute directory")
    candidate = Path(raw)
    if not candidate.is_absolute():
        raise ConfigurationError(f"{RESOURCE_ROOT_ENV} must be an absolute directory")
    reject_sensitive_path(candidate)
    try:
        resolved = candidate.resolve(strict=True)
    except OSError as error:
        raise ConfigurationError(f"{RESOURCE_ROOT_ENV} does not identify an existing directory") from error
    reject_sensitive_path(resolved)
    if not resolved.is_dir():
        raise ConfigurationError(f"{RESOURCE_ROOT_ENV} must identify a directory")
    return resolved


def _validate_root(root: Traversable) -> None:
    if not root.is_dir():
        raise ConfigurationError("Packaged QA Agents resource root is missing")
    missing = [relative for relative in _REQUIRED_RESOURCES if not root.joinpath(relative).is_file()]
    if missing:
        raise ConfigurationError("QA Agents resource root is incomplete; missing required configs or prompts")


def _resource_parts(relative_path: str | PurePosixPath) -> tuple[str, ...]:
    raw = str(relative_path).replace("\\", "/")
    if not raw or any(character in raw for character in "\x00\r\n"):
        raise ConfigurationError("Resource path must be a non-empty relative path")
    path = PurePosixPath(raw)
    parts = path.parts
    if path.is_absolute() or not parts or parts[0] not in _RESOURCE_DIRECTORIES:
        raise ConfigurationError("Resource path must be relative to configs or prompts")
    if any(part in {"", ".", ".."} for part in raw.split("/")):
        raise ConfigurationError("Resource path traversal is forbidden")
    return parts


__all__ = [
    "RESOURCE_ROOT_ENV",
    "materialized_resource_path",
    "read_resource_text",
    "resource",
    "resource_root",
]
