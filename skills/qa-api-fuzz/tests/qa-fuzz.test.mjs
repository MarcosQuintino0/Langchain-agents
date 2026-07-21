import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildCases,
  baselineCaseForOperation,
  buildOperationCases,
} from "../scripts/lib/case-generator.mjs";
import { analyzeCase } from "../scripts/lib/oracles.mjs";
import {
  canonicalProfileRelativePath,
  migrateProfile,
  validateProfileSchema,
} from "../scripts/lib/profile-contract.mjs";
import { inspectProfile } from "../scripts/lib/preflight.mjs";
import { buildProfileFromQaApi, normalizeOpenApiDocument } from "../scripts/lib/profile-utils.mjs";
import { redactValue } from "../scripts/lib/redaction.mjs";
import { htmlReport, plainLanguageForFinding, reportResponse } from "../scripts/lib/reporting.mjs";
import { persistenceConclusion, runConfiguredStateOracles } from "../scripts/lib/state-oracles.mjs";
import {
  CleanupLedger,
  applyDeclaredMutation,
  cleanupCreatedResource,
  declaredMutationApplied,
  executeCase,
  executeWorkflow,
  extractResource,
  resolveBindings,
} from "../scripts/lib/runtime.mjs";
import { startMockApi } from "./fixtures/mock-api.mjs";

const projectRoot = process.cwd();

async function example(name) {
  return JSON.parse(
    await fs.readFile(
      path.join(projectRoot, ".agents", "skills", "qa-api-fuzz", "examples", name),
      "utf8",
    ),
  );
}

function runNode(args, { env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: projectRoot,
      windowsHide: true,
      env: { ...process.env, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

test("migra profile 0.1 para 1.0 e preserva cleanup por operationId", async () => {
  const legacy = {
    profileVersion: "0.1.0",
    kind: "qa-api-fuzz-profile",
    api: "users",
    baseUrl: "https://shared.example.test",
    source: { type: "qa-api", path: "coverage.json" },
    defaults: { contentType: "application/json", headers: {}, leakagePatterns: [] },
    operations: [
      {
        id: "create-user",
        method: "POST",
        path: "/users",
        confidence: "observed",
        evidence: ["POST /users"],
        parameters: [],
        auth: { required: "unknown", evidence: [] },
        responses: {},
        request: { schema: { type: "object", properties: {} } },
        state: {
          createsResource: true,
          idPointer: "/id",
          cleanup: { method: "DELETE", path: "/users/{id}" },
        },
      },
      {
        id: "delete-user",
        method: "DELETE",
        path: "/users/{id}",
        confidence: "observed",
        evidence: ["DELETE /users/{id}"],
        auth: { required: "unknown", evidence: [] },
        responses: {},
        state: {},
        parameters: [
          { name: "id", in: "path", required: true, schema: { type: "integer" }, example: 1 },
        ],
      },
    ],
  };
  const migrated = migrateProfile(legacy, { forWrite: true });
  assert.equal(migrated.profileVersion, "1.0.0");
  assert.equal(migrated.target.baseUrl, undefined);
  assert.equal(migrated.operations[0].effects.cleanup.operationId, "delete-user");
  assert.equal((await validateProfileSchema(migrated, projectRoot)).valid, true);
  assert.equal(
    canonicalProfileRelativePath("users"),
    ".agents/config/qa-api-fuzz/profiles/users.profile.json",
  );
});

test("scheduler sempre inclui baseline de todas as operacoes e e reproduzivel", async () => {
  const profile = await example("crud-stateful.profile.json");
  const first = buildCases(profile, { seed: "same", maxCases: 1 });
  const second = buildCases(profile, { seed: "same", maxCases: 1 });
  const directOperations = profile.operations.filter(
    (operation) => operation.execution?.strategy !== "workflow-only",
  );
  assert.equal(first.cases.length, directOperations.length);
  assert.deepEqual(first.cases, second.cases);
  assert.deepEqual(
    first.cases.map((item) => item.mutation.kind),
    ["baseline", "baseline"],
  );
});

test("gera violacoes confirmadas de enum, limite e additionalProperties", () => {
  const operation = {
    id: "create",
    method: "POST",
    path: "/items",
    confidence: "confirmed",
    evidence: [],
    parameters: [],
    responses: {},
    auth: { required: false },
    effects: { kind: "none" },
    request: {
      schema: {
        type: "object",
        additionalProperties: false,
        required: ["status", "amount"],
        properties: {
          status: { type: "string", enum: ["A", "B"], "x-confidence": "confirmed" },
          amount: { type: "integer", minimum: 1, maximum: 5, "x-confidence": "confirmed" },
        },
      },
    },
  };
  const cases = buildCases({ operations: [operation] }, { seed: "schema", maxCases: 100 }).cases;
  assert(
    cases.some((item) => item.mutation.kind === "enum-invalid" && item.expectation === "reject"),
  );
  assert(
    cases.some((item) => item.mutation.kind === "above-maximum" && item.expectation === "reject"),
  );
  assert(
    cases.some((item) => item.mutation.kind === "unknown-fields" && item.expectation === "reject"),
  );
});

test("gera mutacoes recursivas para schemas aninhados compostos com allOf", () => {
  const operation = {
    id: "create-address",
    method: "POST",
    path: "/addresses",
    confidence: "confirmed",
    request: {
      schema: {
        allOf: [
          {
            type: "object",
            required: ["address"],
            properties: {
              address: {
                type: "object",
                required: ["zip"],
                properties: {
                  zip: {
                    type: "string",
                    minLength: 8,
                    maxLength: 8,
                    "x-confidence": "confirmed",
                  },
                },
              },
            },
          },
        ],
        "x-confidence": "confirmed",
      },
    },
    parameters: [],
    responses: {},
    effects: { kind: "none" },
  };
  const cases = buildOperationCases(operation, "nested-all-of");
  const nested = cases.find(
    (item) => item.mutation.target === "$.address.zip" && item.mutation.kind === "above-max-length",
  );
  assert(nested);
  assert.equal(nested.body.address.zip.length, 9);
  assert.equal(nested.expectation, "reject");
});

test("gera baseline e mutacoes para todas as alternativas oneOf", () => {
  const operation = {
    id: "create-contact",
    method: "POST",
    path: "/contacts",
    confidence: "confirmed",
    request: {
      schema: {
        oneOf: [
          {
            type: "object",
            required: ["email"],
            properties: { email: { type: "string", format: "email" } },
          },
          {
            type: "object",
            required: ["phone"],
            properties: { phone: { type: "string", minLength: 10 } },
          },
        ],
        "x-confidence": "confirmed",
      },
    },
    parameters: [],
    responses: {},
    effects: { kind: "none" },
  };
  const cases = buildOperationCases(operation, "one-of");
  assert(cases.some((item) => item.mutation.kind === "baseline-alternative"));
  assert(cases.some((item) => item.mutation.target === "$.email"));
  assert(cases.some((item) => item.mutation.target === "$.phone"));
});

test("classifica entradas estranhas mas validas como robustez, nao contrato", () => {
  const operation = {
    id: "search",
    method: "GET",
    path: "/search",
    confidence: "confirmed",
    evidence: [],
    parameters: [
      {
        name: "query",
        in: "query",
        required: false,
        schema: { type: "string" },
        confidence: "confirmed",
        evidence: [],
      },
    ],
    responses: {},
    effects: { kind: "none" },
  };
  const cases = buildOperationCases(operation, "robust");
  assert.equal(cases.find((item) => item.mutation.kind === "empty").expectation, "robust");
  assert.equal(cases.find((item) => item.mutation.kind === "wrong-type").expectation, "robust");
});

test("preflight permite draft smoke e bloqueia draft stateful", async () => {
  const profile = await example("crud-stateful.profile.json");
  profile.review.status = "draft";
  const smoke = await inspectProfile(profile, { projectRoot, mode: "smoke", network: false });
  const stateful = await inspectProfile(profile, { projectRoot, mode: "stateful", network: false });
  assert.equal(smoke.valid, true);
  assert.equal(stateful.valid, false);
  assert(stateful.findings.some((item) => item.code === "profile-not-approved"));
});

test("preflight bloqueia mutacao direta e permite operacao protegida por workflow", async () => {
  const profile = await example("crud-stateful.profile.json");
  const deletion = profile.operations.find((item) => item.id === "delete-user");
  delete deletion.execution;
  const unsafe = await inspectProfile(profile, {
    projectRoot,
    mode: "smoke",
    network: true,
  });
  assert.equal(unsafe.valid, false);
  assert(unsafe.findings.some((item) => item.code === "unsafe-direct-mutation"));
  deletion.execution = { strategy: "workflow-only" };
  const safe = await inspectProfile(profile, {
    projectRoot,
    mode: "smoke",
    network: true,
  });
  assert.equal(safe.valid, true);
});

test("normalizador OpenAPI inclui metodos, params e schemas por operacao", () => {
  const profile = normalizeOpenApiDocument(
    {
      openapi: "3.0.3",
      paths: {
        "/items/{id}": {
          parameters: [
            { name: "id", in: "path", required: true, schema: { type: "integer" }, example: 1 },
          ],
          get: {
            responses: {
              200: {
                description: "ok",
                content: { "application/json": { schema: { type: "object" } } },
              },
            },
          },
          patch: {
            requestBody: {
              content: {
                "application/json": {
                  schema: { type: "object", properties: { name: { type: "string" } } },
                },
              },
            },
            responses: { 200: { description: "ok" } },
          },
        },
      },
    },
    { api: "items", sourcePath: "openapi.yaml", baseUrl: "http://localhost:3000" },
  );
  assert.deepEqual(
    profile.operations.map((item) => item.method),
    ["GET", "PATCH"],
  );
  assert.equal(profile.operations[0].parameters[0].name, "id");
  assert.equal(profile.operations[1].request.schema.properties.name.type, "string");
});

test("scaffold qa-api separa sucesso e erros por status sem fallback ambiguo", async () => {
  const profile = await buildProfileFromQaApi({
    projectRoot,
    api: "mensagem-rapida",
    environment: "qa",
  });
  const create = profile.operations.find(
    (item) => item.id === "post--crm-mensagem_rapida-cadastrar",
  );
  assert(create);
  assert(create.responses["2XX"]);
  assert(create.responses["400"]);
  assert.equal(create.responses.error, undefined);
  assert.equal(create.responses.default, undefined);
  assert.equal((await validateProfileSchema(profile, projectRoot)).valid, true);
});

test("scaffold qa-api bloqueia reports inválidos e placeholders, preservando legado seguro", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fuzz-invalid-coverage-"));
  const reportPath = path.join(
    tempRoot,
    ".agents",
    "state",
    "qa-api",
    "reports",
    "users",
    "coverage.json",
  );
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  try {
    const unsafeReport = {
      schemaVersion: "2.0.0",
      valid: false,
      consumable: false,
      violations: [{ code: "UNRESOLVED_TEMPLATE_PLACEHOLDER" }],
      contract: {
        endpoints: ["GET /__CONFIRMAR_ROTA__"],
        rules: [{ id: "__CONFIRMAR_REGRA__", operation: "GET" }],
        permissions: [],
      },
      coverage: {
        coverageByEndpoint: [
          { method: "GET", path: "/__CONFIRMAR_ROTA__", evidence: [], confidence: "observed" },
        ],
      },
    };
    await fs.writeFile(reportPath, `${JSON.stringify(unsafeReport)}\n`, "utf8");
    const explicitlyInvalid = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(explicitlyInvalid.operations, []);
    assert.equal(explicitlyInvalid.gaps[0].code, "qa-api-coverage-invalid");

    delete unsafeReport.valid;
    delete unsafeReport.consumable;
    await fs.writeFile(reportPath, `${JSON.stringify(unsafeReport)}\n`, "utf8");
    const legacyUnsafe = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(legacyUnsafe.operations, []);
    assert.equal(legacyUnsafe.gaps[0].code, "qa-api-coverage-invalid");

    await fs.writeFile(reportPath, "null\n", "utf8");
    const malformed = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(malformed.operations, []);
    assert.match(malformed.gaps[0].evidence.join("\n"), /raiz deve ser um objeto JSON/);

    const legacySafe = {
      schemaVersion: "1.0.0",
      contract: { endpoints: ["GET /users/:id"], rules: [], permissions: [] },
      coverage: {
        coverageByEndpoint: [
          {
            endpoint: "GET /users/:id",
            method: "GET",
            path: "/users/:id",
            evidence: [],
            confidence: "observed",
          },
        ],
        endpointMatrix: [{ endpoint: "GET /users/:id" }],
      },
    };
    await fs.writeFile(reportPath, `${JSON.stringify(legacySafe)}\n`, "utf8");
    const compatible = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(compatible.operations.map(({ method, path: apiPath }) => ({ method, path: apiPath })), [
      { method: "GET", path: "/users/{id}" },
    ]);
    assert.equal(compatible.operations[0].parameters[0].name, "id");
    assert.equal(JSON.stringify(compatible).includes(tempRoot), false);

    await fs.writeFile(
      reportPath,
      `${JSON.stringify({ ...legacySafe, schemaVersion: "999.0.0" })}\n`,
      "utf8",
    );
    const futureVersion = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(futureVersion.operations, []);
    assert.match(futureVersion.gaps[0].evidence.join("\n"), /schemaVersion: versão não suportada/);

    const ambiguousRule = {
      schemaVersion: "1.0.0",
      contract: {
        endpoints: ["GET /users", "GET /users/:id"],
        rules: [{ id: "usuario-existe", operation: "GET", status: 404 }],
        permissions: [],
      },
      coverage: {
        coverageByEndpoint: [
          { method: "GET", path: "/users", evidence: [], confidence: "observed" },
          { method: "GET", path: "/users/{id}", evidence: [], confidence: "observed" },
        ],
      },
    };
    await fs.writeFile(reportPath, `${JSON.stringify(ambiguousRule)}\n`, "utf8");
    const ambiguous = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(ambiguous.operations, []);
    assert.match(ambiguous.gaps[0].evidence.join("\n"), /operation ambígua/);

    const nonNormalizedRule = {
      ...legacySafe,
      contract: {
        ...legacySafe.contract,
        rules: [{ id: "usuario-existe", operation: "get", endpoint: "/users/:id", status: 404 }],
      },
    };
    await fs.writeFile(reportPath, `${JSON.stringify(nonNormalizedRule)}\n`, "utf8");
    const nonNormalized = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(nonNormalized.operations, []);
    assert.match(nonNormalized.gaps[0].evidence.join("\n"), /operation ausente, inválida ou não normalizada/);

    const inconsistentMatrix = {
      ...legacySafe,
      coverage: {
        ...legacySafe.coverage,
        endpointMatrix: [{ endpoint: "GET /other/{id}" }],
      },
    };
    await fs.writeFile(reportPath, `${JSON.stringify(inconsistentMatrix)}\n`, "utf8");
    const inconsistent = await buildProfileFromQaApi({ projectRoot: tempRoot, api: "users" });
    assert.deepEqual(inconsistent.operations, []);
    assert.match(inconsistent.gaps[0].evidence.join("\n"), /endpointMatrix/);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("detecta bug contratual, limpa recurso e verifica ausencia", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  const create = profile.operations.find((item) => item.id === "create-user");
  const testCase = baselineCaseForOperation(create, "integration");
  testCase.body.name = 12345;
  testCase.expectation = "reject";
  testCase.mutation = { kind: "wrong-type", target: "$.name" };
  const result = await executeCase({
    profile,
    testCase,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  const findings = await analyzeCase(testCase, result.response, profile, projectRoot);
  assert(findings.some((item) => item.property === "negative_contract_acceptance"));
  const resource = extractResource(create, result.response);
  const cleanup = await cleanupCreatedResource({
    profile,
    createOperation: create,
    resource,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert.equal(cleanup.ok, true);
  assert.equal(cleanup.verify.status, 404);
  assert.equal(api.state.users.size, 0);
  await api.close();
});

test("workflow propaga id, testa DELETE repetido, continua e executa cleanup", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fuzz-ledger-"));
  const ledger = new CleanupLedger(path.join(temp, "ledger.json"), profile);
  await ledger.persist();
  const result = await executeWorkflow({
    profile,
    workflow: profile.workflows[0],
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
    ledger,
    analyze: (testCase, response) => analyzeCase(testCase, response, profile, projectRoot),
  });
  assert.equal(result.cases.length, 5);
  assert.equal(result.cases[1].response.status, 200);
  assert.equal(result.cases[2].response.status, 204);
  assert.equal(result.cases[3].stepId, "delete-again");
  assert.equal(result.cases[3].response.status, 404);
  assert(result.cases[3].findings.some((item) => item.property === "no_internal_leakage"));
  assert.equal(result.cases[4].stepId, "confirm-deleted");
  assert.equal(result.cases[4].response.status, 404);
  assert.equal(api.state.users.size, 0);
  assert.equal(ledger.value.entries[0].status, "cleaned");
  await api.close();
});

test("workflow aplica mutacao depois do binding e envia o valor realmente declarado", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  const workflow = profile.workflows[0];
  const getOperation = profile.operations.find((item) => item.id === "get-user");
  const mutation = buildOperationCases(getOperation, "binding-regression").find(
    (item) => item.mutation.kind === "negative",
  );
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fuzz-binding-"));
  const ledger = new CleanupLedger(path.join(temp, "ledger.json"), profile);
  await ledger.persist();
  const result = await executeWorkflow({
    profile,
    workflow,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
    ledger,
    analyze: (testCase, response) => analyzeCase(testCase, response, profile, projectRoot),
    caseOverrides: { read: mutation },
    stopAfterStep: "read",
  });
  const read = result.cases.find((item) => item.stepId === "read");
  assert.equal(read.testCase.mutation.change.before, 1);
  assert.equal(read.testCase.mutation.change.after, -1);
  assert.equal(read.requestPath, "/users/-1");
  assert.equal(declaredMutationApplied(read.testCase), true);
  assert.equal(api.state.users.size, 0);
  await api.close();
});

test("binding sem recurso bloqueia etapa dependente sem chamar rota vazia", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  const create = profile.operations.find((item) => item.id === "create-user");
  const invalidCreate = buildOperationCases(create, "missing-resource").find(
    (item) => item.mutation.kind === "missing-required",
  );
  invalidCreate.expectation = "robust";
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fuzz-unresolved-"));
  const ledger = new CleanupLedger(path.join(temp, "ledger.json"), profile);
  await ledger.persist();
  const result = await executeWorkflow({
    profile,
    workflow: profile.workflows[0],
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
    ledger,
    analyze: (testCase, response) => analyzeCase(testCase, response, profile, projectRoot),
    caseOverrides: { create: invalidCreate },
  });
  const blocked = result.cases.find((item) => item.stepId === "read");
  assert.equal(blocked.skipped, true);
  assert.equal(blocked.requestPath, undefined);
  assert(blocked.findings.some((item) => item.property === "workflow_binding_unresolved"));
  assert.equal(api.state.users.size, 0);
  await api.close();
});

test("bindings podem ser resolvidos e a mutacao reaplicada sem perder rastreabilidade", async () => {
  const profile = await example("crud-stateful.profile.json");
  const getOperation = profile.operations.find((item) => item.id === "get-user");
  const mutation = buildOperationCases(getOperation, "binding-unit").find(
    (item) => item.mutation.kind === "negative",
  );
  const step = profile.workflows[0].steps.find((item) => item.id === "read");
  const resolved = resolveBindings(mutation, step.bindings, {
    steps: { create: { response: { body: { id: 42 } } } },
  });
  const effective = applyDeclaredMutation(resolved.testCase);
  assert.deepEqual(resolved.unresolved, []);
  assert.equal(effective.mutation.change.before, 42);
  assert.equal(effective.params.path.id, -1);
});

test("oracle aponta status inesperado em etapa de workflow", async () => {
  const profile = await example("crud-stateful.profile.json");
  const operation = profile.operations.find((item) => item.id === "delete-user");
  const testCase = baselineCaseForOperation(operation, "expected-status");
  testCase.expectation = "reject";
  testCase.expectedStatuses = [404];
  const findings = await analyzeCase(
    testCase,
    {
      status: 409,
      contentType: "application/json",
      headers: {},
      rawText: '{"error":"conflict"}',
      body: { error: "conflict" },
    },
    profile,
    projectRoot,
  );
  assert(findings.some((item) => item.property === "workflow_expected_status"));
});

test("oracle aponta status fora do contrato confirmado da operacao", async () => {
  const operation = {
    id: "create-confirmed",
    method: "POST",
    path: "/confirmed",
    confidence: "confirmed",
    evidence: [],
    parameters: [],
    responses: { 201: { confidence: "confirmed" } },
    effects: { kind: "none" },
  };
  const testCase = {
    ...baselineCaseForOperation(operation, "status-contract"),
    operation,
  };
  const findings = await analyzeCase(
    testCase,
    {
      status: 200,
      headers: {},
      contentType: "application/json",
      body: {},
      rawText: "{}",
      networkError: null,
    },
    { defaults: { leakagePatterns: [] } },
    projectRoot,
  );
  assert(findings.some((item) => item.property === "response_status_conformance"));
});

test("workflow de configuracao restaura valor original em etapa finally", async () => {
  const api = await startMockApi();
  const profile = await example("config-restore.profile.json");
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "qa-fuzz-config-ledger-"));
  const ledger = new CleanupLedger(path.join(temp, "ledger.json"), profile);
  await ledger.persist();
  const result = await executeWorkflow({
    profile,
    workflow: profile.workflows[0],
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
    ledger,
    analyze: (testCase, response) => analyzeCase(testCase, response, profile, projectRoot),
  });
  assert.equal(result.cases.at(-1).phase, "finally");
  assert.equal(api.state.config.enabled, false);
  await api.close();
});

test("redacao recursiva remove segredos de headers, query e body", () => {
  const redacted = redactValue(
    {
      headers: { Authorization: "Bearer secret", "X-Trace": "ok" },
      body: { password: "secret", nested: { apiKey: "secret", name: "safe" } },
    },
    ["authorization", "password", "api[-_]?key"],
  );
  assert.equal(redacted.headers.Authorization, "<omitido>");
  assert.equal(redacted.body.password, "<omitido>");
  assert.equal(redacted.body.nested.apiKey, "<omitido>");
  assert.equal(redacted.body.nested.name, "safe");
});

test("relatorio HTML isola o cURL sensivel e bloqueia injecao de script", () => {
  const profile = {
    defaults: { redactionPatterns: ["authorization", "password", "token"] },
  };
  const response = reportResponse(
    {
      status: 400,
      contentType: "application/json",
      headers: { "content-type": "application/json", token: "response-secret" },
      body: { error: "<script>alert('xss')</script>", password: "body-secret" },
      durationMs: 12,
    },
    profile,
  );
  const report = {
    api: "users",
    mode: "smoke",
    environment: "local",
    seed: "html",
    generatedAt: "2026-01-15T00:00:00.000Z",
    summary: { cases: 1, findings: 1, cleanupFailures: 0 },
    coverage: { executedOperations: 1, discoveredOperations: 1 },
    findings: [
      {
        id: "F001",
        caseId: "case-html-1",
        severity: "critical",
        classification: "probable-bug",
        classificationLabel: "Bug provável",
        classificationReason: "Vazamento interno.",
        property: "no_internal_leakage",
        caseTitle: "POST /users",
        message: "Possível vazamento.",
        request: {
          method: "POST",
          path: "/users",
          headers: { Authorization: "<omitido>", "Content-Type": "application/json" },
          body: { name: "sent-body" },
        },
        response,
        replayCommand: "npm run qa:fuzz -- users replay F001",
      },
    ],
    cases: [
      {
        status: "finding",
        title: "POST /users",
        request: { body: { name: "sent-body" } },
        response,
      },
    ],
  };
  const html = htmlReport(report, {
    baseUrl: "http://localhost:3100",
    sensitiveRequests: {
      "case-html-1": {
        method: "POST",
        path: "/users",
        headers: {
          Authorization: "Bearer html-secret",
          "Content-Type": "application/json",
        },
        body: { name: "sent-body" },
      },
    },
  });
  assert.match(html, /sent-body/);
  assert.match(html, /O que aconteceu/);
  assert.match(html, /Copiar cURL/);
  assert.match(html, /Bearer html-secret/);
  assert.match(html, /http:\/\/localhost:3100\/users/);
  assert.match(html, /&lt;script&gt;alert/);
  assert.doesNotMatch(html, /<script>alert\('xss'\)<\/script>/);
  assert.doesNotMatch(html, /body-secret|response-secret/);
});

test("narrativa leiga explica campo original, valor enviado e resultado", () => {
  const narrative = plainLanguageForFinding({
    property: "negative_contract_acceptance",
    classificationLabel: "Bug provável",
    message: "Violação confirmada foi aceita.",
    request: {
      method: "POST",
      path: "/mensagens",
      body: { titulo: 12345 },
    },
    response: {
      status: 200,
      body: { titulo: "12345" },
    },
    mutation: {
      kind: "wrong-type",
      change: {
        location: "body",
        field: "titulo",
        before: "Título válido",
        after: 12345,
        afterPresent: true,
      },
    },
  });
  assert.match(narrative.steps[1].text, /"Título válido" \(texto\).*12345 \(número\)/);
  assert.match(narrative.steps[2].text, /HTTP 200 \(sucesso\).*"12345" \(texto\)/);
  assert.match(narrative.verdict, /aceitou a alteração inválida/);
});

test("probe detecta persistencia parcial depois de resposta rejeitada", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  profile.operations.push({
    id: "find-user-by-name",
    method: "GET",
    path: "/users/by-name/{name}",
    confidence: "confirmed",
    evidence: [],
    auth: { required: false },
    responses: {},
    effects: { kind: "none" },
    parameters: [
      {
        name: "name",
        in: "path",
        required: true,
        schema: { type: "string" },
        example: "qa",
        confidence: "confirmed",
        evidence: [],
      },
    ],
  });
  const create = profile.operations.find((item) => item.id === "create-user");
  create.oracles = {
    rejectionPersistence: {
      operationId: "find-user-by-name",
      bindings: { "params.path.name": "$request.body#/name" },
      expectedStatuses: [404],
    },
  };
  const testCase = baselineCaseForOperation(create, "partial");
  testCase.body.name = "persist-then-reject";
  testCase.expectation = "reject";
  const executed = await executeCase({
    profile,
    testCase,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert.equal(executed.response.status, 400);
  const result = await runConfiguredStateOracles({
    profile,
    testCase,
    response: executed.response,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert(result.findings.some((item) => item.property === "partial_persistence"));
  assert.equal(result.cleanupCandidates[0].resource.id, 1);
  await api.close();
});

test("probe de persistencia ignora binding vazio que nao identifica recurso", async () => {
  const profile = await example("crud-stateful.profile.json");
  const create = profile.operations.find((item) => item.id === "create-user");
  profile.operations.push({
    id: "find-user-by-name",
    method: "GET",
    path: "/users/by-name/{name}",
    confidence: "confirmed",
    evidence: [],
    auth: { required: false },
    responses: {},
    effects: { kind: "none" },
    parameters: [
      {
        name: "name",
        in: "path",
        required: true,
        schema: { type: "string" },
        confidence: "confirmed",
        evidence: [],
      },
    ],
  });
  create.oracles = {
    rejectionPersistence: {
      operationId: "find-user-by-name",
      bindings: { "params.path.name": "$request.body#/name" },
      expectedStatuses: [404],
    },
  };
  const testCase = baselineCaseForOperation(create, "empty-probe");
  testCase.body.name = " ";
  testCase.expectation = "reject";
  const result = await runConfiguredStateOracles({
    profile,
    testCase,
    response: { status: 400, headers: {}, body: {} },
    baseUrl: "http://127.0.0.1:1",
    baseHeaders: {},
    timeoutMs: 10,
  });
  assert.match(result.probes[0].skipped, /probe-binding-unusable/);
  assert.equal(result.findings.length, 0);
});

test("probe com status que impede avaliar o body fica inconclusivo", () => {
  const spec = { expectedStatuses: [200], bodyPointer: "/content", expectEmpty: true };
  assert.equal(persistenceConclusion(spec, { status: 414, body: null }), "inconclusive");
  assert.equal(persistenceConclusion(spec, { status: 200, body: { content: [] } }), "absent");
  assert.equal(
    persistenceConclusion(spec, { status: 200, body: { content: [{ id: 1 }] } }),
    "present",
  );
});

test("probe detecta alteracao de estado mesmo quando auth negativa retorna 401", async () => {
  const api = await startMockApi();
  const base = await example("crud-stateful.profile.json");
  const find = {
    id: "find-user-by-name",
    method: "GET",
    path: "/users/by-name/{name}",
    confidence: "confirmed",
    evidence: [],
    auth: { required: false },
    responses: {},
    effects: { kind: "none" },
    parameters: [
      {
        name: "name",
        in: "path",
        required: true,
        schema: { type: "string" },
        example: "qa",
        confidence: "confirmed",
        evidence: [],
      },
    ],
  };
  const operation = {
    ...base.operations.find((item) => item.id === "create-user"),
    id: "secure-create-user",
    path: "/secure-users",
    auth: {
      required: true,
      header: "Authorization",
      valueFromEnv: "QA_FUZZ_AUTH_HEADER",
      evidence: [],
    },
    effects: { kind: "unknown" },
    oracles: {
      rejectionPersistence: {
        operationId: "find-user-by-name",
        bindings: { "params.path.name": "$request.body#/name" },
        expectedStatuses: [404],
      },
    },
  };
  const profile = { ...base, operations: [operation, find] };
  const testCase = baselineCaseForOperation(operation, "auth-state");
  testCase.body.name = "auth-side-effect";
  testCase.expectation = "reject-auth";
  testCase.omitAuth = true;
  const executed = await executeCase({
    profile,
    testCase,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert.equal(executed.response.status, 401);
  const result = await runConfiguredStateOracles({
    profile,
    testCase,
    response: executed.response,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert(
    result.findings.some(
      (item) => item.property === "unauthorized_state_change" && item.severity === "critical",
    ),
  );
  await api.close();
});

test("probe confirma mass assignment por leitura posterior", async () => {
  const api = await startMockApi();
  const profile = await example("crud-stateful.profile.json");
  const create = profile.operations.find((item) => item.id === "create-user");
  create.oracles = {
    massAssignment: {
      protectedFields: ["admin"],
      readOperationId: "get-user",
      bindings: { "params.path.id": "$resource.id" },
    },
  };
  const testCase = buildOperationCases(create, "mass").find(
    (item) => item.mutation.kind === "unknown-fields",
  );
  const executed = await executeCase({
    profile,
    testCase,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  const result = await runConfiguredStateOracles({
    profile,
    testCase,
    response: executed.response,
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert(
    result.findings.some(
      (item) => item.property === "mass_assignment_persisted" && item.field === "admin",
    ),
  );
  const cleanup = await cleanupCreatedResource({
    profile,
    createOperation: create,
    resource: extractResource(create, executed.response),
    baseUrl: api.baseUrl,
    baseHeaders: {},
    timeoutMs: 2000,
  });
  assert.equal(cleanup.ok, true);
  await api.close();
});

test("CLI principal executa profile, gera report e nao deixa recurso", async (t) => {
  const api = await startMockApi();
  t.after(() => api.close());
  const result = await runNode(
    [
      path.join(projectRoot, ".agents", "skills", "qa-api-fuzz", "scripts", "qa-fuzz.mjs"),
      "--profile",
      ".agents/skills/qa-api-fuzz/examples/crud-stateful.profile.json",
      "--base-url",
      api.baseUrl,
      "--max-cases",
      "5",
    ],
    { env: { QA_FUZZ_AUTH_HEADER: "Authorization: Bearer report-secret" } },
  );
  assert.equal(result.code, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /QA fuzz concluido/);
  assert.equal(api.state.users.size, 0);
  const reportPath = path.join(
    projectRoot,
    ".agents",
    "state",
    "qa-api-fuzz",
    "reports",
    "users-example",
    "fuzz-report.json",
  );
  const reportText = await fs.readFile(reportPath, "utf8");
  const report = JSON.parse(reportText);
  assert.equal(report.summary.cases, 5);
  assert.equal(report.summary.cleanupFailures, 0);
  assert.equal(report.coverage.discoveredOperations, 3);
  assert.equal(report.outputs.html.endsWith("fuzz-report.html"), true);
  const html = await fs.readFile(path.join(projectRoot, report.outputs.html), "utf8");
  assert.match(html, />Achados<\/button>/);
  assert.match(html, />Cobertura<\/button>/);
  assert.match(html, />Execução<\/button>/);
  assert.match(html, /Authorization: Bearer report-secret/);
  assert.doesNotMatch(reportText, /Bearer report-secret/);
  const markdown = await fs.readFile(
    path.join(projectRoot, report.outputs.markdown),
    "utf8",
  );
  assert.doesNotMatch(markdown, /Bearer report-secret/);
});

test("CLI stateful executa variantes sem deixar recursos orfaos", async (t) => {
  const api = await startMockApi();
  t.after(() => api.close());
  const result = await runNode([
    path.join(projectRoot, ".agents", "skills", "qa-api-fuzz", "scripts", "qa-fuzz.mjs"),
    "--profile",
    ".agents/skills/qa-api-fuzz/examples/crud-stateful.profile.json",
    "--base-url",
    api.baseUrl,
    "--mode",
    "stateful",
    "--max-cases",
    "20",
  ]);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  const report = JSON.parse(
    await fs.readFile(
      path.join(
        projectRoot,
        ".agents",
        "state",
        "qa-api-fuzz",
        "reports",
        "users-example",
        "fuzz-report.json",
      ),
      "utf8",
    ),
  );
  assert.equal(report.mode, "stateful");
  assert(report.cases.some((item) => item.mutation?.kind !== "baseline"));
  assert.equal(new Set(report.cases.map((item) => item.id)).size, report.cases.length);
  const mutatedOperations = new Set(
    report.cases
      .filter((item) => item.mutation?.kind !== "baseline")
      .map((item) => item.operationId),
  );
  assert(mutatedOperations.has("create-user"));
  assert(mutatedOperations.has("get-user"));
  assert(mutatedOperations.has("delete-user"));
  assert.equal(api.state.users.size, 0);
});

test("modo full combina casos diretos e variantes de workflow", async (t) => {
  const api = await startMockApi();
  t.after(() => api.close());
  const result = await runNode([
    path.join(projectRoot, ".agents", "skills", "qa-api-fuzz", "scripts", "qa-fuzz.mjs"),
    "--profile",
    ".agents/skills/qa-api-fuzz/examples/crud-stateful.profile.json",
    "--base-url",
    api.baseUrl,
    "--mode",
    "full",
    "--max-cases",
    "30",
  ]);
  assert.equal(result.code, 0, result.stderr || result.stdout);
  const report = JSON.parse(
    await fs.readFile(
      path.join(
        projectRoot,
        ".agents",
        "state",
        "qa-api-fuzz",
        "reports",
        "users-example",
        "fuzz-report.json",
      ),
      "utf8",
    ),
  );
  assert.equal(report.mode, "full");
  assert(report.cases.some((item) => !item.workflowId));
  assert(report.cases.some((item) => item.workflowId));
  assert.equal(report.coverage.executedOperations, profileOperationCount(report));
  assert.equal(api.state.users.size, 0);
});

test("CLI publica usa um unico comando para smoke, full e replay", async () => {
  const cli = path.join(
    projectRoot,
    ".agents",
    "skills",
    "qa-api-fuzz",
    "scripts",
    "qa-fuzz-cli.mjs",
  );
  const help = await runNode([cli, "help"]);
  assert.equal(help.code, 0, help.stderr || help.stdout);
  assert.match(help.stdout, /<api> full/);
  assert.match(help.stdout, /<api> replay F001/);
  const dryRun = await runNode([cli, "mensagem-rapida", "plan", "--max-cases", "2"]);
  assert.equal(dryRun.code, 0, dryRun.stderr || dryRun.stdout);
  assert.match(dryRun.stdout, /QA fuzz dry-run: mensagem-rapida/);
});

test("replay stateful recria lifecycle e reproduz finding com nova massa", async (t) => {
  const api = await startMockApi();
  t.after(() => api.close());
  const engine = path.join(
    projectRoot,
    ".agents",
    "skills",
    "qa-api-fuzz",
    "scripts",
    "qa-fuzz.mjs",
  );
  const run = await runNode([
    engine,
    "--profile",
    ".agents/skills/qa-api-fuzz/examples/crud-stateful.profile.json",
    "--base-url",
    api.baseUrl,
    "--mode",
    "stateful",
    "--max-cases",
    "5",
  ]);
  assert.equal(run.code, 0, run.stderr || run.stdout);
  const reportPath = path.join(
    projectRoot,
    ".agents",
    "state",
    "qa-api-fuzz",
    "reports",
    "users-example",
    "fuzz-report.json",
  );
  const report = JSON.parse(await fs.readFile(reportPath, "utf8"));
  const finding = report.findings.find((item) => item.property === "no_internal_leakage");
  assert(finding);
  const replay = await runNode([
    path.join(projectRoot, ".agents", "skills", "qa-api-fuzz", "scripts", "qa-fuzz-cli.mjs"),
    "users-example",
    "replay",
    finding.id,
    "--base-url",
    api.baseUrl,
  ]);
  assert.equal(replay.code, 0, replay.stderr || replay.stdout);
  assert.match(replay.stdout, /reproduced=true/);
  assert.equal(api.state.users.size, 0);
});

function profileOperationCount(report) {
  return report.coverage.discoveredOperations;
}
