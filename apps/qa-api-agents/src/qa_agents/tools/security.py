"""Security primitives shared by every filesystem and command tool.

The functions in this module intentionally return metadata instead of secret values.  They are
used both at the LLM boundary and by deterministic graph nodes, so a rejected operation cannot
accidentally echo the value that caused the rejection.
"""

from __future__ import annotations

import hashlib
import os
import re
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from qa_agents.exceptions import SecurityViolation
from qa_agents.path_safety import reject_sensitive_path as reject_sensitive_path
from qa_agents.path_safety import sensitive_path_reason

_IGNORED_TREE_PARTS = frozenset(
    {
        ".git",
        ".agents",
        ".mypy_cache",
        ".pytest_cache",
        ".ruff_cache",
        ".venv",
        "__pycache__",
        "coverage",
        "node_modules",
        "reports",
    }
)


def _is_link_like(path: Path) -> bool:
    return path.is_symlink() or path.is_junction()


@dataclass(frozen=True, slots=True)
class SecretFinding:
    """Non-secret description of a possible credential."""

    kind: str
    line: int


_SECRET_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "private_key",
        re.compile(
            r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"
            r"[\s\S]*?-----END (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"
        ),
    ),
    (
        "private_key_header",
        re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----"),
    ),
    ("openrouter_key", re.compile(r"\bsk-or-v1-[A-Za-z0-9_-]{16,}\b")),
    ("secret_key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b")),
    ("github_token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{30,}\b")),
    ("google_api_key", re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b")),
    ("slack_token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{20,}\b")),
    (
        "jwt",
        re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),
    ),
    ("bearer_token", re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]{12,}={0,2}")),
    (
        "assigned_secret",
        re.compile(
            r"(?i)\b(?:password|passwd|pwd|client_secret|access_token|refresh_token|api[_-]?key)"
            r"\s*[:=]\s*[\"']?([^\s\"']{8,})"
        ),
    ),
)
_PLACEHOLDER_VALUES = (
    "${",
    "process.env",
    "cypress.env",
    "redacted",
    "placeholder",
    "example",
)


def scan_text_for_secrets(text: str) -> list[SecretFinding]:
    """Find likely secrets without returning the matched material."""

    findings: list[SecretFinding] = []
    seen: set[tuple[str, int]] = set()
    for kind, pattern in _SECRET_PATTERNS:
        for match in pattern.finditer(text):
            if kind == "assigned_secret":
                candidate = match.group(1).casefold()
                if not candidate or any(marker in candidate for marker in _PLACEHOLDER_VALUES):
                    continue
            line = text.count("\n", 0, match.start()) + 1
            if kind == "private_key_header" and ("private_key", line) in seen:
                continue
            key = (kind, line)
            if key not in seen:
                seen.add(key)
                findings.append(SecretFinding(kind=kind, line=line))
    return findings


def assert_no_secrets(text: str, *, label: str = "content") -> None:
    findings = scan_text_for_secrets(text)
    if findings:
        kinds = ", ".join(sorted({finding.kind for finding in findings}))
        raise SecurityViolation(f"Possible secret rejected in {label}: {kinds}")


def sanitize_text(text: str, *, secret_values: Iterable[str] = ()) -> str:
    """Redact credentials while preserving enough context for diagnosis."""

    sanitized = str(text)
    explicit = sorted({value for value in secret_values if value}, key=len, reverse=True)
    for value in explicit:
        sanitized = sanitized.replace(value, "[REDACTED]")

    replacements = {
        "private_key": "[REDACTED PRIVATE KEY]",
        "private_key_header": "[REDACTED PRIVATE KEY]",
        "openrouter_key": "[REDACTED]",
        "secret_key": "[REDACTED]",
        "aws_access_key": "[REDACTED]",
        "github_token": "[REDACTED]",
        "google_api_key": "[REDACTED]",
        "slack_token": "[REDACTED]",
        "jwt": "[REDACTED]",
        "bearer_token": "Bearer [REDACTED]",
    }
    for kind, pattern in _SECRET_PATTERNS:
        if kind == "assigned_secret":
            sanitized = pattern.sub(
                lambda match: match.group(0).replace(match.group(1), "[REDACTED]"),
                sanitized,
            )
        else:
            sanitized = pattern.sub(replacements[kind], sanitized)
    return sanitized


def sanitize_mapping(value: Mapping[str, object], *, secret_values: Iterable[str] = ()) -> dict[str, object]:
    """Recursively sanitize a mapping intended for logs or tool output."""

    secret_names = {
        "api_key",
        "apikey",
        "authorization",
        "client_secret",
        "cookie",
        "id_token",
        "password",
        "passwd",
        "proxy_authorization",
        "pwd",
        "refresh_token",
        "secret",
        "set_cookie",
        "token",
    }
    result: dict[str, object] = {}
    for key, item in value.items():
        normalized = key.casefold().replace("-", "_")
        if (
            normalized in secret_names
            or normalized.endswith(("_api_key", "_credential", "_credentials", "_password", "_secret"))
            or (normalized.endswith("_token") and not normalized.endswith("_tokens"))
        ):
            result[key] = "[REDACTED]"
        elif isinstance(item, Mapping):
            result[key] = sanitize_mapping(item, secret_values=secret_values)
        elif isinstance(item, list):
            result[key] = [
                sanitize_mapping(entry, secret_values=secret_values)
                if isinstance(entry, Mapping)
                else sanitize_text(str(entry), secret_values=secret_values)
                for entry in item
            ]
        elif isinstance(item, str):
            result[key] = sanitize_text(item, secret_values=secret_values)
        else:
            result[key] = item
    return result


def secure_tree_hash(root: Path) -> str:
    """Hash a public tree deterministically without following links or reading private lab data."""

    resolved = root.resolve(strict=True)
    digest = hashlib.sha256()
    files: list[Path] = []
    private_metadata: list[tuple[str, int, int]] = []
    for current, directories, names in os.walk(resolved, followlinks=False):
        current_path = Path(current)
        safe_directories: list[str] = []
        for directory in directories:
            candidate = current_path / directory
            relative = candidate.relative_to(resolved)
            if directory.casefold() in _IGNORED_TREE_PARTS:
                continue
            if _is_link_like(candidate):
                raise SecurityViolation("Tree hashing refuses symbolic links and junctions")
            if sensitive_path_reason(relative) is not None:
                stat = candidate.stat(follow_symlinks=False)
                private_metadata.append((relative.as_posix(), stat.st_size, stat.st_mtime_ns))
                continue
            safe_directories.append(directory)
        directories[:] = safe_directories
        for name in names:
            candidate = current_path / name
            relative = candidate.relative_to(resolved)
            if name.casefold() in _IGNORED_TREE_PARTS:
                continue
            if _is_link_like(candidate):
                raise SecurityViolation("Tree hashing refuses symbolic links and junctions")
            if sensitive_path_reason(relative) is not None:
                stat = candidate.stat(follow_symlinks=False)
                private_metadata.append((relative.as_posix(), stat.st_size, stat.st_mtime_ns))
                continue
            if candidate.is_file():
                files.append(candidate)

    for path in sorted(files, key=lambda item: item.relative_to(resolved).as_posix()):
        relative_bytes = path.relative_to(resolved).as_posix().encode("utf-8")
        digest.update(len(relative_bytes).to_bytes(8, "big"))
        digest.update(relative_bytes)
        with path.open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                digest.update(chunk)
    for private_relative, size, modified in sorted(private_metadata):
        encoded = private_relative.encode("utf-8")
        digest.update(b"PRIVATE-METADATA\0")
        digest.update(len(encoded).to_bytes(8, "big"))
        digest.update(encoded)
        digest.update(size.to_bytes(8, "big", signed=False))
        digest.update(modified.to_bytes(8, "big", signed=True))
    return digest.hexdigest()


def secure_tree_inventory(
    root: Path,
    *,
    ignored_parts: frozenset[str] = frozenset({".git", ".agents", "node_modules"}),
) -> dict[str, str]:
    """Return content hashes for a public tree without reading sensitive files or following links."""

    resolved = root.resolve(strict=True)
    inventory: dict[str, str] = {}
    for current, directories, names in os.walk(resolved, followlinks=False):
        current_path = Path(current)
        safe_directories: list[str] = []
        for directory in directories:
            candidate = current_path / directory
            relative = candidate.relative_to(resolved)
            if directory.casefold() in ignored_parts:
                continue
            if _is_link_like(candidate):
                raise SecurityViolation("Tree inventory refuses symbolic links and junctions")
            if sensitive_path_reason(relative) is None:
                safe_directories.append(directory)
        directories[:] = safe_directories
        for name in names:
            candidate = current_path / name
            relative = candidate.relative_to(resolved)
            if name.casefold() in ignored_parts:
                continue
            if _is_link_like(candidate):
                raise SecurityViolation("Tree inventory refuses symbolic links and junctions")
            if not candidate.is_file():
                continue
            relative_name = relative.as_posix()
            if sensitive_path_reason(relative) is not None:
                stat = candidate.stat(follow_symlinks=False)
                metadata = f"{relative_name}\0{stat.st_size}\0{stat.st_mtime_ns}".encode()
                inventory[relative_name] = f"private-metadata:{hashlib.sha256(metadata).hexdigest()}"
                continue
            digest = hashlib.sha256()
            with candidate.open("rb") as handle:
                for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                    digest.update(chunk)
            inventory[relative_name] = digest.hexdigest()
    return dict(sorted(inventory.items()))


def scan_tree_for_secrets(root: Path, *, max_file_bytes: int) -> list[str]:
    """Return finding metadata only; sensitive file contents never leave this function."""

    resolved = root.resolve(strict=True)
    findings: list[str] = []
    for current, directories, names in os.walk(resolved, followlinks=False):
        current_path = Path(current)
        safe_directories: list[str] = []
        for name in directories:
            path = current_path / name
            relative = path.relative_to(resolved)
            if name.casefold() in _IGNORED_TREE_PARTS:
                continue
            reason = sensitive_path_reason(relative)
            if reason is not None:
                findings.append(f"{relative.as_posix()}: forbidden {reason}")
                continue
            if _is_link_like(path):
                findings.append(f"{relative.as_posix()}: symbolic link or junction")
                continue
            safe_directories.append(name)
        directories[:] = safe_directories
        for name in names:
            path = current_path / name
            relative = path.relative_to(resolved)
            reason = sensitive_path_reason(relative)
            if reason is not None:
                findings.append(f"{relative.as_posix()}: forbidden {reason}")
                continue
            if _is_link_like(path) or not path.is_file():
                continue
            try:
                if path.stat().st_size > max_file_bytes:
                    continue
                text = path.read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                continue
            for finding in scan_text_for_secrets(text):
                findings.append(f"{relative.as_posix()}:{finding.line}: {finding.kind}")
    return findings
