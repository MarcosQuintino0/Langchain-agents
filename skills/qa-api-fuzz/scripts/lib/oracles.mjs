import { resolveSchemaReference, validateAgainstSchema } from "./schema-engine.mjs";

const SAFE_REJECTION = new Set([400, 401, 403, 404, 405, 409, 415, 422, 428, 429]);

function leakage(response, patterns = []) {
  const text = `${response.rawText || ""}\n${JSON.stringify(response.headers || {})}`;
  for (const pattern of patterns) {
    try {
      if (new RegExp(pattern, "i").test(text)) return pattern;
    } catch {
      // Pattern invalido pertence ao profile lint e nao deve derrubar a execucao.
    }
  }
  return null;
}

function finding(severity, property, message, extra = {}) {
  return { severity, property, message, ...extra };
}

function responseContract(operation, status) {
  const responses = operation.responses || {};
  return (
    responses[String(status)] ||
    responses[`${Math.floor(status / 100)}XX`] ||
    responses.default ||
    null
  );
}

function expectedContentTypes(contract, operation) {
  if (Array.isArray(contract?.contentTypes)) return contract.contentTypes;
  if (contract?.contentType) return [contract.contentType];
  if (contract?.schema || contract?.schemaRef) return ["application/json"];
  if (operation.request?.contentType && operation.method === "HEAD") return [];
  return [];
}

function checkMassAssignment(testCase, response) {
  if (
    testCase.mutation?.kind !== "unknown-fields" ||
    !(response.status >= 200 && response.status < 300)
  )
    return [];
  const protectedFields = testCase.operation.oracles?.massAssignment?.protectedFields || [];
  return protectedFields
    .filter((field) => response.body?.[field] === testCase.body?.[field])
    .map((field) =>
      finding(
        "high",
        "mass_assignment",
        `Campo protegido foi aceito/persistido na resposta: ${field}.`,
        { field },
      ),
    );
}

export async function analyzeCase(testCase, response, profile, projectRoot) {
  const findings = [];
  if (response.networkError) {
    findings.push(
      finding(
        response.networkError.timeout ? "critical" : "high",
        response.networkError.timeout ? "request_timeout" : "request_failure",
        response.networkError.message,
      ),
    );
    return findings;
  }
  if (response.status >= 500) {
    findings.push(
      finding(
        "critical",
        "not_a_server_error",
        "A API retornou 5xx para entrada controlavel pelo cliente.",
      ),
    );
  }
  const leaked = leakage(response, profile.defaults?.leakagePatterns || []);
  if (leaked)
    findings.push(
      finding("critical", "no_internal_leakage", `Possivel vazamento interno: ${leaked}.`),
    );

  if (testCase.expectation === "reject" && response.status >= 200 && response.status < 300) {
    findings.push(
      finding(
        "high",
        "negative_contract_acceptance",
        `Violacao confirmada foi aceita: ${testCase.mutation?.kind}.`,
      ),
    );
  }
  if (testCase.expectation === "accept" && !(response.status >= 200 && response.status < 300)) {
    findings.push(
      finding("high", "positive_contract_rejection", "Payload baseline valido nao foi aceito."),
    );
  }
  if (testCase.expectation === "reject-auth" && response.status >= 200 && response.status < 300) {
    findings.push(
      finding(
        "critical",
        "authentication_bypass",
        "Operacao autenticada aceitou credencial ausente ou invalida.",
      ),
    );
  }
  if (
    ["reject", "reject-auth"].includes(testCase.expectation) &&
    response.status > 0 &&
    response.status < 500 &&
    !(response.status >= 200 && response.status < 300) &&
    !SAFE_REJECTION.has(response.status)
  ) {
    findings.push(
      finding(
        "medium",
        "controlled_rejection_status",
        "Entrada invalida foi rejeitada com status pouco usual.",
      ),
    );
  }
  if (testCase.expectedStatuses?.length && !testCase.expectedStatuses.includes(response.status)) {
    findings.push(
      finding(
        "medium",
        "workflow_expected_status",
        `Etapa de workflow esperava HTTP ${testCase.expectedStatuses.join(" ou ")}, mas recebeu ${response.status}.`,
        { expectedStatuses: testCase.expectedStatuses, actualStatus: response.status },
      ),
    );
  }

  const contract = responseContract(testCase.operation, response.status);
  const declaredResponses = Object.entries(testCase.operation.responses || {}).filter(([key]) =>
    /^(default|[1-5](?:\d\d|XX))$/.test(key),
  );
  if (declaredResponses.length && !contract) {
    findings.push(
      finding(
        testCase.expectation === "accept" ? "high" : "medium",
        "response_status_conformance",
        `Status HTTP ${response.status} nao esta declarado para a operacao.`,
        {
          declaredStatuses: declaredResponses.map(([status]) => status),
          contractConfidence: declaredResponses.every(
            ([, value]) => value?.confidence === "confirmed",
          )
            ? "confirmed"
            : "observed",
        },
      ),
    );
  }
  const contentTypes = expectedContentTypes(contract, testCase.operation);
  if (
    response.status !== 204 &&
    response.rawText &&
    contentTypes.length &&
    !contentTypes.some((expected) =>
      response.contentType.toLowerCase().includes(expected.toLowerCase()),
    )
  ) {
    findings.push(
      finding(
        response.status >= 400 ? "medium" : "high",
        "content_type_conformance",
        `Content-Type divergente; esperado ${contentTypes.join(" ou ")}.`,
      ),
    );
  }

  const responseSchema = await resolveSchemaReference(projectRoot, contract || {});
  if (responseSchema && response.body !== null && response.body !== undefined) {
    const result = validateAgainstSchema(responseSchema, response.body);
    if (!result.valid) {
      findings.push(
        finding(
          response.status >= 500 ? "critical" : "medium",
          "response_schema_conformance",
          "Resposta diverge do schema conhecido.",
          {
            schemaErrors: result.errors.slice(0, 5),
          },
        ),
      );
    }
  }
  findings.push(...checkMassAssignment(testCase, response));
  return findings;
}

export function findingFingerprint(item) {
  const mutationSensitive = [
    "negative_contract_acceptance",
    "positive_contract_rejection",
    "mass_assignment",
    "mass_assignment_persisted",
  ].includes(item.property);
  return [
    item.property,
    item.operationId || "",
    item.response?.status || "",
    item.message || "",
    item.field || "",
    mutationSensitive ? item.mutation?.kind || "" : "",
    mutationSensitive ? item.mutation?.target || "" : "",
  ].join("|");
}

export function deduplicateFindings(findings) {
  const grouped = new Map();
  for (const item of findings) {
    const fingerprint = findingFingerprint(item);
    const occurrence = {
      caseId: item.caseId,
      caseTitle: item.caseTitle,
      requestPath: item.request?.path,
      mutation: item.mutation,
    };
    if (!grouped.has(fingerprint)) {
      grouped.set(fingerprint, { ...item, occurrences: 1, occurrenceExamples: [occurrence] });
      continue;
    }
    const current = grouped.get(fingerprint);
    current.occurrences += 1;
    if (current.occurrenceExamples.length < 10) current.occurrenceExamples.push(occurrence);
  }
  return [...grouped.values()];
}
