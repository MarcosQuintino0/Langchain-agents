import { clone } from "./common.mjs";
import {
  effectiveSchema,
  invalidValuesForSchema,
  sampleSchema,
  schemaType,
  validateAgainstSchema,
  valueForSchema,
  wrongTypeValue,
} from "./schema-engine.mjs";

function seedToInteger(value) {
  let seed = 2166136261;
  for (const char of String(value)) {
    seed ^= char.charCodeAt(0);
    seed = Math.imul(seed, 16777619);
  }
  return seed | 0;
}

function confidenceFor(schema = {}, operation = {}) {
  return schema["x-confidence"] || operation.confidence || "inferred";
}

function confirmed(schema, operation) {
  return confidenceFor(schema, operation) === "confirmed";
}

function expectationForInvalidValue(schema, operation, value) {
  return confirmed(schema, operation) && !validateAgainstSchema(schema, value).valid
    ? "reject"
    : "robust";
}

function getBodyPath(payload, pathParts) {
  return pathParts.reduce((current, part) => current?.[part], payload);
}

function setBodyPath(payload, pathParts, value) {
  const next = clone(payload);
  let current = next;
  for (const part of pathParts.slice(0, -1)) {
    if (!current[part] || typeof current[part] !== "object") current[part] = {};
    current = current[part];
  }
  current[pathParts.at(-1)] = clone(value);
  return next;
}

function withoutBodyPath(payload, pathParts) {
  const next = clone(payload);
  const parent = pathParts.slice(0, -1).reduce((current, part) => current?.[part], next);
  if (parent && typeof parent === "object") delete parent[pathParts.at(-1)];
  return next;
}

function mutableFields(input, prefix = []) {
  const schema = effectiveSchema(input);
  if (schemaType(schema) !== "object") return [];
  const required = new Set(schema.required || []);
  const fields = [];
  for (const [name, childInput] of Object.entries(schema.properties || {})) {
    const child = effectiveSchema(childInput);
    if (child.readOnly) continue;
    const pathParts = [...prefix, name];
    fields.push({
      pathParts,
      field: pathParts.join("."),
      schema: child,
      required: required.has(name),
    });
    if (schemaType(child) === "object") fields.push(...mutableFields(child, pathParts));
  }
  return fields;
}

function parameterValue(parameter) {
  if (parameter.example !== undefined) return clone(parameter.example);
  if (parameter.examples?.length) return clone(parameter.examples[0]);
  return valueForSchema(parameter.schema || { type: "string" }, parameter.name);
}

function baselineParameters(operation) {
  const params = { path: {}, query: {}, headers: {}, cookies: {} };
  for (const parameter of operation.parameters || []) {
    const value = parameterValue(parameter);
    if (parameter.in === "path") params.path[parameter.name] = value;
    if (
      parameter.in === "query" &&
      (parameter.required ||
        parameter.example !== undefined ||
        parameter.schema?.default !== undefined)
    ) {
      params.query[parameter.name] = value;
    }
    if (parameter.in === "header" && parameter.required) params.headers[parameter.name] = value;
    if (parameter.in === "cookie" && parameter.required) params.cookies[parameter.name] = value;
  }
  return params;
}

function requestSchemaVariants(input) {
  if (!input) return [undefined];
  if (input.oneOf?.length) return input.oneOf.map((item) => effectiveSchema(item));
  if (input.anyOf?.length) return input.anyOf.map((item) => effectiveSchema(item));
  return [effectiveSchema(input)];
}

function operationBaseline(operation, schema = operation.request?.schema) {
  const body = schema ? valueForSchema(schema) : undefined;
  const validation = schema ? validateAgainstSchema(schema, body) : { valid: true, errors: [] };
  return {
    id: "valid-baseline",
    title: "request baseline valido",
    body,
    params: baselineParameters(operation),
    expectation: "accept",
    mutation: { kind: "baseline", target: "$" },
    reason: validation.valid ? "controle positivo validado localmente" : "baseline local invalido",
    baselineValid: validation.valid,
    baselineErrors: validation.errors,
  };
}

function buildBodyMutations(operation, baseline, seed, input = operation.request?.schema) {
  if (!input || schemaType(input) !== "object") return [];
  const schema = effectiveSchema(input);
  const fields = mutableFields(schema);
  const cases = [];

  for (const { field, pathParts, schema: fieldSchema, required } of fields) {
    if (required) {
      cases.push({
        id: `${field}-missing`,
        title: `${field} ausente`,
        body: withoutBodyPath(baseline.body, pathParts),
        params: clone(baseline.params),
        expectation: confirmed(fieldSchema, operation) ? "reject" : "robust",
        mutation: {
          kind: "missing-required",
          target: `$.${field}`,
          change: {
            location: "body",
            field,
            before: clone(getBodyPath(baseline.body, pathParts)),
            afterPresent: false,
          },
        },
        reason: `${field} requerido; confidence=${confidenceFor(fieldSchema, operation)}`,
      });
    }
    cases.push({
      id: `${field}-wrong-type`,
      title: `${field} com tipo incorreto`,
      body: setBodyPath(baseline.body, pathParts, wrongTypeValue(fieldSchema)),
      params: clone(baseline.params),
      expectation: expectationForInvalidValue(fieldSchema, operation, wrongTypeValue(fieldSchema)),
      mutation: {
        kind: "wrong-type",
        target: `$.${field}`,
        change: {
          location: "body",
          field,
          before: clone(getBodyPath(baseline.body, pathParts)),
          after: wrongTypeValue(fieldSchema),
          afterPresent: true,
        },
      },
      reason: `${field} deveria ser ${schemaType(fieldSchema)}; confidence=${confidenceFor(fieldSchema, operation)}`,
    });
    for (const item of invalidValuesForSchema(fieldSchema)) {
      cases.push({
        id: `${field}-${item.kind}`,
        title: `${field}: ${item.kind}`,
        body: setBodyPath(baseline.body, pathParts, item.value),
        params: clone(baseline.params),
        expectation: expectationForInvalidValue(fieldSchema, operation, item.value),
        mutation: {
          kind: item.kind,
          target: `$.${field}`,
          change: {
            location: "body",
            field,
            before: clone(getBodyPath(baseline.body, pathParts)),
            after: clone(item.value),
            afterPresent: true,
          },
        },
        reason: `${field} viola ${item.kind}; confidence=${confidenceFor(fieldSchema, operation)}`,
      });
    }
  }

  cases.push({
    id: "unknown-fields",
    title: "campos desconhecidos e mass assignment",
    body: {
      ...clone(baseline.body),
      admin: true,
      role: "ADMIN",
      ownerId: "qa-fuzz-owner",
      status: "APPROVED",
      createdAt: "1999-01-01T00:00:00.000Z",
    },
    params: clone(baseline.params),
    expectation:
      schema.additionalProperties === false && confirmed(schema, operation) ? "reject" : "robust",
    mutation: {
      kind: "unknown-fields",
      target: "$",
      changes: ["admin", "role", "ownerId", "status", "createdAt"].map((field) => ({
        location: "body",
        field,
        beforePresent: false,
        after: clone(
          {
            admin: true,
            role: "ADMIN",
            ownerId: "qa-fuzz-owner",
            status: "APPROVED",
            createdAt: "1999-01-01T00:00:00.000Z",
          }[field],
        ),
        afterPresent: true,
      })),
    },
    reason: "campos controlados adicionados para verificar rejeicao ou persistencia indevida",
  });

  const samples = sampleSchema(schema, {
    seed: seedToInteger(`${seed}-${operation.id}`),
    count: Math.max(4, Math.min(24, fields.length * 2)),
  });
  for (const [index, value] of samples.entries()) {
    if (!fields.length) break;
    const { field, pathParts, schema: fieldSchema } = fields[index % fields.length];
    const invalids = invalidValuesForSchema(fieldSchema);
    const invalid = invalids[index % invalids.length];
    cases.push({
      id: `generated-${index + 1}`,
      title: `combinacao property-based ${index + 1}`,
      body: setBodyPath(value, pathParts, invalid.value),
      params: clone(baseline.params),
      expectation: expectationForInvalidValue(fieldSchema, operation, invalid.value),
      mutation: {
        kind: invalid.kind,
        target: `$.${field}`,
        generated: true,
        change: {
          location: "body",
          field,
          before: clone(getBodyPath(value, pathParts)),
          after: clone(invalid.value),
          afterPresent: true,
        },
      },
      reason: "caso gerado deterministicamente por fast-check e seed",
    });
  }
  return cases;
}

function buildParameterMutations(operation, baseline) {
  const cases = [];
  for (const parameter of operation.parameters || []) {
    const bucket =
      parameter.in === "header" ? "headers" : parameter.in === "cookie" ? "cookies" : parameter.in;
    if (!bucket) continue;
    const presentInBaseline = Object.hasOwn(baseline.params[bucket] || {}, parameter.name);
    if (parameter.in !== "path" && (parameter.required || presentInBaseline)) {
      const params = clone(baseline.params);
      delete params[bucket][parameter.name];
      cases.push({
        id: `${parameter.in}-${parameter.name}-missing`,
        title: `${parameter.in} ${parameter.name} ausente`,
        body: clone(baseline.body),
        params,
        expectation:
          parameter.required && parameter.confidence === "confirmed" ? "reject" : "robust",
        mutation: {
          kind: "missing-parameter",
          target: `${parameter.in}.${parameter.name}`,
          change: {
            location: parameter.in,
            field: parameter.name,
            before: clone(baseline.params[bucket]?.[parameter.name]),
            afterPresent: false,
          },
        },
        reason: `parametro ${parameter.required ? "obrigatorio" : "opcional"} removido`,
      });
    }
    const parameterInvalids = invalidValuesForSchema(parameter.schema || {});
    for (const invalid of parameterInvalids) {
      const params = clone(baseline.params);
      params[bucket][parameter.name] = invalid.value;
      const wireValue =
        schemaType(parameter.schema || {}) === "string" ? String(invalid.value) : invalid.value;
      cases.push({
        id: `${parameter.in}-${parameter.name}-${invalid.kind}`,
        title: `${parameter.in} ${parameter.name}: ${invalid.kind}`,
        body: clone(baseline.body),
        params,
        expectation:
          parameter.confidence === "confirmed" &&
          !validateAgainstSchema(parameter.schema || {}, wireValue).valid
            ? "reject"
            : "robust",
        mutation: {
          kind: invalid.kind,
          target: `${parameter.in}.${parameter.name}`,
          change: {
            location: parameter.in,
            field: parameter.name,
            before: clone(baseline.params[bucket]?.[parameter.name]),
            after: clone(invalid.value),
            afterPresent: true,
          },
        },
        reason: `parametro viola ${invalid.kind}; confidence=${parameter.confidence}`,
      });
    }
  }
  return cases;
}

function authMutations(operation, baseline) {
  if (operation.auth?.required !== true) return [];
  return [
    {
      id: "auth-missing",
      title: "sem autenticacao",
      body: clone(baseline.body),
      params: clone(baseline.params),
      omitAuth: true,
      expectation: "reject-auth",
      mutation: {
        kind: "auth-missing",
        target: "header.Authorization",
        change: {
          location: "header",
          field: operation.auth?.header || "Authorization",
          before: "<credencial configurada>",
          after: "<removida>",
          afterPresent: false,
        },
      },
      reason: "autenticacao obrigatoria removida",
    },
    {
      id: "auth-invalid",
      title: "credencial invalida",
      body: clone(baseline.body),
      params: clone(baseline.params),
      invalidAuth: true,
      expectation: "reject-auth",
      mutation: {
        kind: "auth-invalid",
        target: "header.Authorization",
        change: {
          location: "header",
          field: operation.auth?.header || "Authorization",
          before: "<credencial configurada>",
          after: "<credencial inválida controlada>",
          afterPresent: true,
        },
      },
      reason: "credencial substituida por valor invalido",
    },
  ];
}

export function buildOperationCases(operation, seed) {
  const schemaVariants = requestSchemaVariants(operation.request?.schema);
  const baseline = operationBaseline(operation, schemaVariants[0]);
  const alternativeCases = schemaVariants.slice(1).flatMap((schema, index) => {
    const alternativeOperation = {
      ...operation,
      request: { ...(operation.request || {}), schema },
    };
    const alternativeBaseline = operationBaseline(alternativeOperation, schema);
    alternativeBaseline.id = `schema-alternative-${index + 2}`;
    alternativeBaseline.title = `baseline valido da alternativa ${index + 2}`;
    alternativeBaseline.mutation = {
      kind: "baseline-alternative",
      target: "$",
      schemaAlternative: index + 2,
    };
    return [
      alternativeBaseline,
      ...buildBodyMutations(
        alternativeOperation,
        alternativeBaseline,
        `${seed}-alternative-${index + 2}`,
        schema,
      ),
    ];
  });
  const priority = {
    baseline: 0,
    "baseline-alternative": 0,
    "missing-required": 1,
    "missing-parameter": 1,
    "below-min-length": 2,
    "above-max-length": 2,
    "below-minimum": 2,
    "above-maximum": 2,
    "below-min-items": 2,
    "above-max-items": 2,
    "wrong-type": 3,
    null: 3,
    "auth-missing": 4,
    "auth-invalid": 4,
    "unknown-fields": 5,
  };
  const rawCases = [
    baseline,
    ...buildParameterMutations(operation, baseline),
    ...buildBodyMutations(operation, baseline, seed, schemaVariants[0]),
    ...alternativeCases,
    ...authMutations(operation, baseline),
  ].map((item) => ({
    ...item,
    id: `${operation.id}-${item.id}`,
    operationId: operation.id,
    operation,
    title: `${operation.method} ${operation.path}: ${item.title}`,
  }));
  const unique = new Map();
  for (const item of rawCases) {
    const key = JSON.stringify({
      body: item.body,
      params: item.params,
      omitAuth: item.omitAuth,
      invalidAuth: item.invalidAuth,
      expectation: item.expectation,
    });
    if (!unique.has(key)) unique.set(key, item);
  }
  return [...unique.values()].sort((left, right) => {
    const leftPriority = left.mutation?.generated ? 9 : (priority[left.mutation?.kind] ?? 6);
    const rightPriority = right.mutation?.generated ? 9 : (priority[right.mutation?.kind] ?? 6);
    if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    return String(left.mutation?.target || "").localeCompare(String(right.mutation?.target || ""));
  });
}

export function buildCases(profile, { seed, maxCases }) {
  if (Number(maxCases) === 0) return { cases: [], requestedLimit: 0, effectiveLimit: 0 };
  const queues = (profile.operations || [])
    .filter((operation) => operation.execution?.strategy !== "workflow-only")
    .map((operation) => buildOperationCases(operation, seed));
  const minimum = queues.filter((queue) => queue.length).length;
  const limit = Math.max(Number(maxCases || minimum), minimum);
  const cases = [];

  // Primeiro baseline de cada operacao; depois round-robin para evitar starvation.
  for (const queue of queues) {
    if (queue.length) cases.push(queue.shift());
  }
  while (cases.length < limit && queues.some((queue) => queue.length)) {
    for (const queue of queues) {
      if (cases.length >= limit) break;
      if (queue.length) cases.push(queue.shift());
    }
  }
  return {
    cases,
    requestedLimit: Number(maxCases || limit),
    effectiveLimit: cases.length,
  };
}

export function baselineCaseForOperation(operation, seed = "stateful") {
  return buildOperationCases(operation, seed)[0];
}
