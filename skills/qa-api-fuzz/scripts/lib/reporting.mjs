import { redactValue } from "./redaction.mjs";
import { htmlReportV2 } from "./reporting-html.mjs";

const PROBABLE_BUG_PROPERTIES = new Set([
  "not_a_server_error",
  "request_timeout",
  "no_internal_leakage",
  "authentication_bypass",
  "unauthorized_state_change",
  "partial_persistence",
  "mass_assignment",
  "mass_assignment_persisted",
  "cleanup_failed",
  "workflow_restore_failed",
]);

const CLASSIFICATION_LABELS = {
  "probable-bug": "Bug provável",
  suspect: "Suspeita",
  "profile-gap": "Problema do profile",
};

const PROFILE_GAP_PROPERTIES = new Set(["workflow_binding_unresolved", "mutation_not_applied"]);

function responseContract(operation, status) {
  const responses = operation?.responses || {};
  return (
    responses[String(status)] ||
    responses[`${Math.floor(Number(status || 0) / 100)}XX`] ||
    responses.default ||
    null
  );
}

function baselineIsConfirmed(testCase) {
  const operation = testCase?.operation;
  if (!operation || operation.confidence !== "confirmed" || testCase.baselineValid === false)
    return false;
  for (const parameter of operation.parameters || []) {
    if (parameter.in !== "path") continue;
    if (parameter.confidence !== "confirmed") return false;
    const boundByWorkflow = Boolean(
      testCase.workflowBindingTargets?.includes(`params.path.${parameter.name}`),
    );
    if (
      !boundByWorkflow &&
      parameter.example === undefined &&
      !parameter.examples?.length &&
      parameter.schema?.default === undefined
    )
      return false;
  }
  if (operation.request?.schema && operation.request.schema["x-confidence"] !== "confirmed")
    return false;
  return true;
}

export function classifyFinding(item, testCase, response) {
  if (PROFILE_GAP_PROPERTIES.has(item.property)) {
    return {
      classification: "profile-gap",
      classificationLabel: CLASSIFICATION_LABELS["profile-gap"],
      classificationReason: "A request efetiva nao pôde ser montada de forma confiavel.",
    };
  }
  if (PROBABLE_BUG_PROPERTIES.has(item.property)) {
    return {
      classification: "probable-bug",
      classificationLabel: CLASSIFICATION_LABELS["probable-bug"],
      classificationReason: "Oráculo universal de segurança, estabilidade ou integridade.",
    };
  }
  if (["negative_contract_acceptance", "positive_contract_rejection"].includes(item.property)) {
    const confirmed = baselineIsConfirmed(testCase) || testCase?.expectation === "reject";
    return confirmed
      ? {
          classification: "probable-bug",
          classificationLabel: CLASSIFICATION_LABELS["probable-bug"],
          classificationReason: "Expectativa contratual confirmada foi violada.",
        }
      : {
          classification: "profile-gap",
          classificationLabel: CLASSIFICATION_LABELS["profile-gap"],
          classificationReason:
            "O baseline ou seus parâmetros ainda não possuem confirmação suficiente.",
        };
  }
  if (
    [
      "response_schema_conformance",
      "content_type_conformance",
      "response_status_conformance",
    ].includes(item.property)
  ) {
    if (
      item.property === "response_status_conformance" &&
      item.contractConfidence === "confirmed"
    ) {
      return {
        classification: "probable-bug",
        classificationLabel: CLASSIFICATION_LABELS["probable-bug"],
        classificationReason: "A API retornou status fora do contrato confirmado.",
      };
    }
    const contract = responseContract(testCase?.operation, response?.status);
    if (contract?.confidence === "confirmed") {
      return {
        classification: "probable-bug",
        classificationLabel: CLASSIFICATION_LABELS["probable-bug"],
        classificationReason: "Resposta divergiu de contrato confirmado para o status recebido.",
      };
    }
    if (!contract || contract === testCase?.operation?.responses?.default) {
      return {
        classification: "profile-gap",
        classificationLabel: CLASSIFICATION_LABELS["profile-gap"],
        classificationReason: "Não há contrato específico e confirmado para o status recebido.",
      };
    }
  }
  return {
    classification: "suspect",
    classificationLabel: CLASSIFICATION_LABELS.suspect,
    classificationReason:
      "Comportamento investigativo ainda precisa de replay ou contrato confirmado.",
  };
}

function limitedBody(value, maxChars = 100000) {
  if (value === undefined) return { body: undefined, bodyTruncated: false };
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = String(value);
  }
  if (serialized.length <= maxChars) return { body: value, bodyTruncated: false };
  return {
    body: `${serialized.slice(0, maxChars)}\n... <conteúdo truncado>`,
    bodyTruncated: true,
  };
}

export function reportResponse(response, profile) {
  if (!response) return undefined;
  const patterns = profile.defaults?.redactionPatterns || [];
  const redactedBody = redactValue(response.body, patterns);
  const body = limitedBody(redactedBody);
  return {
    status: response.status,
    contentType: response.contentType,
    headers: redactValue(response.headers || {}, patterns),
    body: body.body,
    bodyTruncated: body.bodyTruncated,
    durationMs: response.durationMs,
    networkError: response.networkError || null,
  };
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function pretty(value) {
  if (value === undefined) return "<não enviado>";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function valueType(value, present = true) {
  if (!present) return "ausente";
  if (value === null) return "nulo";
  if (Array.isArray(value)) return "lista";
  if (typeof value === "string") return "texto";
  if (typeof value === "number") return "número";
  if (typeof value === "boolean") return "booleano";
  if (typeof value === "object") return "objeto";
  return typeof value;
}

function shortValue(value, present = true) {
  if (!present) return "<campo ausente>";
  let rendered = typeof value === "string" ? `"${value}"` : JSON.stringify(value);
  if (rendered === undefined) rendered = String(value);
  return rendered.length > 140 ? `${rendered.slice(0, 137)}...` : rendered;
}

function statusMeaning(status) {
  if (status >= 200 && status < 300) return "sucesso";
  if (status === 400) return "requisição inválida";
  if (status === 401) return "não autenticado";
  if (status === 403) return "sem permissão";
  if (status === 404) return "recurso não encontrado";
  if (status === 409) return "conflito";
  if (status === 414) return "URL grande demais";
  if (status >= 500) return "erro interno do servidor";
  return "resposta HTTP";
}

function locationLabel(location) {
  return (
    {
      body: "body",
      path: "URL",
      query: "query string",
      header: "header",
      cookie: "cookie",
    }[location] ||
    location ||
    "request"
  );
}

export function plainLanguageForFinding(item) {
  const request = item.request || {};
  const response = item.response || {};
  const change = item.mutation?.change || item.mutation?.changes?.[0];
  const steps = [
    {
      label: "Request realizado",
      text: `Enviei ${request.method || "uma requisição"} para ${request.path || "o endpoint testado"}.`,
    },
  ];
  if (change) {
    const beforePresent = change.beforePresent !== false;
    const afterPresent = change.afterPresent !== false;
    steps.push({
      label: "Alteração feita pelo fuzz",
      text: `No ${locationLabel(change.location)}, alterei o campo "${change.field}" de ${shortValue(change.before, beforePresent)} (${valueType(change.before, beforePresent)}) para ${shortValue(change.after, afterPresent)} (${valueType(change.after, afterPresent)}).`,
    });
  } else {
    steps.push({
      label: "Alteração feita pelo fuzz",
      text:
        item.mutation?.kind === "baseline"
          ? "Não alterei um campo específico; usei o request de referência para verificar a resposta da API."
          : `Apliquei a variação "${item.mutation?.kind || "workflow"}" descrita nos detalhes técnicos.`,
    });
  }

  let resultText = `A API respondeu HTTP ${response.status ?? "sem status"} (${statusMeaning(response.status)}).`;
  if (change?.field && response.body && typeof response.body === "object") {
    const returned = response.body[change.field];
    if (returned !== undefined)
      resultText += ` Na resposta, o campo "${change.field}" veio como ${shortValue(returned)} (${valueType(returned)}).`;
  }
  steps.push({ label: "Resultado recebido", text: resultText });

  let why = item.classificationReason || item.message || "O resultado precisa ser investigado.";
  let verdict = `${item.classificationLabel || "Possível problema"}: ${item.message || item.property}.`;
  if (item.property === "negative_contract_acceptance") {
    why =
      "O contrato diz que esse valor não tem o tipo/formato permitido. O esperado era a API rejeitar com um erro 4xx, mas ela respondeu sucesso e aceitou o conteúdo.";
    verdict = `Possível bug: a API aceitou a alteração inválida${change?.field ? ` no campo "${change.field}"` : ""} em vez de rejeitá-la.`;
  } else if (item.property === "no_internal_leakage") {
    const leaked = response.body?.error || response.body?.exception || item.message;
    why = `O status pode estar correto, mas a resposta revelou um detalhe interno da implementação: ${shortValue(leaked)}. Isso ajuda um atacante e acopla o cliente à tecnologia interna.`;
    verdict =
      "Possível bug de segurança: a API expôs classe, pacote ou exception interna na resposta.";
  } else if (item.property === "response_schema_conformance") {
    why = "A estrutura devolvida pela API não corresponde ao formato conhecido para esse status.";
    verdict =
      "Possível bug de contrato: a resposta tem campos ausentes, extras ou com tipos diferentes.";
  } else if (item.property === "content_type_conformance") {
    why =
      "O tipo de conteúdo informado pela API não corresponde ao corpo retornado ou ao contrato conhecido.";
    verdict =
      "Possível bug de resposta HTTP: o Content-Type pode fazer clientes interpretarem o body incorretamente.";
  }
  return { steps, why, verdict };
}

export function htmlReport(report, options = {}) {
  return htmlReportV2(report, options, { plainLanguageForFinding });
}
