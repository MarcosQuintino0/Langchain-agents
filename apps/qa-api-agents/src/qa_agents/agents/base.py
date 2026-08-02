"""Shared role-agent boundary: scoped policies, tools, prompt, and Pydantic output."""

from __future__ import annotations

from dataclasses import dataclass
from importlib.resources.abc import Traversable
from typing import Any, ClassVar, Protocol, cast

from langchain_core.tools import BaseTool
from pydantic import BaseModel

from qa_agents.models.factory import AgentInvoker
from qa_agents.policies import PolicyLoader


class ToolProvider(Protocol):
    def tools_for(self, role: str) -> list[BaseTool]: ...


@dataclass(frozen=True)
class RoleAgent[OutputT: BaseModel]:
    role: ClassVar[str]
    schema: ClassVar[type[BaseModel]]
    invoker: AgentInvoker
    policy_loader: PolicyLoader
    tool_provider: ToolProvider
    prompt_root: Traversable
    snapshot_hash: str

    def invoke(self, payload: dict[str, Any], *, fresh: bool = True) -> OutputT:
        bundle = self.policy_loader.load(self.role, self.snapshot_hash)
        common = self.prompt_root.joinpath("common.md").read_text(encoding="utf-8")
        role_prompt = self.prompt_root.joinpath(f"{self.role}.md").read_text(encoding="utf-8")
        system_prompt = f"{common}\n\n{role_prompt}\n\n{bundle.render()}"
        return self.invoker.invoke_structured(
            self.role,
            cast(type[OutputT], self.schema),
            system_prompt,
            payload,
            self.tool_provider.tools_for(self.role),
            fresh=fresh,
        )
