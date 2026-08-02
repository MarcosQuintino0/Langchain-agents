import { baselineCaseForOperation } from "./case-generator.mjs";
import { pointerGet } from "./common.mjs";
import { applyBindings, executeCase, expressionValue, extractResource } from "./runtime.mjs";

function absentByContract(spec, response) {
  if (spec.expectedStatuses?.length && !spec.expectedStatuses.includes(response.status))
    return false;
  if (!spec.bodyPointer) return true;
  const value = pointerGet(response.body, spec.bodyPointer);
  if (spec.expectEmpty === true)
    return (
      value === null ||
      value === undefined ||
      value === false ||
      value === 0 ||
      value === "" ||
      (Array.isArray(value) && value.length === 0)
    );
  if (Object.hasOwn(spec, "expectedValue"))
    return JSON.stringify(value) === JSON.stringify(spec.expectedValue);
  return value === null || value === undefined;
}

export function persistenceConclusion(spec, response) {
  if (!response || response.networkError) return "inconclusive";
  const expectedStatuses = spec.expectedStatuses || [];
  if (spec.bodyPointer) {
    if (expectedStatuses.length && !expectedStatuses.includes(response.status))
      return "inconclusive";
    return absentByContract(spec, response) ? "absent" : "present";
  }
  if (expectedStatuses.includes(response.status)) return "absent";
  if (response.status >= 200 && response.status < 300) return "present";
  return "inconclusive";
}

function extractProbeResource(spec, response, fallbackOperation) {
  if (!spec.resourceExtract) return extractResource(fallbackOperation, response);
  const resource = {};
  for (const [name, descriptor] of Object.entries(spec.resourceExtract)) {
    resource[name] =
      descriptor.from === "header"
        ? response.headers?.[String(descriptor.pointer).toLowerCase()]
        : pointerGet(response.body, descriptor.pointer);
  }
  return resource;
}

async function executeProbe({
  profile,
  operationId,
  bindings,
  context,
  baseUrl,
  baseHeaders,
  timeoutMs,
}) {
  const operation = profile.operations.find((item) => item.id === operationId);
  if (!operation) return { error: `probe-operation-not-found:${operationId}` };
  const unresolved = Object.entries(bindings || {}).find(([, expression]) => {
    if (typeof expression !== "string" || !expression.startsWith("$")) return false;
    const value = expressionValue(expression, context);
    return value === undefined || value === null || (typeof value === "string" && !value.trim());
  });
  if (unresolved) return { skipped: `probe-binding-unusable:${unresolved[0]}` };
  const baseline = baselineCaseForOperation(operation, "state-probe");
  const testCase = applyBindings(baseline, bindings || {}, context);
  const executed = await executeCase({ profile, testCase, baseUrl, baseHeaders, timeoutMs });
  return { operation, testCase, ...executed };
}

export async function runConfiguredStateOracles({
  profile,
  testCase,
  response,
  baseUrl,
  baseHeaders,
  timeoutMs,
}) {
  const findings = [];
  const probes = [];
  const cleanupCandidates = [];
  const context = {
    request: { body: testCase.body, params: testCase.params },
    response,
    resource:
      response.status >= 200 && response.status < 300
        ? extractResource(testCase.operation, response)
        : {},
    steps: {},
  };

  const rejected =
    ["reject", "reject-auth"].includes(testCase.expectation) &&
    !(response.status >= 200 && response.status < 300) &&
    !response.networkError;
  const persistence = testCase.operation.oracles?.rejectionPersistence;
  if (rejected && persistence?.operationId) {
    const probe = await executeProbe({
      profile,
      operationId: persistence.operationId,
      bindings: persistence.bindings,
      context,
      baseUrl,
      baseHeaders,
      timeoutMs,
    });
    const conclusion = probe.error
      ? "inconclusive"
      : probe.skipped
        ? "skipped"
        : persistenceConclusion(persistence, probe.response);
    probes.push({
      type: "rejectionPersistence",
      operationId: persistence.operationId,
      status: probe.response?.status || 0,
      skipped: probe.skipped || null,
      conclusion,
    });
    if (conclusion === "present") {
      findings.push({
        severity: testCase.expectation === "reject-auth" ? "critical" : "high",
        property:
          testCase.expectation === "reject-auth"
            ? "unauthorized_state_change"
            : "partial_persistence",
        message: "Operacao rejeitada deixou estado observavel pelo probe configurado.",
        probe: { operationId: persistence.operationId, status: probe.response?.status || 0 },
      });
      if (!probe.error && probe.response.status >= 200 && probe.response.status < 300) {
        cleanupCandidates.push({
          operation: testCase.operation,
          resource: extractProbeResource(persistence, probe.response, testCase.operation),
          discoveredBy: persistence.operationId,
        });
      }
    }
  }

  const mass = testCase.operation.oracles?.massAssignment;
  if (
    testCase.mutation?.kind === "unknown-fields" &&
    response.status >= 200 &&
    response.status < 300 &&
    mass?.readOperationId
  ) {
    const probe = await executeProbe({
      profile,
      operationId: mass.readOperationId,
      bindings: mass.bindings,
      context,
      baseUrl,
      baseHeaders,
      timeoutMs,
    });
    probes.push({
      type: "massAssignment",
      operationId: mass.readOperationId,
      status: probe.response?.status || 0,
    });
    if (!probe.error && probe.response.status >= 200 && probe.response.status < 300) {
      for (const field of mass.protectedFields || []) {
        const sent = testCase.body?.[field];
        const persisted = pointerGet(probe.response.body, `/${field}`);
        if (sent !== undefined && JSON.stringify(sent) === JSON.stringify(persisted)) {
          findings.push({
            severity: "high",
            property: "mass_assignment_persisted",
            field,
            message: `Campo protegido foi persistido e confirmado por leitura: ${field}.`,
            probe: { operationId: mass.readOperationId, status: probe.response.status },
          });
        }
      }
    }
  }
  return { findings, probes, cleanupCandidates };
}
