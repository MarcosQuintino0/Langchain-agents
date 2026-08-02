"""Structured discovery contract."""

from __future__ import annotations

from typing import Literal

from pydantic import Field, model_validator

from qa_agents.schemas.base import NonEmptyText, SourceRef, StrictModel


class BackendDescriptor(StrictModel):
    framework: str | None = None
    language: NonEmptyText
    root: str = "."
    contract_paths: list[str] = Field(default_factory=list, max_length=128)
    route_prefixes: list[str] = Field(default_factory=list, max_length=128)


class InputField(StrictModel):
    name: NonEmptyText
    location: Literal["body", "query", "path", "header", "cookie", "multipart"]
    type: str | None = None
    required: bool | None = None
    constraints: list[str] = Field(default_factory=list, max_length=64)
    server_controlled: bool = False
    sources: list[SourceRef] = Field(min_length=1, max_length=32)


class ResponseShape(StrictModel):
    status_codes: list[int] = Field(min_length=1, max_length=64)
    schema_ref: str | None = None
    fields: list[str] = Field(default_factory=list, max_length=256)
    errors: list[str] = Field(default_factory=list, max_length=256)
    sources: list[SourceRef] = Field(min_length=1, max_length=32)


class SecuritySurface(StrictModel):
    authentication: str
    authorization: list[str] = Field(default_factory=list, max_length=64)
    ownership: str | None = None
    tenant_boundary: str | None = None
    identities: list[str] = Field(default_factory=list, max_length=64)
    sources: list[SourceRef] = Field(default_factory=list, max_length=32)


class Relationship(StrictModel):
    name: NonEmptyText
    kind: Literal["parent", "child", "peer", "many_to_many", "external", "unknown"]
    target: NonEmptyText
    cascade: str | None = None
    inverse_checked: bool = False
    sources: list[SourceRef] = Field(min_length=1, max_length=32)


class BusinessRule(StrictModel):
    rule: NonEmptyText
    states: list[str] = Field(default_factory=list, max_length=64)
    sources: list[SourceRef] = Field(min_length=1, max_length=32)


class Effect(StrictModel):
    kind: Literal["persistence", "event", "email", "file", "external_call", "cache", "other"]
    description: NonEmptyText
    observable_via: str | None = None
    sources: list[SourceRef] = Field(min_length=1, max_length=32)


class EndpointDiscovery(StrictModel):
    endpoint_id: NonEmptyText
    resource: NonEmptyText
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]
    route: NonEmptyText
    handler: NonEmptyText
    handler_source: SourceRef
    route_source: SourceRef
    writes: bool = False
    dynamic_route: bool = False
    inputs: list[InputField] = Field(default_factory=list, max_length=256)
    response: ResponseShape
    security: SecuritySurface
    rules: list[BusinessRule] = Field(default_factory=list, max_length=256)
    states: list[str] = Field(default_factory=list, max_length=128)
    relationships: list[Relationship] = Field(default_factory=list, max_length=128)
    effects: list[Effect] = Field(default_factory=list, max_length=128)
    shared_handler: str | None = None

    @model_validator(mode="after")
    def writing_endpoint_has_input_surface(self) -> EndpointDiscovery:
        if self.writes and not self.inputs:
            raise ValueError("writing endpoint requires an input surface")
        return self


class Uncertainty(StrictModel):
    subject: NonEmptyText
    question: NonEmptyText
    searched: list[SourceRef] = Field(default_factory=list, max_length=64)
    blocker: str | None = None
    treated_as_absence: bool = False


class SharedHandler(StrictModel):
    name: NonEmptyText
    endpoints: list[str] = Field(min_length=1, max_length=256)
    customization_sources: list[SourceRef] = Field(default_factory=list, max_length=64)


class DiscoveryReport(StrictModel):
    schema_version: Literal[1] = 1
    backend: BackendDescriptor
    backend_hash_before: str = Field(pattern=r"^[a-f0-9]{64}$")
    backend_hash_after: str = Field(pattern=r"^[a-f0-9]{64}$")
    graphify_used: bool
    graphify_blocker: str | None = None
    graphify_blocker_detail: str | None = Field(default=None, max_length=2048)
    graphify_lock_hash: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")
    endpoints: list[EndpointDiscovery] = Field(min_length=1, max_length=4096)
    shared_handlers: list[SharedHandler] = Field(default_factory=list, max_length=1024)
    dynamic_routes: list[str] = Field(default_factory=list, max_length=1024)
    uncertainties: list[Uncertainty] = Field(default_factory=list, max_length=2048)

    @model_validator(mode="after")
    def graphify_has_evidence_or_blocker(self) -> DiscoveryReport:
        if not self.graphify_used and not self.graphify_blocker:
            raise ValueError("Graphify omission requires an objective blocker")
        if self.graphify_used and (self.graphify_blocker or self.graphify_blocker_detail):
            raise ValueError("Successful Graphify evidence cannot include a blocker")
        identifiers = [endpoint.endpoint_id for endpoint in self.endpoints]
        routes = [(endpoint.method, endpoint.route) for endpoint in self.endpoints]
        if len(identifiers) != len(set(identifiers)):
            raise ValueError("discovery endpoint_id values must be unique")
        if len(routes) != len(set(routes)):
            raise ValueError("discovery method/route values must be unique")
        return self
