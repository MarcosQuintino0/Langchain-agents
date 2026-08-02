"""Public structured-output contracts."""

from qa_agents.schemas.audit import AuditFinding, AuditReport
from qa_agents.schemas.coverage import (
    Category,
    CoverageManifest,
    CoverageManifestEndpoint,
    CoveragePlan,
    CoverageTarget,
    TargetStatus,
)
from qa_agents.schemas.discovery import DiscoveryReport, EndpointDiscovery
from qa_agents.schemas.execution import CypressExecutionReport, ExecutionAnalysis, StaticValidationReport
from qa_agents.schemas.final import FinalReport
from qa_agents.schemas.repair import RepairReport
from qa_agents.schemas.work_units import (
    BuilderResult,
    PlanChangeApproval,
    PlanningResult,
    WorkUnit,
    WorkUnits,
)

__all__ = [
    "AuditFinding",
    "AuditReport",
    "BuilderResult",
    "Category",
    "CoverageManifest",
    "CoverageManifestEndpoint",
    "CoveragePlan",
    "CoverageTarget",
    "CypressExecutionReport",
    "DiscoveryReport",
    "EndpointDiscovery",
    "ExecutionAnalysis",
    "FinalReport",
    "PlanChangeApproval",
    "PlanningResult",
    "RepairReport",
    "StaticValidationReport",
    "TargetStatus",
    "WorkUnit",
    "WorkUnits",
]
