"""Lexical private-path rejection available before any filesystem access."""

from __future__ import annotations

from pathlib import PurePath

from qa_agents.exceptions import SecurityViolation

_PRIVATE_TREE_MARKERS = frozenset({"gold", "golds", "mutant", "mutants", "mutante", "mutantes"})


def sensitive_path_reason(path: str | PurePath) -> str | None:
    """Classify forbidden secret or private-evaluation path names without opening them."""

    parts = [part.casefold() for part in PurePath(str(path).replace("\\", "/")).parts]
    for part in parts:
        if part == ".env" or (part.startswith(".env.") and part != ".env.example"):
            return "environment secret file"
        if "vault" in part:
            return "private vault path"
        if part in _PRIVATE_TREE_MARKERS:
            return "private laboratory evaluation path"
    return None


def reject_sensitive_path(path: str | PurePath) -> None:
    """Reject a private path while disclosing only its safe classification."""

    reason = sensitive_path_reason(path)
    if reason is not None:
        raise SecurityViolation(f"Access to {reason} is forbidden")
