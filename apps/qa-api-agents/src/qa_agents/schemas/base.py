"""Shared strict schema primitives."""

from __future__ import annotations

import re
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import PurePosixPath, PureWindowsPath
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, field_validator

_WINDOWS_RESERVED_NAMES = re.compile(r"(?i)^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$")
_WILDCARD_CHARACTERS = frozenset("*?[]{}")
_PRIVATE_PATH_PARTS = frozenset({"gold", "golds", "mutant", "mutants", "mutante", "mutantes"})


def normalize_public_relative_path(value: str) -> str:
    """Normalize an artifact path before it can become model-authored authority."""

    raw = str(value).strip().replace("\\", "/")
    candidate = PurePosixPath(raw)
    folded_parts = [part.casefold() for part in candidate.parts]
    if (
        not raw
        or raw.startswith(("/", "//"))
        or candidate.is_absolute()
        or PureWindowsPath(value).is_absolute()
        or ".." in candidate.parts
        or any(":" in part for part in candidate.parts)
        or any(any(character in part for character in _WILDCARD_CHARACTERS) for part in candidate.parts)
        or any(part.endswith((" ", ".")) for part in candidate.parts)
        or any(_WINDOWS_RESERVED_NAMES.fullmatch(part) for part in candidate.parts)
        or any(part == ".env" or part.startswith(".env.") for part in folded_parts)
        or any("vault" in part or part in _PRIVATE_PATH_PARTS for part in folded_parts)
    ):
        raise ValueError("path must be a safe relative path in the public workspace")
    normalized = candidate.as_posix().strip("/")
    if normalized in {"", ".", ".."}:
        raise ValueError("path must identify a public file or directory")
    return normalized


class StrictModel(BaseModel):
    """Base for every LLM and artifact contract."""

    model_config = ConfigDict(extra="forbid", validate_assignment=True, str_strip_whitespace=True)


class SourceRef(StrictModel):
    """Traceable source evidence without embedding the source itself."""

    path: str = Field(min_length=1)
    line: int | None = Field(default=None, ge=1)
    symbol: str | None = None
    sha256: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @field_validator("path")
    @classmethod
    def relative_safe_path(cls, value: str) -> str:
        normalized = value.replace("\\", "/")
        path = PurePosixPath(normalized)
        if (
            path.is_absolute()
            or PureWindowsPath(value).is_absolute()
            or ".." in path.parts
            or normalized.startswith("//")
        ):
            raise ValueError("source path must be relative and cannot traverse")
        return normalized


class ArtifactRef(StrictModel):
    """Small state pointer to a filesystem artifact."""

    path: str
    sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    version: int = Field(default=1, ge=1)
    creator: str
    created_at: datetime = Field(default_factory=lambda: datetime.now(UTC))
    status: str = "valid"


class FindingSeverity(StrEnum):
    CRITICAL = "critical"
    HIGH = "high"
    MEDIUM = "medium"
    LOW = "low"
    INFO = "info"


NonEmptyText = Annotated[str, Field(min_length=1)]
