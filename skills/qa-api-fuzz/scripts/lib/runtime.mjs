import path from "node:path";
import { baselineCaseForOperation } from "./case-generator.mjs";
import { clone, fillPathTemplate, pointerGet, requestJson, writeJson } from "./common.mjs";
import { redactUrl, redactValue } from "./redaction.mjs";

function setNested(target, dottedPath, value) {
  const normalized = dottedPath.replace(/^parameters\./, "params.");
  const parts = normalized.split(".");
  let current = target;
  for (const part of parts.slice(0, -1)) {
    if (!current[part] || typeof current[part] !== "object") current[part] = {};
    current = current[part];
  }
  current[parts.at(-1)] = value;
}

function getNested(target, dottedPath) {
  const normalized = dottedPath.replace(/^parameters\./, "params.");
  return normalized.split(".").reduce((current, part) => current?.[part], target);
}

function hasNested(target, dottedPath) {
  const normalized = dottedPath.replace(/^parameters\./, "params.");
  const parts = normalized.split(".");
  const parent = parts.slice(0, -1).reduce((current, part) => current?.[part], target);
  return Boolean(parent && Object.hasOwn(parent, parts.at(-1)));
}

function deleteNested(target, dottedPath) {
  const normalized = dottedPath.replace(/^parameters\./, "params.");
  const parts = normalized.split(".");
  const parent = parts.slice(0, -1).reduce((current, part) => current?.[part], target);
  if (parent && typeof parent === "object") delete parent[parts.at(-1)];
}

function mutationTarget(change = {}) {
  const field = String(change.field || "");
  if (change.location === "body") return field ? `body.${field}` : "body";
  if (change.location === "header") return `params.headers.${field}`;
  if (change.location === "cookie") return `params.cookies.${field}`;
  if (["path", "query"].includes(change.location)) return `params.${change.location}.${field}`;
  return "";
}

function bindingValueIsUsable(expression, value) {
  if (typeof expression !== "string" || !expression.startsWith("$")) return true;
  return !(value === undefined || value === null || (typeof value === "string" && !value.trim()));
}

export function buildRequestPath(operation, params = {}) {
  let requestPath = fillPathTemplate(operation.path, params.path || {});
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params.query || {})) {
    if (value !== undefined && value !== null) query.append(key, String(value));
  }
  const queryText = query.toString();
  if (queryText) requestPath += requestPath.includes("?") ? `&${queryText}` : `?${queryText}`;
  return requestPath;
}

function requestHeaders({ profile, operation, testCase, baseHeaders }) {
  const headers = {
    "Content-Type":
      operation.request?.contentType || profile.defaults?.contentType || "application/json",
    ...(profile.defaults?.headers || {}),
    ...(baseHeaders || {}),
    ...(testCase.params?.headers || {}),
  };
  const authHeader = operation.auth?.header || "Authorization";
  if (testCase.omitAuth) {
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === authHeader.toLowerCase() || key.toLowerCase() === "cookie")
        delete headers[key];
    }
  }
  if (testCase.invalidAuth) headers[authHeader] = "Bearer qa-fuzz-invalid-token";
  const cookies = Object.entries(testCase.params?.cookies || {}).map(
    ([key, value]) => `${key}=${encodeURIComponent(String(value))}`,
  );
  if (cookies.length) headers.Cookie = cookies.join("; ");
  return headers;
}

export async function executeCase({ profile, testCase, baseUrl, baseHeaders, timeoutMs }) {
  const headers = requestHeaders({ profile, operation: testCase.operation, testCase, baseHeaders });
  const requestPath = buildRequestPath(testCase.operation, testCase.params);
  const response = await requestJson({
    baseUrl,
    method: testCase.operation.method,
    requestPath,
    headers,
    body: testCase.body,
    timeoutMs,
  });
  return { response, requestPath, headers };
}

export function extractResource(operation, response) {
  const extract = operation.effects?.resource?.extract || {};
  const resource = {};
  for (const [name, descriptor] of Object.entries(extract)) {
    resource[name] =
      descriptor.from === "header"
        ? response.headers?.[String(descriptor.pointer).toLowerCase()]
        : pointerGet(response.body, descriptor.pointer);
  }
  return resource;
}

export function expressionValue(expression, context) {
  if (typeof expression !== "string" || !expression.startsWith("$")) return expression;
  if (expression.startsWith("$resource."))
    return context.resource?.[expression.slice("$resource.".length)];
  const requestBodyMatch = /^\$request\.body#(.*)$/.exec(expression);
  if (requestBodyMatch) return pointerGet(context.request?.body, requestBodyMatch[1] || "/");
  const responseBodyMatch = /^\$response\.body#(.*)$/.exec(expression);
  if (responseBodyMatch) return pointerGet(context.response?.body, responseBodyMatch[1] || "/");
  const bodyMatch = /^\$steps\.([^.]+)\.response\.body#(.*)$/.exec(expression);
  if (bodyMatch)
    return pointerGet(context.steps?.[bodyMatch[1]]?.response?.body, bodyMatch[2] || "/");
  const headerMatch = /^\$steps\.([^.]+)\.response\.header#(.+)$/.exec(expression);
  if (headerMatch)
    return context.steps?.[headerMatch[1]]?.response?.headers?.[headerMatch[2].toLowerCase()];
  return undefined;
}

export function applyBindings(testCase, bindings = {}, context = {}) {
  return resolveBindings(testCase, bindings, context).testCase;
}

export function resolveBindings(testCase, bindings = {}, context = {}) {
  const next = clone(testCase);
  const unresolved = [];
  for (const [target, expression] of Object.entries(bindings)) {
    const value = expressionValue(expression, context);
    if (!bindingValueIsUsable(expression, value)) {
      unresolved.push({ target, expression });
      continue;
    }
    setNested(next, target, value);
  }
  return { testCase: next, unresolved };
}

export function applyDeclaredMutation(testCase) {
  const next = clone(testCase);
  if (!next.mutation || next.mutation.kind.startsWith("baseline")) return next;
  if (["auth-missing", "auth-invalid"].includes(next.mutation.kind)) return next;

  const originalChanges =
    next.mutation.changes || (next.mutation.change ? [next.mutation.change] : []);
  const appliedChanges = originalChanges.map((change) => {
    const target = mutationTarget(change);
    if (!target) return change;
    const beforePresent = hasNested(next, target);
    const before = clone(getNested(next, target));
    const alreadyApplied =
      change.afterPresent === false
        ? !beforePresent
        : JSON.stringify(before) === JSON.stringify(change.after);
    if (change.afterPresent === false) deleteNested(next, target);
    else setNested(next, target, clone(change.after));
    return {
      ...change,
      ...(alreadyApplied ? {} : { before, beforePresent }),
    };
  });
  if (next.mutation.changes) next.mutation.changes = appliedChanges;
  else if (appliedChanges.length) next.mutation.change = appliedChanges[0];
  return next;
}

export function declaredMutationApplied(testCase) {
  const mutation = testCase?.mutation;
  if (!mutation || mutation.kind.startsWith("baseline")) return true;
  if (mutation.kind === "auth-missing") return testCase.omitAuth === true;
  if (mutation.kind === "auth-invalid") return testCase.invalidAuth === true;
  const changes = mutation.changes || (mutation.change ? [mutation.change] : []);
  if (!changes.length) return false;
  return changes.every((change) => {
    const target = mutationTarget(change);
    if (!target) return false;
    if (change.afterPresent === false) return !hasNested(testCase, target);
    return JSON.stringify(getNested(testCase, target)) === JSON.stringify(change.after);
  });
}

export class CleanupLedger {
  constructor(filePath, profile) {
    this.filePath = filePath;
    this.value = {
      schemaVersion: "1.0.0",
      api: profile.api,
      updatedAt: new Date().toISOString(),
      entries: [],
    };
  }

  async persist() {
    this.value.updatedAt = new Date().toISOString();
    await writeJson(this.filePath, this.value);
  }

  async register(operation, resource, request) {
    const entry = {
      id: `R${String(this.value.entries.length + 1).padStart(4, "0")}`,
      operationId: operation.id,
      resource,
      request,
      status: "pending",
      createdAt: new Date().toISOString(),
    };
    this.value.entries.push(entry);
    await this.persist();
    return entry;
  }

  async complete(entry, result) {
    entry.status = result.ok ? "cleaned" : "failed";
    entry.cleanup = result;
    entry.completedAt = new Date().toISOString();
    await this.persist();
  }
}

function cleanupOperation(profile, createOperation) {
  const cleanup = createOperation.effects?.cleanup;
  if (!cleanup) return null;
  if (cleanup.operationId)
    return profile.operations.find((item) => item.id === cleanup.operationId) || null;
  if (cleanup.legacyRequest) {
    return {
      id: `legacy-cleanup-${createOperation.id}`,
      method: cleanup.legacyRequest.method,
      path: cleanup.legacyRequest.path,
      parameters: [...cleanup.legacyRequest.path.matchAll(/\{([^}]+)\}/g)].map((match) => ({
        name: match[1],
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      responses: {},
      effects: { kind: "delete" },
    };
  }
  return null;
}

function transient(response) {
  return response.networkError || [429, 502, 503, 504].includes(response.status);
}

export async function cleanupCreatedResource({
  profile,
  createOperation,
  resource,
  baseUrl,
  baseHeaders,
  timeoutMs,
}) {
  const spec = createOperation.effects?.cleanup;
  const operation = cleanupOperation(profile, createOperation);
  if (!spec || !operation)
    return { ok: false, status: 0, reason: "cleanup-not-resolved", attempts: [] };
  const baseline = baselineCaseForOperation(operation, "cleanup");
  const bindings = Object.keys(spec.bindings || {}).length
    ? Object.fromEntries(
        Object.entries(spec.bindings).map(([target, expression]) => {
          if (target.includes(".")) return [target, expression];
          const parameter = (operation.parameters || []).find((item) => item.name === target);
          const bucket =
            parameter?.in === "header"
              ? "headers"
              : parameter?.in === "cookie"
                ? "cookies"
                : parameter?.in || "path";
          return [`params.${bucket}.${target}`, expression];
        }),
      )
    : Object.fromEntries(
        (operation.parameters || [])
          .filter((item) => item.in === "path")
          .map((item) => [`params.path.${item.name}`, `$resource.${item.name}`]),
      );
  const cleanupCase = applyBindings(baseline, bindings, { resource, steps: {} });
  const attempts = [];
  for (let index = 0; index < 3; index += 1) {
    const result = await executeCase({
      profile,
      testCase: cleanupCase,
      baseUrl,
      baseHeaders,
      timeoutMs,
    });
    attempts.push({
      status: result.response.status,
      durationMs: result.response.durationMs,
      networkError: result.response.networkError || null,
    });
    if (!transient(result.response)) {
      let ok =
        (result.response.status >= 200 && result.response.status < 300) ||
        result.response.status === 404;
      let verify = null;
      if (ok && spec.verify?.operationId) {
        const verifyOperation = profile.operations.find(
          (item) => item.id === spec.verify.operationId,
        );
        if (!verifyOperation) {
          ok = false;
          verify = { ok: false, reason: "verify-operation-not-resolved" };
        } else {
          const verifyBaseline = baselineCaseForOperation(verifyOperation, "cleanup-verify");
          const verifyBindings = Object.fromEntries(
            (verifyOperation.parameters || []).map((parameter) => {
              const bucket =
                parameter.in === "header"
                  ? "headers"
                  : parameter.in === "cookie"
                    ? "cookies"
                    : parameter.in;
              return [`params.${bucket}.${parameter.name}`, `$resource.${parameter.name}`];
            }),
          );
          const verifyCase = applyBindings(verifyBaseline, verifyBindings, { resource, steps: {} });
          const verifyResult = await executeCase({
            profile,
            testCase: verifyCase,
            baseUrl,
            baseHeaders,
            timeoutMs,
          });
          const expected = spec.verify.expectedStatuses || [404];
          verify = {
            status: verifyResult.response.status,
            expectedStatuses: expected,
            ok: expected.includes(verifyResult.response.status),
          };
          ok = verify.ok;
        }
      }
      return {
        ok,
        status: result.response.status,
        attempts,
        requestPath: result.requestPath,
        verify,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * (index + 1)));
  }
  return {
    ok: false,
    status: attempts.at(-1)?.status || 0,
    attempts,
    reason: "cleanup-retries-exhausted",
  };
}

export async function executeWorkflow({
  profile,
  workflow,
  baseUrl,
  baseHeaders,
  timeoutMs,
  ledger,
  analyze,
  caseOverrides = {},
  stopAfterStep,
}) {
  const context = { steps: {}, resource: {} };
  const cases = [];
  const findings = [];
  const resources = [];
  async function runStep(step, phase) {
    const operation = profile.operations.find((item) => item.id === step.operationId);
    const baseline = caseOverrides[step.id]
      ? clone(caseOverrides[step.id])
      : baselineCaseForOperation(operation, `${workflow.id}-${step.id}`);
    const preparedCase = {
      ...baseline,
      id: `${workflow.id}-${step.id}-${baseline.mutation?.kind || "baseline"}`,
      title: `${workflow.id}: ${step.id}: ${baseline.title || "baseline"}`,
      expectation: caseOverrides[step.id]?.expectation || step.expectation || "accept",
      expectedStatuses: caseOverrides[step.id]?.expectedStatuses || step.expectedStatuses,
      workflowBindingTargets: Object.keys(step.bindings || {}),
    };
    const resolved = resolveBindings(preparedCase, step.bindings, context);
    if (resolved.unresolved.length) {
      const targets = resolved.unresolved.map((item) => item.target).join(", ");
      const bindingFinding = {
        severity: phase === "finally" ? "critical" : "low",
        property: phase === "finally" ? "workflow_restore_failed" : "workflow_binding_unresolved",
        message: `Etapa ${step.id} nao executada; bindings sem valor: ${targets}.`,
        operationId: step.operationId,
        unresolvedBindings: resolved.unresolved,
      };
      cases.push({
        testCase: resolved.testCase,
        response: undefined,
        requestPath: undefined,
        headers: {},
        findings: [bindingFinding],
        workflowId: workflow.id,
        stepId: step.id,
        phase,
        skipped: true,
        skipReason: "unresolved-bindings",
      });
      findings.push(bindingFinding);
      return true;
    }
    const testCase = applyDeclaredMutation(resolved.testCase);
    if (!declaredMutationApplied(testCase)) {
      const mutationFinding = {
        severity: "low",
        property: "mutation_not_applied",
        message: `Etapa ${step.id} nao executada; a mutacao declarada nao chegou a request efetiva.`,
        operationId: step.operationId,
      };
      cases.push({
        testCase,
        response: undefined,
        requestPath: undefined,
        headers: {},
        findings: [mutationFinding],
        workflowId: workflow.id,
        stepId: step.id,
        phase,
        skipped: true,
        skipReason: "mutation-not-applied",
      });
      findings.push(mutationFinding);
      return true;
    }
    const executed = await executeCase({ profile, testCase, baseUrl, baseHeaders, timeoutMs });
    const caseFindings = await analyze(testCase, executed.response);
    context.steps[step.id] = {
      response: executed.response,
      request: { path: executed.requestPath },
    };
    if (
      operation.effects?.kind === "create" &&
      executed.response.status >= 200 &&
      executed.response.status < 300
    ) {
      const resource = extractResource(operation, executed.response);
      context.resource = { ...context.resource, ...resource };
      const entry = await ledger.register(operation, resource, {
        method: operation.method,
        path: executed.requestPath,
      });
      resources.push({ operation, resource, entry, stepId: step.id });
    }
    cases.push({
      testCase,
      ...executed,
      findings: caseFindings,
      workflowId: workflow.id,
      stepId: step.id,
      phase,
    });
    findings.push(...caseFindings);
    const expectedRejection =
      ["reject", "reject-auth"].includes(testCase.expectation) &&
      !(executed.response.status >= 200 && executed.response.status < 300);
    const unexpectedBaselineFailure =
      testCase.expectation === "accept" &&
      !(executed.response.status >= 200 && executed.response.status < 300);
    return (
      step.id === stopAfterStep ||
      unexpectedBaselineFailure ||
      (expectedRejection && step.continueAfterExpectedRejection !== true)
    );
  }
  try {
    for (const step of workflow.steps || []) {
      if (await runStep(step, "main")) break;
    }
  } finally {
    for (const step of workflow.finally || []) {
      try {
        await runStep(step, "finally");
      } catch (error) {
        findings.push({
          severity: "critical",
          property: "workflow_restore_failed",
          message: `Etapa final ${step.id} falhou: ${error.message}`,
          operationId: step.operationId,
        });
      }
    }
    for (const item of resources.reverse()) {
      const cleanup = await cleanupCreatedResource({
        profile,
        createOperation: item.operation,
        resource: item.resource,
        baseUrl,
        baseHeaders,
        timeoutMs,
      });
      await ledger.complete(item.entry, cleanup);
      item.cleanup = cleanup;
      if (!cleanup.ok) {
        findings.push({
          severity: "critical",
          property: "cleanup_failed",
          message: `Cleanup falhou para ${item.operation.id}.`,
          operationId: item.operation.id,
        });
      }
    }
  }
  return { cases, findings, context, resources };
}

export function reportRequest({ requestPath, headers, body, profile }) {
  const patterns = profile.defaults?.redactionPatterns || [];
  return {
    path: redactUrl(requestPath, patterns),
    headers: redactValue(headers, patterns),
    body: redactValue(body, patterns),
  };
}

export function ledgerPath(projectRoot, api) {
  return path.join(
    projectRoot,
    ".agents",
    "state",
    "qa-api-fuzz",
    "reports",
    api,
    "cleanup-ledger.json",
  );
}
