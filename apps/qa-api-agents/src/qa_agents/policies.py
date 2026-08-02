"""Role-scoped loading from an immutable skill snapshot."""

from __future__ import annotations

import json
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pydantic import BaseModel, ConfigDict

from qa_agents.artifacts import sha256_file
from qa_agents.exceptions import PolicyError, SecurityViolation

_RECEIPT_LOCK = threading.Lock()


class PolicyDocument(BaseModel):
    model_config = ConfigDict(frozen=True)
    relative_path: str
    sha256: str
    content: str


class PolicyBundle(BaseModel):
    model_config = ConfigDict(frozen=True)
    role: str
    snapshot_hash: str
    documents: tuple[PolicyDocument, ...]

    def render(self) -> str:
        return "\n\n".join(
            f'<policy path="{item.relative_path}">\n{item.content}\n</policy>' for item in self.documents
        )


class PolicyLoader:
    def __init__(self, snapshot_root: Path, policy_map: dict[str, list[str]], run_dir: Path) -> None:
        self.snapshot_root = snapshot_root.resolve(strict=True)
        self.policy_map = policy_map
        self.run_dir = run_dir.resolve()

    def load(self, role: str, snapshot_hash: str) -> PolicyBundle:
        if role not in self.policy_map:
            raise PolicyError(f"Unknown policy role: {role}")
        requested = [*self.policy_map.get("common", []), *self.policy_map[role]]
        documents: list[PolicyDocument] = []
        for relative in requested:
            try:
                path = (self.snapshot_root / relative).resolve(strict=True)
            except FileNotFoundError as error:
                raise PolicyError(f"Policy file is missing: {relative}") from error
            if not path.is_relative_to(self.snapshot_root):
                raise SecurityViolation("Policy path escapes the skill snapshot")
            if not path.is_file():
                raise PolicyError(f"Policy file is missing: {relative}")
            documents.append(
                PolicyDocument(
                    relative_path=relative.replace("\\", "/"),
                    sha256=sha256_file(path),
                    content=path.read_text(encoding="utf-8"),
                )
            )
        bundle = PolicyBundle(role=role, snapshot_hash=snapshot_hash, documents=tuple(documents))
        self._record(bundle)
        return bundle

    def _record(self, bundle: PolicyBundle) -> None:
        receipt: dict[str, Any] = {
            "timestamp": datetime.now(UTC).isoformat(),
            "role": bundle.role,
            "snapshot_hash": bundle.snapshot_hash,
            "documents": [
                {"path": document.relative_path, "sha256": document.sha256} for document in bundle.documents
            ],
        }
        target = self.run_dir / "policy-receipts.ndjson"
        target.parent.mkdir(parents=True, exist_ok=True)
        with _RECEIPT_LOCK, target.open("a", encoding="utf-8", newline="\n") as handle:
            handle.write(json.dumps(receipt, ensure_ascii=False, sort_keys=True) + "\n")
