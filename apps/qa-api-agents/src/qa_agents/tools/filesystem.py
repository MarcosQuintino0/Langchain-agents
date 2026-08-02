"""Realpath-aware filesystem boundaries for tool implementations."""

from __future__ import annotations

import os
import re
from collections.abc import Iterable, Mapping, Sequence
from pathlib import Path, PurePosixPath

from qa_agents.artifacts import sha256_file
from qa_agents.exceptions import SecurityViolation
from qa_agents.tools.security import reject_sensitive_path

_WINDOWS_RESERVED_NAMES = re.compile(r"(?i)^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$")
_WILDCARD_CHARACTERS = frozenset("*?[]{}")


def _is_link_like(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


def normalize_relative_path(value: str) -> str:
    """Normalize a user/model supplied path and reject traversal or drive syntax."""

    raw = str(value).strip().replace("\\", "/")
    candidate = PurePosixPath(raw)
    if (
        not raw
        or raw.startswith("/")
        or raw.startswith("//")
        or candidate.is_absolute()
        or ".." in candidate.parts
        or any(":" in part for part in candidate.parts)
        or any(any(character in part for character in _WILDCARD_CHARACTERS) for part in candidate.parts)
        or any(part.endswith((" ", ".")) for part in candidate.parts)
        or any(_WINDOWS_RESERVED_NAMES.fullmatch(part) for part in candidate.parts)
    ):
        raise SecurityViolation("Path must be a safe relative path")
    normalized = candidate.as_posix().strip("/")
    if not normalized or normalized in {".", ".."}:
        raise SecurityViolation("Path must identify a file or directory below the allowed root")
    reject_sensitive_path(normalized)
    return normalized


def is_within(root: Path, target: Path, *, strict_child: bool = False) -> bool:
    root_resolved = root.resolve(strict=True)
    target_resolved = target.resolve(strict=False)
    try:
        relative = target_resolved.relative_to(root_resolved)
    except ValueError:
        return False
    return not (strict_child and not relative.parts)


def paths_overlap(left: Path, right: Path) -> bool:
    left_resolved = left.resolve(strict=True)
    right_resolved = right.resolve(strict=True)
    return is_within(left_resolved, right_resolved) or is_within(right_resolved, left_resolved)


def path_is_owned(relative: str, owned_paths: Iterable[str]) -> bool:
    normalized = normalize_relative_path(relative).casefold()
    for owned in owned_paths:
        prefix = normalize_relative_path(owned).casefold()
        if normalized == prefix or normalized.startswith(f"{prefix}/"):
            return True
    return False


def validate_ownership_map(ownership: Mapping[str, Sequence[str]]) -> None:
    """Reject exact and parent/child ownership collisions between distinct writers."""

    entries: list[tuple[str, str]] = []
    for owner, values in ownership.items():
        for value in values:
            entries.append((owner, normalize_relative_path(value).casefold()))
    for index, (left_owner, left_path) in enumerate(entries):
        for right_owner, right_path in entries[index + 1 :]:
            if left_owner == right_owner:
                continue
            if (
                left_path == right_path
                or left_path.startswith(f"{right_path}/")
                or right_path.startswith(f"{left_path}/")
            ):
                raise SecurityViolation(
                    f"Writer path collision: {left_owner}:{left_path} <-> {right_owner}:{right_path}"
                )


class PathBoundary:
    """Resolve paths under one canonical root while detecting symlink/junction escapes."""

    def __init__(self, root: Path) -> None:
        self.root = root.resolve(strict=True)
        reject_sensitive_path(self.root)
        if not self.root.is_dir():
            raise SecurityViolation("Allowed root must be a directory")

    def existing(
        self,
        relative: str,
        *,
        files_only: bool = True,
        owned_paths: Iterable[str] | None = None,
    ) -> Path:
        normalized = normalize_relative_path(relative)
        lexical = self.root.joinpath(*PurePosixPath(normalized).parts)
        try:
            resolved = lexical.resolve(strict=True)
        except OSError as error:
            raise SecurityViolation(f"Allowed path does not exist: {normalized}") from error
        self._assert_inside(resolved)
        reject_sensitive_path(resolved.relative_to(self.root))
        if files_only and not resolved.is_file():
            raise SecurityViolation(f"Allowed path is not a file: {normalized}")
        if owned_paths is not None:
            self._assert_owned(normalized, resolved, owned_paths)
        return resolved

    def writable(self, relative: str, *, owned_paths: Iterable[str]) -> Path:
        normalized = normalize_relative_path(relative)
        lexical = self.root.joinpath(*PurePosixPath(normalized).parts)
        self._assert_lexical_inside(lexical)
        current = self.root
        for part in PurePosixPath(normalized).parts:
            current /= part
            if _is_link_like(current):
                raise SecurityViolation("Writing through a symbolic link or junction is forbidden")
        existing = lexical
        while not existing.exists():
            parent = existing.parent
            if parent == existing:
                raise SecurityViolation("No existing ancestor for write target")
            existing = parent
        real_existing = existing.resolve(strict=True)
        self._assert_inside(real_existing)
        projected = real_existing.joinpath(*lexical.relative_to(existing).parts).resolve(strict=False)
        self._assert_inside(projected)
        reject_sensitive_path(projected.relative_to(self.root))
        self._assert_owned(normalized, projected, owned_paths)
        return projected

    def relative(self, path: Path) -> str:
        resolved = path.resolve(strict=False)
        self._assert_inside(resolved)
        reject_sensitive_path(resolved.relative_to(self.root))
        return resolved.relative_to(self.root).as_posix()

    def _assert_lexical_inside(self, target: Path) -> None:
        try:
            target.relative_to(self.root)
        except ValueError as error:
            raise SecurityViolation("Lexical path escapes the allowed root") from error

    def _assert_inside(self, target: Path) -> None:
        if not is_within(self.root, target):
            raise SecurityViolation("Resolved path escapes the allowed root through a link or traversal")

    def _assert_owned(self, lexical_relative: str, resolved: Path, owned_paths: Iterable[str]) -> None:
        values = tuple(owned_paths)
        if not path_is_owned(lexical_relative, values):
            raise SecurityViolation(f"Path is outside this writer's ownership: {lexical_relative}")
        resolved_relative = resolved.relative_to(self.root).as_posix()
        if not path_is_owned(resolved_relative, values):
            raise SecurityViolation("Resolved write target crosses into another owner's path")


def manifest_hashes(cypress_root: Path) -> dict[str, str]:
    """Capture every canonical coverage manifest without following directory links."""

    boundary = PathBoundary(cypress_root)
    hashes: dict[str, str] = {}
    for current, directories, names in os.walk(boundary.root, followlinks=False):
        current_path = Path(current)
        directories[:] = [name for name in directories if not _is_link_like(current_path / name)]
        manifest_names = [name for name in names if name.casefold() == "cobertura.json"]
        if not manifest_names or current_path.name.casefold() != "_support":
            continue
        if len(manifest_names) != 1:
            raise SecurityViolation("Coverage manifest names collide by case")
        lexical_path = current_path / manifest_names[0]
        if _is_link_like(lexical_path):
            raise SecurityViolation("Coverage manifests cannot be symbolic links or junctions")
        path = lexical_path.resolve(strict=True)
        boundary._assert_inside(path)
        relative = path.relative_to(boundary.root).as_posix()
        reject_sensitive_path(relative)
        hashes[relative] = sha256_file(path)
    return dict(sorted(hashes.items()))


def assert_manifest_hashes(cypress_root: Path, expected: Mapping[str, str]) -> None:
    current = manifest_hashes(cypress_root)
    if dict(expected) != current:
        raise SecurityViolation("Coverage manifests changed after planning")
