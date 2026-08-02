"""Domain exceptions with safe, user-actionable messages."""


class QaAgentsError(Exception):
    """Base error for expected application failures."""


class ConfigurationError(QaAgentsError):
    """Configuration is missing, inconsistent, or unsafe."""


class PolicyError(QaAgentsError):
    """A policy bundle or immutable skill snapshot is invalid."""


class SecurityViolation(QaAgentsError):
    """A path, command, secret, or role boundary was rejected."""


class ArtifactError(QaAgentsError):
    """A run artifact is invalid, missing, or was modified unexpectedly."""


class GateRejected(QaAgentsError):
    """A deterministic graph gate rejected its input."""


class StructuredOutputError(QaAgentsError):
    """An agent failed to return its required Pydantic contract."""


class ProviderCapabilityError(QaAgentsError):
    """The selected OpenRouter route lacks a mandatory capability."""


class RunNotFoundError(QaAgentsError):
    """The requested run is not present in the local registry."""
