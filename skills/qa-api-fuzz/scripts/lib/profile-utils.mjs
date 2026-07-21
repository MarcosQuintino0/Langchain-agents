import path from "node:path";
import { collectFiles, exists, pointerGet, readJson, toPosix } from "./common.mjs";
import {
  DEFAULT_LEAKAGE_PATTERNS,
  DEFAULT_REDACTION_PATTERNS,
  PROFILE_KIND,
  PROFILE_VERSION,
  inferEnvironment,
  isLocalBaseUrl,
  makeEvidence,
} from "./profile-contract.mjs";

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
const QA_API_HTTP_METHODS = new Set([...HTTP_METHODS].map((method) => method.toUpperCase()));
const QA_API_PLACEHOLDER = /__CONFIRMAR_[A-Z0-9_]+__/;
const QA_API_REPORT_VERSIONS = new Set(["1.0.0", "2.0.0"]);

function normalizeQaApiPath(apiPath) {
  return String(apiPath || "").replace(/:([A-Za-z_][A-Za-z0-9_]*)\b/g, "{$1}");
}

function qaApiReportProblems(report) {
  if (!report || typeof report !== "object" || Array.isArray(report)) {
    return ["report: raiz deve ser um objeto JSON"];
  }
  const problems = [];
  if (report.schemaVersion !== undefined && !QA_API_REPORT_VERSIONS.has(report.schemaVersion)) {
    problems.push(`schemaVersion: versão não suportada (${String(report.schemaVersion)})`);
  }
  const validateEndpoint = (method, apiPath, source) => {
    const rawMethod = String(method || "");
    const normalizedPath = normalizeQaApiPath(apiPath);
    let valid = true;
    if (!QA_API_HTTP_METHODS.has(rawMethod) || rawMethod !== rawMethod.toUpperCase()) {
      problems.push(`${source}: método inválido ou não normalizado`);
      valid = false;
    }
    if (!normalizedPath.startsWith("/") || /\s/.test(normalizedPath)) {
      problems.push(`${source}: path deve começar com / e não conter espaços`);
      valid = false;
    }
    if (QA_API_PLACEHOLDER.test(`${rawMethod} ${normalizedPath}`)) {
      problems.push(`${source}: placeholder não resolvido`);
      valid = false;
    }
    return valid ? { method: rawMethod, path: normalizedPath, key: `${rawMethod} ${normalizedPath}` } : null;
  };
  const requireSameEndpoints = (actual, expected, source) => {
    const actualKeys = actual.map((endpoint) => endpoint.key);
    const expectedKeys = expected.map((endpoint) => endpoint.key);
    if (new Set(actualKeys).size !== actualKeys.length) problems.push(`${source}: endpoint duplicado`);
    if (
      actualKeys.length !== expectedKeys.length ||
      [...actualKeys].sort().some((key, index) => key !== [...expectedKeys].sort()[index])
    ) {
      problems.push(`${source}: endpoints divergem de contract.endpoints`);
    }
  };

  const contractDocument = report.contract && typeof report.contract === "object" && !Array.isArray(report.contract)
    ? report.contract
    : {};
  if (contractDocument !== report.contract) problems.push("contract: deve ser um objeto");
  const contractEndpoints = [];
  const rawContractEndpoints = contractDocument.endpoints;
  if (!Array.isArray(rawContractEndpoints) || rawContractEndpoints.length === 0) {
    problems.push("contract.endpoints: lista ausente ou vazia");
  }
  for (const [index, raw] of (rawContractEndpoints || []).entries()) {
    const endpoint = parseEndpoint(raw);
    if (!endpoint) problems.push(`contract.endpoints[${index}]: formato inválido`);
    else {
      const validated = validateEndpoint(endpoint.method, endpoint.path, `contract.endpoints[${index}]`);
      if (validated) contractEndpoints.push(validated);
    }
  }
  if (new Set(contractEndpoints.map((endpoint) => endpoint.key)).size !== contractEndpoints.length) {
    problems.push("contract.endpoints: endpoint duplicado");
  }

  const coverageDocument = report.coverage && typeof report.coverage === "object" && !Array.isArray(report.coverage)
    ? report.coverage
    : {};
  if (report.coverage !== undefined && coverageDocument !== report.coverage) {
    problems.push("coverage: deve ser um objeto");
  }
  const coveragePresent = Object.hasOwn(coverageDocument, "coverageByEndpoint");
  const coverageEndpoints = [];
  if (coveragePresent && !Array.isArray(coverageDocument.coverageByEndpoint)) {
    problems.push("coverage.coverageByEndpoint: deve ser uma lista");
  }
  for (const [index, endpoint] of (Array.isArray(coverageDocument.coverageByEndpoint)
    ? coverageDocument.coverageByEndpoint
    : []).entries()) {
    const source = `coverage.coverageByEndpoint[${index}]`;
    const validated = validateEndpoint(endpoint?.method, endpoint?.path, source);
    if (validated) {
      coverageEndpoints.push(validated);
      if (endpoint?.endpoint !== undefined) {
        const endpointLabel = parseEndpoint(endpoint.endpoint);
        if (!endpointLabel || `${endpointLabel.method} ${endpointLabel.path}` !== validated.key) {
          problems.push(`${source}: campo endpoint diverge de method/path`);
        }
      }
    }
  }
  if (coveragePresent) requireSameEndpoints(coverageEndpoints, contractEndpoints, "coverage.coverageByEndpoint");

  const matrixPresent = Object.hasOwn(coverageDocument, "endpointMatrix");
  const matrixEndpoints = [];
  if (matrixPresent && !Array.isArray(coverageDocument.endpointMatrix)) {
    problems.push("coverage.endpointMatrix: deve ser uma lista");
  }
  for (const [index, item] of (Array.isArray(coverageDocument.endpointMatrix)
    ? coverageDocument.endpointMatrix
    : []).entries()) {
    const source = `coverage.endpointMatrix[${index}]`;
    const parsed = item?.endpoint ? parseEndpoint(item.endpoint) : validateEndpoint(item?.method, item?.path, source);
    if (!parsed) {
      if (item?.endpoint) problems.push(`${source}: endpoint inválido`);
      continue;
    }
    const validated = item?.endpoint ? validateEndpoint(parsed.method, parsed.path, source) : parsed;
    if (validated) matrixEndpoints.push(validated);
  }
  if (matrixPresent) requireSameEndpoints(matrixEndpoints, contractEndpoints, "coverage.endpointMatrix");
  if (matrixPresent && coveragePresent) requireSameEndpoints(matrixEndpoints, coverageEndpoints, "coverage.endpointMatrix");

  const rawRules = contractDocument.rules;
  if (rawRules !== undefined && !Array.isArray(rawRules)) problems.push("contract.rules: deve ser uma lista");
  for (const [index, rule] of (Array.isArray(rawRules) ? rawRules : []).entries()) {
    const source = `contract.rules[${index}]`;
    if (QA_API_PLACEHOLDER.test(JSON.stringify(rule))) problems.push(`${source}: placeholder não resolvido`);
    const operation = String(rule?.operation || "");
    if (!QA_API_HTTP_METHODS.has(operation) || operation !== operation.toUpperCase()) {
      problems.push(`${source}: operation ausente, inválida ou não normalizada`);
      continue;
    }
    const candidates = contractEndpoints.filter((endpoint) => endpoint.method === operation);
    if (candidates.length === 0) problems.push(`${source}: operation não existe em contract.endpoints`);
    if (rule?.endpoint) {
      const normalizedRulePath = normalizeQaApiPath(rule.endpoint);
      if (!normalizedRulePath.startsWith("/")) problems.push(`${source}: endpoint deve começar com /`);
      else if (!candidates.some((endpoint) => endpoint.path === normalizedRulePath)) {
        problems.push(`${source}: endpoint não corresponde a contract.endpoints`);
      }
    } else if (candidates.length > 1) {
      problems.push(`${source}: endpoint obrigatório para operation ambígua`);
    }
  }
  return [...new Set(problems)];
}

export function emptyProfile({ api, baseUrl = "", environment = "unknown", source }) {
  return {
    profileVersion: PROFILE_VERSION,
    kind: PROFILE_KIND,
    api,
    review: { status: "draft" },
    source,
    target: {
      environment: environment === "unknown" ? inferEnvironment(baseUrl) : environment,
      baseUrlEnv: "QA_FUZZ_BASE_URL",
      allowedModes: ["smoke"],
      ...(isLocalBaseUrl(baseUrl) ? { baseUrl } : {}),
    },
    defaults: {
      contentType: "application/json",
      headers: {},
      leakagePatterns: DEFAULT_LEAKAGE_PATTERNS,
      redactionPatterns: DEFAULT_REDACTION_PATTERNS,
    },
    operations: [],
    workflows: [],
  };
}

export function sanitizeOperationId(value) {
  return String(value || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function parseEndpoint(value) {
  const match = /^\s*([A-Z]+)\s+(.+?)\s*$/.exec(String(value || ""));
  return match
    ? { method: match[1], path: normalizeQaApiPath(match[2]) }
    : null;
}

export function resolveRef(document, value, seen = new Set()) {
  if (!value || typeof value !== "object") return value;
  if (typeof value.$ref === "string" && value.$ref.startsWith("#/")) {
    if (seen.has(value.$ref)) return value;
    seen.add(value.$ref);
    return resolveRef(document, pointerGet(document, value.$ref.slice(1)), seen);
  }
  return value;
}

function normalizeSchema(document, schema, seen = new Set()) {
  if (!schema || typeof schema !== "object") return undefined;
  const ref = schema.$ref;
  if (ref && seen.has(ref)) return { type: "object", "x-recursive-ref": ref };
  const nextSeen = new Set(seen);
  if (ref) nextSeen.add(ref);
  const resolved = resolveRef(document, schema) || schema;
  const copy = { ...resolved };
  if (copy.nullable && typeof copy.type === "string") copy.type = [copy.type, "null"];
  if (copy.properties) {
    copy.properties = Object.fromEntries(
      Object.entries(copy.properties).map(([key, value]) => [
        key,
        normalizeSchema(document, value, nextSeen) || value,
      ]),
    );
  }
  if (copy.items) copy.items = normalizeSchema(document, copy.items, nextSeen) || copy.items;
  for (const keyword of ["allOf", "anyOf", "oneOf"]) {
    if (copy[keyword])
      copy[keyword] = copy[keyword].map(
        (item) => normalizeSchema(document, item, nextSeen) || item,
      );
  }
  delete copy.$ref;
  delete copy.nullable;
  return copy;
}

function firstContent(content = {}) {
  const entry =
    Object.entries(content).find(([key]) => key === "application/json") ||
    Object.entries(content).find(([key]) => key.includes("json")) ||
    Object.entries(content)[0];
  return entry ? { contentType: entry[0], value: entry[1] } : null;
}

function evidenceSchema(schema, evidence, confidence = "confirmed") {
  if (!schema || typeof schema !== "object") return schema;
  const next = {
    ...schema,
    "x-evidence": evidence.map((item) => item.ref),
    "x-confidence": confidence,
  };
  if (next.properties) {
    next.properties = Object.fromEntries(
      Object.entries(next.properties).map(([key, value]) => [
        key,
        evidenceSchema(value, evidence, confidence),
      ]),
    );
  }
  if (next.items) next.items = evidenceSchema(next.items, evidence, confidence);
  return next;
}

function normalizeParameter(document, parameter, sourceType, operationLabel) {
  const resolved = resolveRef(document, parameter) || parameter;
  const evidence = [
    makeEvidence({
      type: sourceType,
      ref: operationLabel,
      claim: `Parametro ${resolved.in}.${resolved.name}`,
      confidence: "confirmed",
    }),
  ];
  return {
    name: resolved.name,
    in: resolved.in,
    required: resolved.in === "path" ? true : Boolean(resolved.required),
    schema: normalizeSchema(document, resolved.schema || { type: resolved.type || "string" }) || {
      type: "string",
    },
    ...(resolved.example !== undefined ? { example: resolved.example } : {}),
    ...(resolved.examples
      ? { examples: Object.values(resolved.examples).map((item) => item?.value ?? item) }
      : {}),
    confidence: "confirmed",
    evidence,
  };
}

export function normalizeOpenApiDocument(
  document,
  { api, baseUrl = "", sourcePath = "", environment = "unknown" },
) {
  const isSwagger = document.swagger?.startsWith("2.");
  const sourceType = isSwagger ? "swagger" : "openapi";
  let discoveredBaseUrl = baseUrl || document.servers?.[0]?.url || "";
  if (isSwagger && !discoveredBaseUrl && document.host) {
    discoveredBaseUrl = `${document.schemes?.[0] || "http"}://${document.host}${document.basePath || ""}`;
  }
  const profile = emptyProfile({
    api,
    baseUrl: discoveredBaseUrl,
    environment,
    source: {
      type: sourceType,
      inputs: [
        {
          type: sourceType,
          path: sourcePath,
          version: document.openapi || document.swagger || "unknown",
        },
      ],
    },
  });

  for (const [apiPath, pathItem] of Object.entries(document.paths || {})) {
    for (const [methodLower, rawOperation] of Object.entries(pathItem)) {
      if (!HTTP_METHODS.has(methodLower)) continue;
      const operation = resolveRef(document, rawOperation) || rawOperation;
      const method = methodLower.toUpperCase();
      const operationRef = `${sourcePath || sourceType}#${method} ${apiPath}`;
      const evidence = [
        makeEvidence({
          type: sourceType,
          ref: operationRef,
          claim: `Operacao ${method} ${apiPath}`,
          confidence: "confirmed",
        }),
      ];
      const rawParameters = [...(pathItem.parameters || []), ...(operation.parameters || [])];
      const bodyParameter = rawParameters
        .map((item) => resolveRef(document, item) || item)
        .find((item) => item.in === "body");
      const parameters = rawParameters
        .map((item) => resolveRef(document, item) || item)
        .filter((item) => item.in !== "body")
        .map((item) => normalizeParameter(document, item, sourceType, operationRef));
      const requestContent = firstContent(operation.requestBody?.content || {});
      const requestSchema = normalizeSchema(
        document,
        isSwagger ? bodyParameter?.schema : requestContent?.value?.schema,
      );
      const responses = {};
      for (const [status, rawResponse] of Object.entries(operation.responses || {})) {
        const response = resolveRef(document, rawResponse) || rawResponse;
        const content = firstContent(response.content || {});
        const schema = normalizeSchema(
          document,
          isSwagger ? response.schema : content?.value?.schema,
        );
        responses[status] = {
          description: response.description || "",
          confidence: "confirmed",
          evidence,
          ...(content?.contentType ? { contentType: content.contentType } : {}),
          ...(schema ? { schema: evidenceSchema(schema, evidence) } : {}),
        };
      }
      const security = operation.security ?? document.security ?? [];
      profile.operations.push({
        id: sanitizeOperationId(operation.operationId || `${methodLower}-${apiPath}`),
        method,
        path: apiPath,
        summary: operation.summary || operation.description || "",
        confidence: "confirmed",
        evidence,
        auth: {
          required: Array.isArray(security) && security.length > 0,
          header: "Authorization",
          valueFromEnv: "QA_FUZZ_AUTH_HEADER",
          evidence: security?.length
            ? [
                makeEvidence({
                  type: sourceType,
                  ref: operationRef,
                  claim: "Security requirement",
                  confidence: "confirmed",
                }),
              ]
            : [],
        },
        parameters,
        ...(requestSchema
          ? {
              request: {
                contentType:
                  requestContent?.contentType ||
                  (isSwagger ? document.consumes?.[0] : "application/json") ||
                  "application/json",
                schema: evidenceSchema(requestSchema, evidence),
                examples: requestContent?.value?.examples
                  ? Object.values(requestContent.value.examples)
                  : [],
              },
            }
          : {}),
        responses,
        effects: { kind: ["GET", "HEAD", "OPTIONS"].includes(method) ? "none" : "unknown" },
      });
    }
  }
  return profile;
}

function inferTypeFromText(text) {
  const value = String(text || "").toLowerCase();
  if (/\{enum\}|\benum\b/.test(value)) return "string";
  if (/\{number\}|integer|inteiro|int\b|long\b|bigint/.test(value)) return "number";
  if (/boolean|bool|ativo|flag/.test(value)) return "boolean";
  if (/array|lista|list\W|colecao/.test(value)) return "array";
  return "string";
}

function fieldSchema(field, sourceFile, { required = false } = {}) {
  const raw = `${field.details || ""} ${field.raw || ""}`;
  const attributes = field.attributes || {};
  const schema = {
    type: attributes.type || attributes.tipo || inferTypeFromText(raw),
    "x-evidence": [`${sourceFile || "qa-api"} @campo ${field.name}`],
    "x-confidence": "observed",
  };
  const enumValues = attributes.values || attributes.enum;
  if (enumValues)
    schema.enum = String(enumValues)
      .split(/[|,]/)
      .map((item) => item.trim())
      .filter(Boolean);
  if (/email/i.test(raw) || attributes.format === "email") schema.format = "email";
  if (attributes.minLength || attributes.minlength)
    schema.minLength = Number(attributes.minLength || attributes.minlength);
  if (attributes.maxLength || attributes.maxlength)
    schema.maxLength = Number(attributes.maxLength || attributes.maxlength);
  if (attributes.minimum || attributes.min)
    schema.minimum = Number(attributes.minimum || attributes.min);
  if (attributes.maximum || attributes.max)
    schema.maximum = Number(attributes.maximum || attributes.max);
  if (attributes.generated === "true" && !required) schema.readOnly = true;
  return schema;
}

function ruleApplies(rule, endpoint) {
  if (rule.endpoint)
    return (
      normalizeQaApiPath(rule.endpoint) === endpoint.path && (!rule.operation || rule.operation === endpoint.method)
    );
  return !rule.operation || rule.operation === endpoint.method;
}

function requestSchemaForEndpoint(report, endpoint) {
  if (!["POST", "PUT", "PATCH"].includes(endpoint.method)) return undefined;
  const fields = report.contract?.fields || [];
  if (!fields.length) return undefined;
  const rules = (report.contract?.rules || []).filter((rule) => ruleApplies(rule, endpoint));
  const requiredByRule = new Set(
    rules.filter((rule) => rule.condition === "missing" && rule.field).map((rule) => rule.field),
  );
  const required = fields
    .filter(
      (field) =>
        field.attributes?.required === "true" ||
        field.attributes?.obrigatorio === "true" ||
        requiredByRule.has(field.name),
    )
    .filter((field) => !(endpoint.method === "POST" && field.attributes?.generated === "true"))
    .map((field) => field.name);
  const requiredSet = new Set(required);
  const properties = Object.fromEntries(
    fields.map((field) => [
      field.name,
      fieldSchema(field, report.contract?.sourceFile, { required: requiredSet.has(field.name) }),
    ]),
  );
  return {
    type: "object",
    additionalProperties: false,
    required,
    properties,
    "x-evidence": [`qa-api contract ${report.contract?.sourceFile || ""}`],
    "x-confidence": "observed",
    "x-review-required": true,
  };
}

async function findExactSchemaReference(projectRoot, schemaName) {
  const root = path.join(projectRoot, "cypress", "fixtures", "schemas");
  const candidate = path.join(root, `${schemaName}.schema.json`);
  if (await exists(candidate)) return toPosix(path.relative(projectRoot, candidate));
  return "";
}

export async function buildProfileFromQaApi({
  projectRoot,
  api,
  baseUrl = "",
  environment = "unknown",
}) {
  const reportPath = path.join(
    projectRoot,
    ".agents",
    "state",
    "qa-api",
    "reports",
    api,
    "coverage.json",
  );
  const reportLogicalPath = toPosix(path.relative(projectRoot, reportPath));
  const reportExists = await exists(reportPath);
  const profile = emptyProfile({
    api,
    baseUrl,
    environment,
    source: {
      type: reportExists ? "qa-api" : "empty",
      inputs: reportExists
        ? [
            {
              type: "qa-api",
              path: reportLogicalPath,
              note: "Scaffold; revisar no backend real.",
            },
          ]
        : [],
    },
  });
  if (!reportExists) {
    profile.gaps = [
      {
        code: "qa-api-coverage-missing",
        message: "coverage.json ausente; IA deve usar Graphify/backend real.",
      },
    ];
    return profile;
  }

  const report = await readJson(reportPath);
  const reportProblems = qaApiReportProblems(report);
  if (report?.valid === false || report?.consumable === false || reportProblems.length) {
    const violationCodes = [
      ...new Set(
        (Array.isArray(report?.violations) ? report.violations : [])
          .map((item) => String(item?.code || "").trim())
          .filter(Boolean),
      ),
    ].sort();
    profile.gaps = [
      {
        code: "qa-api-coverage-invalid",
        message:
          "coverage.json da qa-api está marcado como não consumível; corrija as violações e gere o relatório novamente.",
        ...((violationCodes.length || reportProblems.length)
          ? { evidence: [...violationCodes.map((code) => `violation:${code}`), ...reportProblems] }
          : {}),
      },
    ];
    return profile;
  }
  const matrix = report.coverage?.coverageByEndpoint || [];
  const endpoints = matrix.length
    ? matrix.map((item) => ({
        method: item.method,
        path: String(item.path || "").replace(/:([A-Za-z_][A-Za-z0-9_]*)\b/g, "{$1}"),
        evidence: item.evidence || [],
        confidence: item.confidence,
      }))
    : (report.contract?.endpoints || []).map(parseEndpoint).filter(Boolean);
  const authRequired = (report.contract?.permissions || []).some((item) =>
    /authentication=required/i.test(item.raw || item.description || ""),
  );
  const objectSchema = await findExactSchemaReference(projectRoot, api);
  const listSchema = await findExactSchemaReference(projectRoot, `${api}-lista`);
  const validationErrorSchema = await findExactSchemaReference(projectRoot, "erro-validacao");
  const businessErrorSchema = await findExactSchemaReference(projectRoot, "erro");

  for (const endpoint of endpoints) {
    const ref = `qa-api:${report.contract?.sourceFile || reportLogicalPath}#${endpoint.method} ${endpoint.path}`;
    const evidence = [
      makeEvidence({
        type: "qa-api",
        ref,
        claim: `Operacao ${endpoint.method} ${endpoint.path}`,
        confidence: "observed",
      }),
    ];
    const requestSchema = requestSchemaForEndpoint(report, endpoint);
    const endpointRules = (report.contract?.rules || []).filter((rule) =>
      ruleApplies(rule, endpoint),
    );
    const successSchema = /listar|list|search|buscar/i.test(endpoint.path)
      ? listSchema || objectSchema
      : objectSchema;
    const responses = {};
    if (successSchema) {
      responses["2XX"] = {
        schemaRef: successSchema,
        confidence: "observed",
        evidence,
      };
    }
    for (const status of new Set(
      endpointRules.map((rule) => Number(rule.status)).filter(Boolean),
    )) {
      const schemaRef =
        status === 400 ? validationErrorSchema || businessErrorSchema : businessErrorSchema;
      responses[String(status)] = {
        ...(schemaRef ? { schemaRef } : {}),
        confidence: "observed",
        evidence,
      };
    }
    const pathParameters = [...endpoint.path.matchAll(/\{([A-Za-z0-9_-]+)\}/g)].map((match) => ({
      name: match[1],
      in: "path",
      required: true,
      schema: {
        type: "string",
        "x-confidence": "inferred",
        "x-evidence": [`path template ${endpoint.path}`],
      },
      confidence: "inferred",
      evidence: [
        makeEvidence({
          type: "qa-api",
          ref,
          claim: `Path param ${match[1]}`,
          confidence: "inferred",
        }),
      ],
    }));
    profile.operations.push({
      id: sanitizeOperationId(`${endpoint.method}-${endpoint.path}`),
      method: endpoint.method,
      path: endpoint.path,
      confidence: "observed",
      evidence,
      auth: {
        required: authRequired ? true : "unknown",
        header: "Authorization",
        valueFromEnv: "QA_FUZZ_AUTH_HEADER",
        evidence: authRequired
          ? [
              makeEvidence({
                type: "qa-api",
                ref,
                claim: "Authentication required",
                confidence: "observed",
              }),
            ]
          : [],
      },
      parameters: pathParameters,
      ...(requestSchema
        ? { request: { contentType: "application/json", schema: requestSchema, examples: [] } }
        : {}),
      responses,
      effects: { kind: ["GET", "HEAD", "OPTIONS"].includes(endpoint.method) ? "none" : "unknown" },
    });
  }
  profile.gaps = (report.aiNextActions || report.coverage?.aiNextActions || []).map((item) => ({
    code: item.code || item.type || "qa-api-next-action",
    message: item.message,
    evidence: item.evidence,
  }));
  return profile;
}

export async function attachKnownArtifacts({ projectRoot, profile }) {
  const graphLock = path.join(projectRoot, ".agents", "state", "qa-api", "backend-graph.lock.json");
  const graphJson = path.join(
    projectRoot,
    ".agents",
    "state",
    "qa-api",
    "graphify-out",
    "graph.json",
  );
  const lock = (await exists(graphLock)) ? await readJson(graphLock) : null;
  profile.artifacts = {
    qaApiCoverage: profile.source?.inputs?.find((item) => item.type === "qa-api")?.path || "",
    backendGraphLock: lock ? toPosix(path.relative(projectRoot, graphLock)) : "",
    backendGraphCommit: lock?.backendCommit || "",
    graphifyVersion: lock?.graphifyVersion || "",
    graphJson: (await exists(graphJson)) ? toPosix(path.relative(projectRoot, graphJson)) : "",
  };
  const schemas = await collectFiles(
    path.join(projectRoot, "cypress", "fixtures", "schemas"),
    (file) => file.endsWith(".schema.json"),
  );
  profile.artifacts.schemas = schemas.map((file) => toPosix(path.relative(projectRoot, file)));
  return profile;
}
