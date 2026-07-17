const CLASSIFICATION_LABELS = {
  "probable-bug": "Bug provável",
  suspect: "Suspeita",
  "profile-gap": "Problema do profile",
};

const FINDING_TITLES = {
  not_a_server_error: "Erro interno do servidor",
  request_timeout: "Timeout da API",
  no_internal_leakage: "Vazamento de detalhe interno",
  authentication_bypass: "Possível bypass de autenticação",
  unauthorized_state_change: "Alteração de estado sem autorização",
  partial_persistence: "Persistência parcial de dados",
  mass_assignment: "Campo não permitido aceito",
  mass_assignment_persisted: "Campo não permitido persistido",
  cleanup_failed: "Falha de cleanup",
  workflow_restore_failed: "Falha ao restaurar estado",
  negative_contract_acceptance: "Entrada inválida aceita pela API",
  positive_contract_rejection: "Request válida rejeitada",
  response_schema_conformance: "Resposta fora do schema",
  content_type_conformance: "Content-Type fora do contrato",
  response_status_conformance: "Status HTTP fora do contrato",
  workflow_binding_unresolved: "Dependência do workflow não resolvida",
  mutation_not_applied: "Mutação não aplicada",
};

const SEVERITY_LABELS = {
  critical: "CRÍTICO",
  high: "ALTO",
  medium: "MÉDIO",
  low: "BAIXO",
};

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function pretty(value) {
  if (value === undefined) return "<não informado>";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function shortValue(value) {
  let rendered = typeof value === "string" ? value : JSON.stringify(value);
  if (rendered === undefined) rendered = String(value);
  return rendered.length > 150 ? `${rendered.slice(0, 147)}...` : rendered;
}

function codeBlock(value, id = "") {
  return `<pre${id ? ` id="${escapeHtml(id)}"` : ""}><code>${escapeHtml(pretty(value))}</code></pre>`;
}

function expectedForFinding(item) {
  const statuses = item.expectedStatuses?.length ? item.expectedStatuses.join(", ") : null;
  const expectations = {
    not_a_server_error: "Resposta controlada, sem HTTP 5xx",
    request_timeout: "Resposta dentro do timeout configurado",
    no_internal_leakage: "Erro de negócio sem classes, pacotes ou exceptions internas",
    authentication_bypass: "Requisição sem credencial rejeitada",
    unauthorized_state_change: "Nenhuma alteração de estado sem autorização",
    partial_persistence: "Nenhum dado persistido após uma requisição rejeitada",
    mass_assignment: "Campo não permitido ignorado ou rejeitado",
    mass_assignment_persisted: "Campo não permitido não persistido",
    cleanup_failed: "Recurso temporário removido ao final da execução",
    workflow_restore_failed: "Estado original restaurado ao final do workflow",
    negative_contract_acceptance: "HTTP 4xx e conteúdo inválido rejeitado",
    positive_contract_rejection: statuses ? `HTTP ${statuses}` : "Resposta de sucesso",
    response_schema_conformance: "Body compatível com o schema confirmado",
    content_type_conformance: "Content-Type compatível com o contrato",
    response_status_conformance: statuses ? `HTTP ${statuses}` : "Status previsto no contrato",
    workflow_binding_unresolved: "Valor dependente resolvido antes de enviar a request",
    mutation_not_applied: "Mutação presente na request efetiva",
  };
  return expectations[item.property] || "Comportamento compatível com o contrato confirmado";
}

function actualForFinding(item) {
  const response = item.response || {};
  if (response.networkError) return `Erro de rede: ${response.networkError}`;
  if (response.status === undefined) return "Request não enviada ou sem resposta";
  const detail =
    response.body && typeof response.body === "object"
      ? response.body.error || response.body.exception || response.body.message
      : response.body;
  const contentType = response.contentType ? ` · ${response.contentType}` : "";
  const suffix = detail === undefined ? "" : ` · ${shortValue(detail)}`;
  return `HTTP ${response.status}${contentType}${suffix}`;
}

function actionForFinding(item) {
  const actions = {
    not_a_server_error: "Investigar o erro no backend, corrigir o handler e executar o caso novamente.",
    request_timeout: "Revisar o processamento do endpoint e repetir o caso com a mesma seed.",
    no_internal_leakage: "Sanitizar o handler de erro e executar novamente este finding.",
    authentication_bypass: "Corrigir a proteção do endpoint e validar o cenário sem credencial.",
    unauthorized_state_change: "Bloquear a mutação sem autorização e verificar o estado novamente.",
    partial_persistence: "Tornar a operação atômica e confirmar rollback em caso de rejeição.",
    mass_assignment: "Restringir os campos aceitos pelo DTO e repetir a mutação.",
    mass_assignment_persisted: "Bloquear a persistência do campo não permitido e verificar o recurso.",
    cleanup_failed: "Corrigir a estratégia de cleanup antes de uma nova campanha.",
    workflow_restore_failed: "Corrigir a etapa finally/restore antes de repetir o workflow.",
    negative_contract_acceptance: "Validar o DTO de entrada e rejeitar o valor fora do contrato.",
    positive_contract_rejection: "Revisar a validação que rejeitou a request válida e repetir o caso.",
    response_schema_conformance:
      "Ajustar a resposta ao schema confirmado ou revisar manualmente o contrato.",
    content_type_conformance:
      "Padronizar o Content-Type ou confirmar manualmente o contrato esperado.",
    response_status_conformance:
      "Ajustar o status retornado ou revisar manualmente os statuses do profile.",
    workflow_binding_unresolved: "Completar manualmente o binding do workflow no profile.",
    mutation_not_applied: "Corrigir a mutação gerada ou o caminho do campo no profile.",
  };
  if (item.classification === "profile-gap" && !actions[item.property])
    return "Atualizar manualmente o profile quando o contrato estiver disponível.";
  if (item.classification === "suspect" && !actions[item.property])
    return "Reproduzir o comportamento e confirmar o contrato antes de promover para bug.";
  return actions[item.property] || "Reproduzir o caso, confirmar o contrato e corrigir a causa.";
}

function absoluteUrl(baseUrl, requestPath) {
  if (/^https?:\/\//i.test(requestPath || "")) return requestPath;
  const root = String(baseUrl || "<BASE_URL>").replace(/\/+$/, "");
  const suffix = String(requestPath || "").replace(/^\/+/, "");
  return suffix ? `${root}/${suffix}` : root;
}

function curlForRequest(request, baseUrl) {
  if (!request) return "";
  const lines = [
    `curl --request ${String(request.method || "GET").toUpperCase()}`,
    `  --url ${JSON.stringify(absoluteUrl(baseUrl, request.path))}`,
  ];
  for (const [name, value] of Object.entries(request.headers || {}))
    lines.push(`  --header ${JSON.stringify(`${name}: ${String(value)}`)}`);
  if (request.body !== undefined) {
    const body = typeof request.body === "string" ? request.body : JSON.stringify(request.body);
    lines.push(`  --data-raw ${JSON.stringify(body)}`);
  }
  return lines.map((line, index) => (index < lines.length - 1 ? `${line} \\` : line)).join("\n");
}

function presentationFinding(item, sensitiveRequest, baseUrl, plainLanguageForFinding) {
  const plain = item.plainLanguage || plainLanguageForFinding(item);
  const request = item.request || {};
  const endpoint = request.method
    ? `${request.method} ${request.path || ""}`.trim()
    : item.caseTitle || item.operationId || "Workflow";
  const title = FINDING_TITLES[item.property] || item.message || item.property;
  const expected = expectedForFinding(item);
  const actual = actualForFinding(item);
  const action = actionForFinding(item);
  const curl = curlForRequest(sensitiveRequest, baseUrl);
  return {
    ...item,
    title,
    endpoint,
    severityLabel: SEVERITY_LABELS[item.severity] || String(item.severity || "").toUpperCase(),
    classificationLabel: item.classificationLabel || CLASSIFICATION_LABELS[item.classification],
    conclusion: plain.verdict,
    steps: plain.steps,
    expected,
    actual,
    impact: plain.why,
    action,
    curl,
    summaryText: [
      `${item.id}: ${title}`,
      endpoint,
      plain.verdict,
      `Esperado: ${expected}`,
      `Recebido: ${actual}`,
      `Próxima ação: ${action}`,
    ].join("\n"),
  };
}

function findingListItem(item, active) {
  const search = [
    item.id,
    item.severity,
    item.classification,
    item.property,
    item.operationId,
    item.title,
    item.endpoint,
    item.message,
    item.response?.status,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const occurrences = item.occurrences || 1;
  const status = item.response?.status === undefined ? "sem resposta" : `HTTP ${item.response.status}`;
  return `<button class="finding-item${active ? " active" : ""}" data-finding-id="${escapeHtml(item.id)}" data-severity="${escapeHtml(item.severity)}" data-classification="${escapeHtml(item.classification)}" data-search="${escapeHtml(search)}">
    <span class="finding-topline"><span class="finding-id">${escapeHtml(item.id)}</span><span class="severity ${escapeHtml(item.severity)}">${escapeHtml(item.severityLabel)}</span></span>
    <span class="finding-title">${escapeHtml(item.title)}</span>
    <span class="finding-endpoint">${escapeHtml(item.endpoint)}</span>
    <span class="finding-meta">${escapeHtml(status)} · ${escapeHtml(occurrences)} ocorrência${occurrences === 1 ? "" : "s"}</span>
  </button>`;
}

function findingDetail(item, active) {
  const compactLabels = ["Enviado", "Mutação", "Recebido"];
  const steps = (item.steps || [])
    .map(
      (step, index) =>
        `<div class="step"><span class="step-number">${index + 1}</span><span class="step-label">${escapeHtml(compactLabels[index] || step.label)}</span><span class="step-value">${escapeHtml(step.text)}</span></div>`,
    )
    .join("");
  const curlDetails = item.curl
    ? `<details><summary>cURL completo <span class="sensitive-label">contém credencial</span></summary><div class="details-content"><p class="sensitive-note">O comando abaixo contém Authorization, token, cookies e demais headers sem ocultação. Use apenas em ambiente autorizado.</p>${codeBlock(item.curl, `curl-${item.id}`)}</div></details>`
    : "";
  const evidence = item.evidence?.length
    ? `<details><summary>Evidências do contrato</summary><div class="details-content">${codeBlock(item.evidence)}</div></details>`
    : "";
  const schemaErrors = item.schemaErrors?.length
    ? `<details><summary>Erros de schema</summary><div class="details-content">${codeBlock(item.schemaErrors)}</div></details>`
    : "";
  const occurrences = item.occurrenceExamples?.length
    ? `<details><summary>Ocorrências agrupadas (${escapeHtml(item.occurrences || 1)})</summary><div class="details-content">${codeBlock(item.occurrenceExamples)}</div></details>`
    : "";
  return `<article class="panel detail-panel finding-detail${active ? " active" : ""}" data-detail-id="${escapeHtml(item.id)}">
    <div class="detail-header"><div><h2>${escapeHtml(item.title)}</h2><div class="badges"><span class="severity ${escapeHtml(item.severity)}">${escapeHtml(item.severityLabel)}</span><span class="classification class-${escapeHtml(item.classification)}">${escapeHtml(item.classificationLabel)}</span></div></div>
      <div class="detail-actions"><button class="copy-button" data-copy-target="summary-${escapeHtml(item.id)}" data-copy-label="Resumo copiado">Copiar resumo</button><button class="copy-button curl-button" data-copy-target="curl-${escapeHtml(item.id)}" data-copy-label="cURL copiado com a credencial completa"${item.curl ? "" : " disabled"}>Copiar cURL</button></div>
    </div>
    <pre class="copy-source" id="summary-${escapeHtml(item.id)}">${escapeHtml(item.summaryText)}</pre>
    <div class="conclusion">${escapeHtml(item.conclusion)}</div>
    <h3 class="section-title">O que aconteceu</h3><div class="steps">${steps}</div>
    <div class="comparison"><section class="compare-card expected"><p class="compare-label">Esperado</p><p class="compare-value">${escapeHtml(item.expected)}</p></section><section class="compare-card received"><p class="compare-label">Recebido</p><p class="compare-value">${escapeHtml(item.actual)}</p></section></div>
    <div class="explanation-grid"><section><h3 class="section-title">Por que importa</h3><p>${escapeHtml(item.impact)}</p></section><section><h3 class="section-title">Próxima ação</h3><p>${escapeHtml(item.action)}</p></section></div>
    <dl class="finding-facts"><div><dt>Oráculo</dt><dd>${escapeHtml(item.property)}</dd></div><div><dt>Mutação</dt><dd>${escapeHtml(item.mutation?.kind || "workflow")}</dd></div><div><dt>Status</dt><dd>${escapeHtml(item.response?.status ?? "sem resposta")}</dd></div><div><dt>Content-Type</dt><dd>${escapeHtml(item.response?.contentType || "não informado")}</dd></div></dl>
    <div class="technical">${curlDetails}<details><summary>Request sanitizado</summary><div class="details-content">${codeBlock(item.request || {})}</div></details><details><summary>Response</summary><div class="details-content">${codeBlock(item.response || {})}</div></details>${evidence}${schemaErrors}${occurrences}</div>
  </article>`;
}

function coverageRows(report) {
  return (report.coverage.operations || [])
    .map((operation) => {
      const findingCount = report.findings.filter(
        (item) => item.operationId === operation.operationId,
      ).length;
      const result = findingCount
        ? `<span class="status-review">${findingCount} achado${findingCount === 1 ? "" : "s"}</span>`
        : operation.status === "executed"
          ? '<span class="status-ok">sem achados</span>'
          : `<span class="status-muted">${escapeHtml(operation.reason || "não executada")}</span>`;
      return `<tr><td><strong>${escapeHtml(operation.method)}</strong> ${escapeHtml(operation.path)}</td><td>${escapeHtml(operation.cases)}</td><td>${result}</td></tr>`;
    })
    .join("");
}

function caseRows(report) {
  return (report.cases || [])
    .map(
      (item) =>
        `<tr><td><span class="case-status ${escapeHtml(item.status)}">${escapeHtml(item.status)}</span></td><td>${escapeHtml(item.title || item.id)}</td><td>${escapeHtml(item.operationId || "workflow")}</td><td>${escapeHtml(item.response?.status ?? "—")}</td><td>${escapeHtml(item.response?.durationMs === undefined ? "—" : `${item.response.durationMs} ms`)}</td></tr>`,
    )
    .join("");
}

const STYLES = `
  :root{color-scheme:dark;--bg:#080d1a;--surface:#10182a;--surface2:#131e33;--surface3:#0b1221;--border:#26344d;--soft:#1d2940;--text:#f4f7fb;--muted:#96a4ba;--blue:#4c8dff;--blue-soft:#142d58;--red:#ff515e;--red-soft:#3b1822;--amber:#ffb020;--amber-soft:#382b12;--green:#3ccf91;--shadow:0 18px 50px rgb(0 0 0 / 22%)}
  *{box-sizing:border-box}body{margin:0;min-width:320px;background:radial-gradient(circle at 82% -20%,rgb(54 95 167 / 12%),transparent 36rem),var(--bg);color:var(--text);font:14px/1.45 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}button,input{font:inherit}button{color:inherit}.app{width:min(1600px,100%);margin:auto;padding:28px}.topbar{display:flex;align-items:flex-start;justify-content:space-between;gap:24px;margin-bottom:22px}.eyebrow{margin:0 0 4px;color:var(--muted);font-size:12px;font-weight:800;letter-spacing:.1em;text-transform:uppercase}h1{display:flex;flex-wrap:wrap;align-items:baseline;gap:12px;margin:0;font-size:clamp(24px,3vw,34px);letter-spacing:-.03em}h1 span{color:#c8d2e3;font-size:.72em;font-weight:500}.run-meta{display:flex;flex-wrap:wrap;gap:8px;margin-top:9px;color:var(--muted);font-size:13px}.run-meta span:not(:last-child)::after{margin-left:8px;color:#495975;content:"•"}.local-badge{padding:8px 11px;border:1px solid #31548a;border-radius:999px;background:#102342;color:#9fc3ff;font-size:12px;font-weight:800;white-space:nowrap}
  .secret-warning{display:flex;justify-content:space-between;gap:14px;margin-bottom:16px;padding:12px 16px;border:1px solid #7b4f20;border-radius:10px;background:#30220f;color:#ffdca1;font-size:13px}.secret-warning strong{color:#ffbd4a}.summary-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:18px}.summary-card{display:flex;align-items:center;min-height:94px;padding:18px;border:1px solid var(--border);border-radius:12px;background:linear-gradient(145deg,rgb(20 31 52 / 95%),rgb(13 21 37 / 96%));box-shadow:var(--shadow)}.summary-icon{display:grid;width:44px;height:44px;margin-right:14px;place-items:center;border:1px solid #274f8d;border-radius:10px;background:#102a52;color:#74a8ff;font-size:20px;font-weight:800}.summary-card.critical .summary-icon{border-color:#78313b;background:var(--red-soft);color:var(--red)}.summary-card.review .summary-icon{border-color:#6b531f;background:var(--amber-soft);color:var(--amber)}.summary-value{margin:0;font-size:30px;font-weight:800;line-height:1}.summary-label{margin:7px 0 0;color:#c1cadd;font-size:14px}
  .tabs{display:flex;min-height:52px;padding:0 14px;overflow-x:auto;border:1px solid var(--border);border-radius:12px;background:rgb(14 23 40 / 86%)}.tab{position:relative;min-width:130px;padding:0 18px;border:0;background:transparent;color:#bec9da;cursor:pointer;font-weight:700}.tab.active{color:#82b2ff}.tab.active::after{position:absolute;right:12px;bottom:0;left:12px;height:3px;border-radius:99px 99px 0 0;background:var(--blue);content:""}.tab-panel{display:none;padding-top:14px}.tab-panel.active{display:block}.attention{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;padding:12px 16px;border-radius:10px;font-weight:700}.attention small{color:var(--muted);font-weight:500}.attention.danger{border:1px solid #65303a;background:rgb(59 24 34 / 65%);color:#ffd2d6}.attention.safe{border:1px solid #235b48;background:rgb(17 51 41 / 65%);color:#a9ebcd}.workspace{display:grid;grid-template-columns:minmax(330px,.38fr) minmax(520px,.62fr);gap:14px;min-height:680px}.panel{border:1px solid var(--border);border-radius:12px;background:rgb(15 24 42 / 94%);box-shadow:var(--shadow)}.findings-panel{padding:10px}.search{position:relative}.search::before{position:absolute;top:50%;left:15px;color:#8492a8;content:"⌕";font-size:22px;transform:translateY(-52%)}.search input{width:100%;height:46px;padding:0 14px 0 43px;border:1px solid var(--border);border-radius:9px;outline:none;background:var(--surface3);color:var(--text)}.search input:focus{border-color:var(--blue);box-shadow:0 0 0 3px rgb(76 141 255 / 12%)}.filters{display:flex;gap:7px;margin:10px 0 12px;overflow-x:auto}.filter{padding:7px 11px;border:1px solid var(--border);border-radius:999px;background:#111b2e;color:#c4cede;cursor:pointer;font-size:12px;font-weight:700;white-space:nowrap}.filter.active{border-color:#3468b5;background:var(--blue-soft);color:#dbe9ff}.finding-list{display:grid;gap:8px;max-height:760px;overflow:auto}.finding-item{display:block;width:100%;padding:15px;border:1px solid var(--soft);border-radius:10px;background:#0e1728;text-align:left;cursor:pointer;transition:150ms ease}.finding-item:hover{border-color:#415476;transform:translateY(-1px)}.finding-item.active{border-color:var(--red);background:linear-gradient(120deg,rgb(59 24 34 / 75%),#111a2c 62%)}.finding-topline{display:flex;align-items:center;justify-content:space-between;gap:8px}.finding-id{color:var(--muted);font-size:12px;font-weight:800}.severity{display:inline-flex;align-items:center;padding:4px 7px;border-radius:5px;font-size:10px;font-weight:900;letter-spacing:.04em}.severity.critical{background:var(--red-soft);color:#ff7b85}.severity.high,.severity.medium{background:var(--amber-soft);color:#ffc452}.severity.low{background:var(--blue-soft);color:#8ab7ff}.finding-title,.finding-endpoint,.finding-meta{display:block}.finding-title{margin:10px 0 6px;font-size:15px;font-weight:800}.finding-endpoint,.finding-meta{color:var(--muted);font-size:12px;word-break:break-word}.finding-meta{margin-top:6px}.empty-state{padding:42px 18px;color:var(--muted);text-align:center}
  .detail-panel{display:none;padding:22px}.detail-panel.active{display:block}.detail-header{display:flex;align-items:flex-start;justify-content:space-between;gap:18px;margin-bottom:14px}.detail-header h2{margin:0 0 8px;font-size:clamp(21px,2vw,27px);letter-spacing:-.02em}.badges,.detail-actions{display:flex;flex-wrap:wrap;gap:7px}.classification{display:inline-flex;padding:5px 8px;border-radius:5px;font-size:11px;font-weight:900;letter-spacing:.03em}.class-probable-bug{background:var(--red-soft);color:#ff919a}.class-suspect{background:var(--amber-soft);color:#ffc452}.class-profile-gap{background:var(--blue-soft);color:#9fc3ff}.copy-button{padding:9px 12px;border:1px solid var(--border);border-radius:8px;background:#111a2c;cursor:pointer;font-size:12px;font-weight:700}.copy-button:hover{border-color:#4d6387}.copy-button:disabled{cursor:not-allowed;opacity:.45}.curl-button:not(:disabled){border-color:#8b5c22;background:#30220f;color:#ffd18a}.copy-source{position:absolute!important;width:1px!important;height:1px!important;padding:0!important;overflow:hidden!important;clip:rect(0,0,0,0)!important;white-space:pre!important}.conclusion{margin-bottom:18px;padding:13px 15px;border:1px solid #394862;border-left:4px solid var(--red);border-radius:8px;background:#101a2d;font-weight:650}.section-title{margin:19px 0 10px;font-size:16px}.steps{overflow:hidden;border:1px solid var(--border);border-radius:9px}.step{display:grid;grid-template-columns:30px 90px minmax(0,1fr);column-gap:10px;align-items:center;min-height:44px;padding:8px 12px;border-bottom:1px solid var(--soft);font-size:13px}.step:last-child{border-bottom:0}.step-number{display:grid;width:22px;height:22px;place-items:center;border-radius:50%;background:#25528e;font-size:11px;font-weight:800}.step-label{font-weight:750}.step-value{color:#d4dceb;word-break:break-word}.comparison{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}.compare-card{min-height:92px;padding:15px;border:1px solid var(--border);border-left:4px solid;border-radius:8px;background:#0d1727}.compare-card.expected{border-color:#236b50;border-left-color:var(--green)}.compare-card.received{border-color:#743440;border-left-color:var(--red)}.compare-label{margin:0 0 8px;color:var(--muted);font-size:12px;font-weight:800}.expected .compare-label{color:#72e0ae}.received .compare-label{color:#ff858e}.compare-value{margin:0;font-size:13px;word-break:break-word}.explanation-grid{display:grid;grid-template-columns:1fr 1fr;gap:20px}.explanation-grid p{margin:0;color:#c0cada;font-size:13px}.finding-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:20px 0 0}.finding-facts div{padding:10px;border:1px solid var(--soft);border-radius:8px;background:#0c1525}.finding-facts dt{color:var(--muted);font-size:11px}.finding-facts dd{margin:3px 0 0;font-weight:700;overflow-wrap:anywhere}.technical{margin-top:12px;overflow:hidden;border:1px solid var(--border);border-radius:9px}details{border-bottom:1px solid var(--soft)}details:last-child{border-bottom:0}summary{display:flex;align-items:center;justify-content:space-between;min-height:44px;padding:0 14px;cursor:pointer;font-size:13px;font-weight:700;list-style:none}summary::-webkit-details-marker{display:none}summary::after{color:var(--muted);content:"⌄";font-size:18px;transition:transform 150ms ease}details[open] summary::after{transform:rotate(180deg)}.sensitive-label{margin-left:auto;margin-right:10px;padding:3px 7px;border-radius:99px;background:var(--amber-soft);color:#ffc452;font-size:10px;text-transform:uppercase}.details-content{padding:0 14px 14px}.sensitive-note{margin:0 0 10px;padding:10px 12px;border-left:3px solid var(--amber);background:#2b200f;color:#ffdca1;font-size:12px}pre{max-height:340px;margin:0;padding:14px;overflow:auto;border:1px solid #1d2c46;border-radius:8px;background:#070c17;color:#d7e6ff;font:12px/1.55 "Cascadia Code",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
  .overview-grid{display:grid;grid-template-columns:1.2fr .8fr;gap:14px}.overview-card{padding:20px}.overview-card h2,.overview-card h3{margin-top:0}.status-table{width:100%;border-collapse:collapse;font-size:13px}.status-table th,.status-table td{padding:12px;border-bottom:1px solid var(--soft);text-align:left}.status-table th{color:var(--muted);font-size:11px;letter-spacing:.04em;text-transform:uppercase}.status-ok{color:var(--green);font-weight:800}.status-review{color:var(--amber);font-weight:800}.status-muted{color:var(--muted)}.check-list{display:grid;gap:10px;margin:0;padding:0;list-style:none}.check-list li{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:12px;border:1px solid var(--soft);border-radius:8px;background:#0c1525;color:#c8d2e2;font-size:13px}.case-table-wrap{margin-top:14px;max-height:560px;overflow:auto;border:1px solid var(--border);border-radius:10px}.case-status{font-size:11px;font-weight:900;text-transform:uppercase}.case-status.ok{color:var(--green)}.case-status.finding{color:var(--amber)}.case-status.skipped{color:var(--muted)}.toast{position:fixed;right:24px;bottom:24px;z-index:20;padding:11px 15px;border:1px solid #31548a;border-radius:8px;background:#102342;color:#d9e8ff;box-shadow:var(--shadow);font-size:13px;opacity:0;pointer-events:none;transform:translateY(8px);transition:180ms ease}.toast.visible{opacity:1;transform:translateY(0)}.hidden{display:none!important}
  @media(max-width:1050px){.summary-grid{grid-template-columns:repeat(2,1fr)}.workspace,.overview-grid{grid-template-columns:1fr}.workspace{min-height:auto}.finding-list{max-height:420px}}@media(max-width:650px){.app{padding:16px}.topbar,.detail-header,.secret-warning{flex-direction:column}.summary-grid,.comparison,.explanation-grid,.finding-facts{grid-template-columns:1fr}.step{grid-template-columns:28px 1fr}.step-value{grid-column:2;margin-top:3px}.status-table{min-width:620px}.overview-card{overflow:auto}}
`;

export function htmlReportV2(
  report,
  { baseUrl = "", sensitiveRequests = {} } = {},
  { plainLanguageForFinding },
) {
  const classifications = Object.fromEntries(
    Object.keys(CLASSIFICATION_LABELS).map((key) => [
      key,
      report.findings.filter((item) => item.classification === key).length,
    ]),
  );
  const findings = report.findings.map((item) =>
    presentationFinding(item, sensitiveRequests[item.caseId], baseUrl, plainLanguageForFinding),
  );
  const critical = findings.filter((item) => item.severity === "critical").length;
  const hasSensitiveCurls = findings.some((item) => item.curl);
  const findingsList = findings
    .map((item, index) => findingListItem(item, index === 0))
    .join("\n");
  const findingDetails = findings
    .map((item, index) => findingDetail(item, index === 0))
    .join("\n");
  const attentionText = critical
    ? `${critical} achado${critical === 1 ? " crítico precisa" : "s críticos precisam"} de atenção`
    : findings.length
      ? `${findings.length} achado${findings.length === 1 ? " para revisar" : "s para revisar"}`
      : "Nenhum achado nesta execução";

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:"><title>QA API Fuzz — ${escapeHtml(report.api)}</title><style>${STYLES}</style></head>
<body><main class="app">
  <header class="topbar"><div><p class="eyebrow">Relatório de execução</p><h1>QA API Fuzz <span>${escapeHtml(report.api)}</span></h1><div class="run-meta"><span>${escapeHtml(String(report.mode || "").toUpperCase())}</span><span>ambiente ${escapeHtml(report.environment)}</span><span>${escapeHtml(report.generatedAt)}</span><span>seed ${escapeHtml(report.seed)}</span></div></div><span class="local-badge">RELATÓRIO LOCAL</span></header>
  ${hasSensitiveCurls ? '<aside class="secret-warning"><span><strong>Arquivo sensível:</strong> este HTML contém credenciais completas dentro dos cURLs.</span><span>Não compartilhe, não anexe em chamados e não versione.</span></aside>' : ""}
  <section class="summary-grid" aria-label="Resumo da execução"><article class="summary-card"><span class="summary-icon">✓</span><div><p class="summary-value">${escapeHtml(report.summary.cases)}</p><p class="summary-label">casos executados</p></div></article><article class="summary-card"><span class="summary-icon">${escapeHtml(report.coverage.executedOperations)}</span><div><p class="summary-value">${escapeHtml(report.coverage.executedOperations)}/${escapeHtml(report.coverage.discoveredOperations)}</p><p class="summary-label">operações cobertas</p></div></article><article class="summary-card critical"><span class="summary-icon">!</span><div><p class="summary-value">${critical}</p><p class="summary-label">achados críticos</p></div></article><article class="summary-card review"><span class="summary-icon">◉</span><div><p class="summary-value">${escapeHtml(report.summary.findings)}</p><p class="summary-label">achados para revisar</p></div></article></section>
  <nav class="tabs" aria-label="Seções do relatório"><button class="tab active" data-tab="findings">Achados</button><button class="tab" data-tab="coverage">Cobertura</button><button class="tab" data-tab="execution">Execução</button></nav>
  <section class="tab-panel active" id="findings"><div class="attention ${critical ? "danger" : "safe"}"><span>${attentionText}</span><small>Ordenados pelo motor de fuzzing</small></div>
    ${findings.length ? `<div class="workspace"><aside class="panel findings-panel"><label class="search"><input id="search" type="search" placeholder="Buscar endpoint ou finding"></label><div class="filters"><button class="filter active" data-filter="all">Todos ${findings.length}</button><button class="filter" data-filter="critical">Críticos ${critical}</button><button class="filter" data-filter="probable-bug">Bugs prováveis ${classifications["probable-bug"]}</button><button class="filter" data-filter="suspect">Suspeitas ${classifications.suspect}</button><button class="filter" data-filter="profile-gap">Profile ${classifications["profile-gap"]}</button></div><div class="finding-list" id="finding-list">${findingsList}<div class="empty-state hidden" id="finding-empty">Nenhum achado encontrado.</div></div></aside><section id="finding-details">${findingDetails}</section></div>` : '<div class="panel empty-state">A campanha terminou sem achados.</div>'}
  </section>
  <section class="tab-panel" id="coverage"><div class="overview-grid"><article class="panel overview-card"><h2>Cobertura por operação</h2><div class="case-table-wrap"><table class="status-table"><thead><tr><th>Operação</th><th>Casos</th><th>Resultado</th></tr></thead><tbody>${coverageRows(report)}</tbody></table></div></article><article class="panel overview-card"><h3>Leitura rápida</h3><ul class="check-list"><li><span>Operações descobertas</span><strong>${escapeHtml(report.coverage.discoveredOperations)}</strong></li><li><span>Operações executadas</span><strong class="status-ok">${escapeHtml(report.coverage.executedOperations)}</strong></li><li><span>Bugs prováveis</span><strong class="status-review">${classifications["probable-bug"]}</strong></li><li><span>Suspeitas</span><strong>${classifications.suspect}</strong></li><li><span>Gaps do profile</span><strong>${classifications["profile-gap"]}</strong></li><li><span>Falhas de cleanup</span><strong class="${report.summary.cleanupFailures ? "status-review" : "status-ok"}">${escapeHtml(report.summary.cleanupFailures)}</strong></li></ul></article></div></section>
  <section class="tab-panel" id="execution"><div class="overview-grid"><article class="panel overview-card"><h2>Resumo da campanha</h2><ul class="check-list"><li><span>Modo</span><strong>${escapeHtml(String(report.mode || "").toUpperCase())}</strong></li><li><span>Ambiente</span><strong>${escapeHtml(report.environment)}</strong></li><li><span>Seed</span><strong>${escapeHtml(report.seed)}</strong></li><li><span>Requests/casos</span><strong>${escapeHtml(report.summary.cases)}</strong></li><li><span>Preflight</span><strong class="${report.preflight?.errors ? "status-review" : "status-ok"}">${escapeHtml(report.preflight?.errors || 0)} erros · ${escapeHtml(report.preflight?.warnings || 0)} avisos</strong></li><li><span>Cleanup</span><strong class="${report.summary.cleanupFailures ? "status-review" : "status-ok"}">${report.summary.cleanupFailures ? `${escapeHtml(report.summary.cleanupFailures)} falha(s)` : "sem falhas"}</strong></li></ul></article><article class="panel overview-card"><h3>Contexto</h3><ul class="check-list"><li><span>Profile</span><strong>${escapeHtml(report.profileVersion || "—")}</strong></li><li><span>Revisão</span><strong>${escapeHtml(report.reviewStatus || "não informada")}</strong></li><li><span>Engine</span><strong>${escapeHtml(report.engine?.version || "—")}</strong></li><li><span>Gerado em</span><strong>${escapeHtml(report.generatedAt)}</strong></li></ul></article></div><div class="panel overview-card case-table-wrap"><h2>Casos executados</h2><table class="status-table"><thead><tr><th>Resultado</th><th>Caso</th><th>Operação</th><th>HTTP</th><th>Duração</th></tr></thead><tbody>${caseRows(report)}</tbody></table></div></section>
</main><div class="toast" id="toast"></div>
<script>
  const toast=document.querySelector('#toast');let selectedId=document.querySelector('.finding-item')?.dataset.findingId||null;let activeFilter='all';
  function selectFinding(id){selectedId=id;document.querySelectorAll('.finding-item').forEach((item)=>item.classList.toggle('active',item.dataset.findingId===id));document.querySelectorAll('.finding-detail').forEach((item)=>item.classList.toggle('active',item.dataset.detailId===id));}
  function filterFindings(){const search=document.querySelector('#search');if(!search)return;const query=search.value.trim().toLowerCase();const visible=[];document.querySelectorAll('.finding-item').forEach((item)=>{const matchesFilter=activeFilter==='all'||item.dataset.severity===activeFilter||item.dataset.classification===activeFilter;const show=matchesFilter&&(!query||item.dataset.search.includes(query));item.classList.toggle('hidden',!show);if(show)visible.push(item.dataset.findingId);});document.querySelector('#finding-empty')?.classList.toggle('hidden',visible.length>0);if(visible.length&&!visible.includes(selectedId))selectFinding(visible[0]);if(!visible.length)document.querySelectorAll('.finding-detail').forEach((item)=>item.classList.remove('active'));}
  async function copyText(text){if(navigator.clipboard&&window.isSecureContext){await navigator.clipboard.writeText(text);return;}const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();const copied=document.execCommand('copy');area.remove();if(!copied)throw new Error('clipboard indisponível');}
  function showToast(message,error=false){toast.textContent=message;toast.style.borderColor=error?'#78313b':'#31548a';toast.classList.add('visible');setTimeout(()=>toast.classList.remove('visible'),1800);}
  document.querySelectorAll('.finding-item').forEach((button)=>button.addEventListener('click',()=>selectFinding(button.dataset.findingId)));
  document.querySelectorAll('.filter').forEach((button)=>button.addEventListener('click',()=>{activeFilter=button.dataset.filter;document.querySelectorAll('.filter').forEach((item)=>item.classList.remove('active'));button.classList.add('active');filterFindings();}));
  document.querySelector('#search')?.addEventListener('input',filterFindings);
  document.querySelectorAll('.tab').forEach((button)=>button.addEventListener('click',()=>{document.querySelectorAll('.tab').forEach((item)=>item.classList.remove('active'));document.querySelectorAll('.tab-panel').forEach((item)=>item.classList.remove('active'));button.classList.add('active');document.querySelector('#'+button.dataset.tab).classList.add('active');}));
  document.querySelectorAll('[data-copy-target]').forEach((button)=>button.addEventListener('click',async()=>{const source=document.getElementById(button.dataset.copyTarget);if(!source)return;try{await copyText(source.textContent);showToast(button.dataset.copyLabel||'Conteúdo copiado');}catch{showToast('Não foi possível copiar automaticamente',true);}}));
</script></body></html>`;
}
