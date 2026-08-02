"""Public model integration API."""

from qa_agents.models.factory import AgentInvoker, ModelFactory, StructuredAgentRunner, StructuredInvocation
from qa_agents.models.openrouter import (
    DEFAULT_OPENROUTER_MODEL,
    ObservableChatOpenRouter,
    OpenRouterConfig,
    OpenRouterMode,
    ProviderDataCollection,
    ReasoningEffort,
    ReasoningSummary,
    build_openrouter_model,
)
from qa_agents.models.probe import CapabilityProbe, CapabilityProbeReport, run_capability_probe
from qa_agents.models.scripted import (
    ScriptedCall,
    ScriptedChatModel,
    ScriptedModelExhausted,
    ScriptedResponse,
)
from qa_agents.models.usage import (
    UsageAggregate,
    UsageRecord,
    UsageTotals,
    aggregate_usage,
    usage_from_message,
)

__all__ = [
    "DEFAULT_OPENROUTER_MODEL",
    "AgentInvoker",
    "CapabilityProbe",
    "CapabilityProbeReport",
    "ModelFactory",
    "ObservableChatOpenRouter",
    "OpenRouterConfig",
    "OpenRouterMode",
    "ProviderDataCollection",
    "ReasoningEffort",
    "ReasoningSummary",
    "ScriptedCall",
    "ScriptedChatModel",
    "ScriptedModelExhausted",
    "ScriptedResponse",
    "StructuredAgentRunner",
    "StructuredInvocation",
    "UsageAggregate",
    "UsageRecord",
    "UsageTotals",
    "aggregate_usage",
    "build_openrouter_model",
    "run_capability_probe",
    "usage_from_message",
]
