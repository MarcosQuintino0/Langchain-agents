"""Structured local logging with mandatory redaction."""

from __future__ import annotations

import json
import logging
import re
from collections.abc import Mapping
from threading import RLock
from typing import Any

EVENT_FILE_LOCK = RLock()

_SECRET_PATTERNS = (
    re.compile(r"(?i)(OPENROUTER_API_KEY\s*[=:]\s*)[^\s,;]+"),
    re.compile(r"(?i)(LANGSMITH_API_KEY\s*[=:]\s*)[^\s,;]+"),
    re.compile(r"(?i)(authorization\s*[=:]\s*bearer\s+)[A-Za-z0-9._~+\-/=]+"),
    re.compile(r"\bsk-or-v1-[A-Za-z0-9_-]+\b"),
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"),
)


def sanitize_text(value: str, *, limit: int | None = None) -> str:
    """Redact known token forms and optionally cap untrusted output."""

    result = value
    for pattern in _SECRET_PATTERNS:
        result = pattern.sub(r"\1[REDACTED]", result) if pattern.groups else pattern.sub("[REDACTED]", result)
    if limit is not None and len(result.encode("utf-8")) > limit:
        encoded = result.encode("utf-8")[:limit]
        result = encoded.decode("utf-8", errors="ignore") + "\n[TRUNCATED]"
    return result


def sanitize_data(value: Any) -> Any:
    """Recursively redact secret-bearing values without stringifying structured data."""

    if isinstance(value, str):
        return sanitize_text(value)
    if isinstance(value, Mapping):
        sanitized: dict[str, Any] = {}
        for key, item in value.items():
            if any(
                marker in str(key).lower()
                for marker in ("api_key", "apikey", "authorization", "token", "secret")
            ):
                sanitized[str(key)] = "[REDACTED]" if item else item
            else:
                sanitized[str(key)] = sanitize_data(item)
        return sanitized
    if isinstance(value, list | tuple):
        return [sanitize_data(item) for item in value]
    return value


class JsonFormatter(logging.Formatter):
    """Minimal NDJSON-compatible formatter."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "level": record.levelname,
            "logger": record.name,
            "message": sanitize_text(record.getMessage()),
        }
        if record.exc_info:
            payload["exception"] = sanitize_text(self.formatException(record.exc_info))
        return json.dumps(payload, ensure_ascii=False, sort_keys=True)


def configure_logging(level: int = logging.INFO) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger("qa_agents")
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(level)
    root.propagate = False
