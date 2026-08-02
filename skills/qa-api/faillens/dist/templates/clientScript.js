"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.clientScript = void 0;
const replayVariables_1 = require("./replayVariables");
const applyReplayVariablesSource = replayVariables_1.applyReplayVariables.toString();
const captureReplayVariablesSource = replayVariables_1.captureReplayVariables.toString();
exports.clientScript = String.raw`
(function () {
  "use strict";
  var applyReplayVariables = ${applyReplayVariablesSource};
  var captureReplayVariables = ${captureReplayVariablesSource};
  var report = JSON.parse(document.getElementById("faillens-data").textContent);
  var localToken = /^https?:$/.test(location.protocol) ? new URLSearchParams(location.search).get("token") : null;
  var all = [];
  report.specs.forEach(function (spec) {
    spec.tests.forEach(function (test) { all.push({ spec: spec, test: test }); });
  });
  var hasFailures = all.some(function (item) { return item.test.state === "failed"; });
  var state = { mode: hasFailures ? "failed" : "all", query: "", selected: null, requestId: null,
    onlyFailures: hasFailures, expandedSpecs: Object.create(null), expandedGroups: Object.create(null), passedShown: Object.create(null),
    lateralRecolhida: false, fasesRecolhidas: Object.create(null), painelAmpliado: null };
  var replayState = Object.create(null);
  var replayUi = { tab: Object.create(null), tokenEditing: Object.create(null),
    tokenValue: Object.create(null), sequence: Object.create(null),
    variables: Object.create(null), substitutions: Object.create(null),
    vista: Object.create(null), renovacao: Object.create(null) };
  var sidebar = document.getElementById("test-list");
  var detail = document.getElementById("detail");
  var toast = document.getElementById("toast");
  var shell = document.querySelector(".report-shell");
  var filterInput = document.getElementById("filter");
  var clearFilter = document.getElementById("clear-filter");

  function svgIcon(path) {
    return '<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">' + path + '</svg></span>';
  }
  var CAMERA_ICON = svgIcon('<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"></path><circle cx="12" cy="13" r="4"></circle>');
  var CHECK_ICON = svgIcon('<path d="M20 6 9 17l-5-5"></path>');
  var X_ICON = svgIcon('<path d="M18 6 6 18"></path><path d="m6 6 12 12"></path>');
  var CLOCK_ICON = svgIcon('<circle cx="12" cy="12" r="9"></circle><path d="M12 7v5l3 2"></path>');
  var CHEVRON_ICON = svgIcon('<path d="m6 9 6 6 6-6"></path>');
  var COPY_ICON = svgIcon('<rect x="9" y="9" width="11" height="11" rx="2"></rect><path d="M5 15V5a2 2 0 0 1 2-2h10"></path>');
  var EXPAND_ICON = svgIcon('<path d="M15 3h6v6"></path><path d="M10 14 21 3"></path><path d="M9 21H3v-6"></path><path d="M14 10 3 21"></path>');
  var FASTFWD_ICON = svgIcon('<polygon points="13 19 22 12 13 5 13 19"></polygon><polygon points="2 19 11 12 2 5 2 19"></polygon>');

  function e(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function json(value) {
    if (value === undefined || value === null) return value === null ? "null" : "—";
    if (typeof value === "string") return value;
    try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
  }
  function duration(ms) {
    ms = Number(ms || 0);
    return ms >= 1000 ? (ms / 1000).toFixed(ms >= 10000 ? 1 : 2).replace(/0$/, "") + "s" : Math.round(ms) + "ms";
  }
  function statusLabel(value) {
    return value === "failed" ? "Falhou" : value === "passed" ? "Aprovado" : value === "skipped" ? "Pulado" : "Desconhecido";
  }
  function statusMeaning(status) {
    var labels = {
      200: "OK", 201: "Created", 202: "Accepted", 204: "No Content",
      400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found",
      409: "Conflict", 422: "Unprocessable Entity", 429: "Too Many Requests",
      500: "Internal Server Error", 502: "Bad Gateway", 503: "Service Unavailable"
    };
    return labels[Number(status)] || (status == null ? "Sem resposta HTTP" : "Status HTTP");
  }
  function baseName(value) {
    var parts = String(value || "spec desconhecida").replace(/\\/g, "/").split("/");
    return parts[parts.length - 1];
  }
  function partesDoCaminho(value) {
    return String(value || "spec desconhecida").replace(/\\/g, "/").split("/");
  }
  // Quantas pastas iniciais todos os specs compartilham. O rotulo do grupo e o
  // que sobra depois disso — e assim que a lateral diz "category" em vez de
  // repetir "cypress/e2e/apis" em toda linha, sem cravar convencao de pasta
  // nenhuma: cada projeto tem o seu layout e a conta se ajusta sozinha.
  function prefixoComumDosSpecs(itens) {
    var caminhos = itens.map(function (item) { return partesDoCaminho(item.spec.specPath); });
    if (caminhos.length < 2) return 0;
    var limite = caminhos.reduce(function (menor, p) { return Math.min(menor, p.length - 1); }, Infinity);
    var comum = 0;
    while (comum < limite && caminhos.every(function (p) { return p[comum] === caminhos[0][comum]; })) comum++;
    return comum;
  }
  function grupoDoSpec(specPath, prefixo) {
    return partesDoCaminho(specPath).slice(prefixo, -1).join("/");
  }
  function copyFeedback(button, success, message) {
    flash(message || (success ? "Copiado para a área de transferência" : "Não foi possível copiar"));
    if (!button || !success) return;
    var original = button.innerHTML;
    button.classList.add("copied");
    button.innerHTML = '<span class="copy-check">' + CHECK_ICON + '</span>';
    clearTimeout(button.__failLensCopyTimer);
    button.__failLensCopyTimer = setTimeout(function () {
      button.classList.remove("copied");
      button.innerHTML = original;
    }, 1400);
  }
  function flash(message) {
    toast.innerHTML = '<span class="toast-check">' + CHECK_ICON + '</span><span>' + e(message) + '</span>';
    toast.classList.add("show");
    clearTimeout(flash.timer);
    flash.timer = setTimeout(function () { toast.classList.remove("show"); }, 1800);
  }
  function fallbackCopyValue(text) {
    var area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var success = false;
    try { success = document.execCommand("copy"); } catch (_) {}
    area.remove();
    return success;
  }
  function fallbackCopy(text, button) {
    copyFeedback(button, fallbackCopyValue(text));
  }
  function copy(text, button) {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { copyFeedback(button, true); }, function () { fallbackCopy(text, button); });
    } else fallbackCopy(text, button);
  }
  function visibleItems() {
    var query = state.query.toLowerCase();
    return all.filter(function (item) {
      var modeMatch = state.onlyFailures ? item.test.state === "failed" : (state.mode === "all" || item.test.state === state.mode);
      var requestMatch = (item.test.requests || []).some(function (request) {
        return String(request.method + " " + (request.originalUrl || request.url || "")).toLowerCase().indexOf(query) >= 0;
      });
      var tagMatch = (item.test.tags || []).some(function (tag) { return String(tag).toLowerCase().indexOf(query) >= 0; });
      return modeMatch &&
        (!query || item.test.title.toLowerCase().indexOf(query) >= 0 || item.spec.specPath.toLowerCase().indexOf(query) >= 0 || requestMatch || tagMatch);
    });
  }
  function itemKey(item) { return item.spec.specPath + "::" + item.test.id; }
  function selectedItem() { return all.find(function (item) { return itemKey(item) === state.selected; }); }
  function failureRequest(test) {
    return (test.requests || []).find(function (request) { return request.id === test.failureRequestId; })
      || (test.requests || []).find(function (request) { return request.id === test.mainRequestId; })
      || (test.requests || [])[0];
  }

  function renderSidebar() {
    var visible = visibleItems();
    if (clearFilter) clearFilter.hidden = !state.query;
    if (!state.selected || !visible.some(function (item) { return itemKey(item) === state.selected; })) {
      var preferred = visible.find(function (item) { return item.test.state === "failed"; }) || visible[0];
      state.selected = preferred ? itemKey(preferred) : null;
      state.requestId = null;
    }
    var groups = Object.create(null);
    visible.forEach(function (item) {
      (groups[item.spec.specPath] || (groups[item.spec.specPath] = [])).push(item);
    });
    var secaoDoSpec = function (specPath) {
      var items = groups[specPath];
      var failures = items.filter(function (item) { return item.test.state === "failed"; }).length;
      var passedItems = items.filter(function (item) { return item.test.state === "passed"; });
      var passedCount = passedItems.length;
      var skippedCount = items.filter(function (item) { return item.test.state === "skipped"; }).length;
      var collapsed = !state.expandedSpecs[specPath];
      var mixed = failures > 0 && passedCount > 0;
      var showPassed = !!state.passedShown[specPath];
      var counts = (failures ? '<span class="cnt-f">' + failures + ' ' + X_ICON + '</span>' : "") +
        '<span class="cnt-p' + (passedCount ? "" : " zero") + '">' + passedCount + ' ' + CHECK_ICON + '</span>' +
        (skippedCount ? '<span class="cnt-s">' + skippedCount + ' ' + FASTFWD_ICON + '</span>' : "");
      var rows = items.map(function (item) {
        var key = itemKey(item);
        var hide = mixed && item.test.state === "passed" && !showPassed && key !== state.selected;
        return '<button class="test-item ' + e(item.test.state) + (key === state.selected ? " active" : "") + (hide ? " is-hidden" : "") + '" data-test="' + e(key) + '">' +
          '<span class="status-dot ' + e(item.test.state) + '"></span><span class="test-title">' + e(item.test.title) + '</span>' +
          '<span class="test-duration">' + e(duration(item.test.durationMs)) + '</span></button>';
      }).join("");
      var hiddenPassed = mixed ? passedItems.filter(function (item) { return itemKey(item) !== state.selected; }).length : 0;
      var passedToggle = (mixed && hiddenPassed > 0)
        ? '<button class="passed-toggle" data-passed-toggle="' + e(specPath) + '"><span class="more-chev">' + CHEVRON_ICON + '</span> ' + (showPassed ? "Ocultar Aprovados ↑" : "+" + hiddenPassed + " Aprovados ↓") + '</button>'
        : "";
      return '<section class="spec-group' + (collapsed ? " collapsed" : "") + '">' +
        '<button class="spec-heading" data-spec-toggle="' + e(specPath) + '"><span class="spec-chev">' + CHEVRON_ICON + '</span>' +
        '<span class="spec-name" title="' + e(specPath) + '">' + e(baseName(specPath)) + '</span><span class="spec-counts">' + counts + '</span></button>' +
        rows + passedToggle + '</section>';
    };

    // Agrupa os specs pela pasta que os distingue. Sem isso, um projeto que use
    // os mesmos nomes de arquivo por recurso (crud/validacoes/seguranca) vira
    // uma parede de nomes repetidos, e nao da para saber de que API e cada um.
    var prefixo = prefixoComumDosSpecs(all);
    var porGrupo = Object.create(null);
    var ordemGrupos = [];
    Object.keys(groups).forEach(function (specPath) {
      var nome = grupoDoSpec(specPath, prefixo);
      if (!porGrupo[nome]) { porGrupo[nome] = []; ordemGrupos.push(nome); }
      porGrupo[nome].push(specPath);
    });

    // Um grupo so nao e hierarquia: em projeto de pasta unica o nivel extra
    // seria embrulho vazio, entao a lateral fica como sempre foi.
    if (ordemGrupos.length < 2) {
      sidebar.innerHTML = Object.keys(groups).map(secaoDoSpec).join("");
      renderDetail();
      return;
    }

    sidebar.innerHTML = ordemGrupos.map(function (nome) {
      var caminhos = porGrupo[nome];
      var itensDoGrupo = caminhos.reduce(function (acc, p) { return acc.concat(groups[p]); }, []);
      var falhas = itensDoGrupo.filter(function (i) { return i.test.state === "failed"; }).length;
      var aprovados = itensDoGrupo.filter(function (i) { return i.test.state === "passed"; }).length;
      // Fechados por padrao, espelhando expandedSpecs. Com muitas APIs, abrir
      // tudo devolve a parede de nomes que o agrupamento veio resolver: a
      // lateral compacta deixa escolher a API primeiro, o arquivo depois.
      var recolhido = !state.expandedGroups[nome];
      var contagem = (falhas ? '<span class="cnt-f">' + falhas + ' ' + X_ICON + '</span>' : "") +
        '<span class="cnt-p' + (aprovados ? "" : " zero") + '">' + aprovados + ' ' + CHECK_ICON + '</span>';
      return '<section class="grupo-api' + (recolhido ? " collapsed" : "") + '">' +
        '<button class="grupo-heading" data-group-toggle="' + e(nome) + '" aria-expanded="' + (recolhido ? "false" : "true") + '">' +
        '<span class="grupo-chev">' + CHEVRON_ICON + '</span>' +
        '<span class="grupo-nome">' + e(nome || "raiz") + '</span>' +
        '<span class="spec-counts">' + contagem + '</span></button>' +
        '<div class="grupo-corpo">' + caminhos.map(secaoDoSpec).join("") + '</div></section>';
    }).join("");
    renderDetail();
  }

  function chainedUrl(request) {
    var url = String(request.originalUrl || request.url || "");
    if (/^https?:\/\//i.test(url)) {
      try {
        var parsed = new URL(url);
        url = parsed.pathname + parsed.search + parsed.hash;
      } catch (_) {}
    }
    var identifier = (request.usedVariables || []).find(function (name) { return /_ID$|^\$ID$/.test(name); });
    if (identifier && url.indexOf(identifier) < 0) url = url.replace(/\/[^/?#]+(?=[?#]|$)/, "/" + identifier);
    return url;
  }
  function isBadRequest(request, test) {
    return Boolean(request.error) || (test.state === "failed" && request.id === test.failureRequestId);
  }
  var PHASE_LABELS = { preparacao: "preparação", validacao: "ação principal", verificacao: "verificação", limpeza: "limpeza" };

  function replayKey(test, request) {
    return test.id + "::" + (request && request.id || "request");
  }

  function replayScopeKey(test) {
    return test.id || "test";
  }

  function replayVariableState(test) {
    var scope = replayScopeKey(test);
    return replayUi.variables[scope] || (replayUi.variables[scope] = Object.create(null));
  }

  function replaySubstitutionState(test) {
    var scope = replayScopeKey(test);
    return replayUi.substitutions[scope] || (replayUi.substitutions[scope] = Object.create(null));
  }

  function rememberReplayVariables(test, request, result) {
    if (!result || !result.response) return [];
    return captureReplayVariables(request, result.response.body, replayVariableState(test));
  }
  function methodOptions(method) {
    return ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"].map(function (item) {
      return '<option value="' + item + '"' + (item === method ? " selected" : "") + '>' + item + '</option>';
    }).join("");
  }

  function replayTab(test) {
    var key = replayScopeKey(test);
    return replayUi.tab[key] || "body";
  }

  function replayExpectedLabel(test) {
    var expectation = test.statusExpectation || {};
    if (expectation.label != null && expectation.label !== "") return String(expectation.label);
    if (expectation.expected != null) return String(expectation.expected);
    if (expectation.min != null && expectation.max != null) return expectation.min + "-" + expectation.max;
    return "n/a";
  }

  function temExpectativaDeStatus(test) {
    return Boolean(test.statusExpectation) && replayExpectedLabel(test) !== "n/a";
  }

  function replayRequestExpectedLabel(test, request) {
    if (!request) return "n/a";
    if (request.id === test.failureRequestId && temExpectativaDeStatus(test)) return replayExpectedLabel(test);
    if (request.receivedStatus != null) return String(request.receivedStatus);
    return "n/a";
  }

  function replayMatchesExpectation(test, status) {
    if (status == null) return false;
    var expectation = test.statusExpectation || {};
    var number = Number(status);
    if (expectation.expected != null) return String(status) === String(expectation.expected);
    if (expectation.min != null && expectation.max != null && !Number.isNaN(number)) {
      return number >= Number(expectation.min) && number <= Number(expectation.max);
    }
    if (expectation.label != null && expectation.label !== "") return String(status) === String(expectation.label);
    return false;
  }

  function replayRequestMatchesExpectation(test, request, status) {
    if (!request || status == null) return false;
    if (request.id === test.failureRequestId && temExpectativaDeStatus(test)) return replayMatchesExpectation(test, status);
    return String(status) === String(request.receivedStatus);
  }

  function replayRequestExpectationKind(test, request) {
    return request && request.id === test.failureRequestId && temExpectativaDeStatus(test) ? "contract" : "captured";
  }

  function replayStatusMeaning(status) {
    var number = Number(status);
    return Number.isNaN(number) ? "Status HTTP" : statusMeaning(number);
  }

  function findTokenValue(value) {
    var found = "";
    var seen = [];
    function walk(node) {
      if (found || !node || typeof node !== "object" || seen.indexOf(node) >= 0) return;
      seen.push(node);
      Object.keys(node).some(function (key) {
        var child = node[key];
        if (/^(access[_-]?token|id[_-]?token|refresh[_-]?token|token|jwt)$/i.test(key) && (typeof child === "string" || typeof child === "number")) {
          found = String(child);
          return true;
        }
        walk(child);
        return Boolean(found);
      });
    }
    walk(value);
    return found;
  }

  function capturedTokenFor(test) {
    var requests = test.requests || [];
    for (var index = 0; index < requests.length; index += 1) {
      var token = findTokenValue(requests[index].responseBody);
      if (token) return token;
    }
    for (var headerIndex = 0; headerIndex < requests.length; headerIndex += 1) {
      var headers = requests[headerIndex].requestHeaders || {};
      var authKey = Object.keys(headers).find(function (key) { return key.toLowerCase() === "authorization"; });
      var authValue = authKey ? String(headers[authKey] || "") : "";
      var match = authValue.match(/^Bearer\s+(.+)$/i);
      if (match && match[1] && !/^<.*>$/.test(match[1]) && match[1] !== "***") return match[1];
    }
    return "";
  }

  function replayTokenValue(test) {
    return replayUi.tokenValue[replayScopeKey(test)] || capturedTokenFor(test);
  }

  function replayTokenPreview(test) {
    var custom = replayUi.tokenValue[replayScopeKey(test)];
    var token = custom || capturedTokenFor(test);
    if (!token) return "Nenhum token capturado neste teste";
    return (custom ? "Token editado nesta sessao: " : "Token capturado pelo relatorio: ") + token;
  }

  function replayHeadersText(request, test) {
    var headers = request.requestHeaders || {};
    var token = replayTokenValue(test);
    if (!token) return json(headers);
    var copy = {};
    Object.keys(headers).forEach(function (key) { copy[key] = headers[key]; });
    var hasAuthorization = Object.keys(copy).some(function (key) { return key.toLowerCase() === "authorization"; });
    if (hasAuthorization || (request.usedVariables || []).indexOf("$TOKEN") >= 0) {
      var authKey = Object.keys(copy).find(function (key) { return key.toLowerCase() === "authorization"; }) || "authorization";
      copy[authKey] = /^Bearer\s+/i.test(token) ? token : "Bearer " + token;
    }
    return json(copy);
  }

  function replayBodyText(request) {
    return request.requestBody === undefined ? "" : json(request.requestBody);
  }


  function replayInnerTabsHtml(test) {
    var active = replayTab(test);
    return '<nav class="replay-inner-tabs" aria-label="Dados do replay">' +
      '<button class="replay-inner-tab ' + (active === "token" ? "active" : "") + '" data-replay-tab="token">Token</button>' +
      '<button class="replay-inner-tab ' + (active === "body" ? "active" : "") + '" data-replay-tab="body">Body</button>' +
      '<button class="replay-inner-tab ' + (active === "headers" ? "active" : "") + '" data-replay-tab="headers">Headers</button></nav>';
  }

  function replayTabContentHtml(test, request) {
    var key = replayScopeKey(test);
    var active = replayTab(test);
    if (active === "headers") {
      return '<div class="replay-tab-panel"><div class="replay-panel-head"><b>Headers reenviados</b><span>JSON</span></div>' +
        '<textarea class="replay-textarea replay-editor-area" data-replay-headers spellcheck="false">' + e(replayHeadersText(request, test)) + '</textarea>' +
        '<p class="replay-note">Em ambiente controlado, o relatorio mantem o payload completo para permitir replay fiel.</p></div>';
    }
    if (active === "token") {
      var editing = !!replayUi.tokenEditing[key];
      if (editing) {
        var token = replayUi.tokenValue[key] || capturedTokenFor(test) || "";
        return '<div class="replay-tab-panel"><div class="replay-panel-head"><b>Editar token antes do replay</b><span>sessao local</span></div>' +
          '<label class="replay-token-field"><span>Bearer token</span><textarea class="replay-textarea replay-token-input" data-replay-token-input spellcheck="false">' + e(token) + '</textarea></label>' +
          '<div class="replay-token-actions"><button class="copy-button primary compact" data-replay-token-save>Salvar</button><button class="copy-button secondary compact" data-replay-token-cancel>Cancelar</button></div>' +
          '<p class="replay-note">O token editado fica apenas na memoria desta aba e e usado como Authorization no replay.</p></div>';
      }
      return '<div class="replay-tab-panel"><div class="replay-panel-head"><b>Token usado no replay</b><span>editavel</span></div>' +
        '<div class="replay-token-preview"><span>' + e(replayTokenPreview(test)) + '</span><button class="icon-wrap tight" data-replay-token-edit aria-label="Editar token" title="Editar token">' + svgIcon('<path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5z"></path>') + '</button></div>' +
        renovarTokenHtml(test) +
        '<p class="replay-note">Use isto quando quiser trocar o token antes de reenviar requests autenticadas.</p></div>';
    }
    // O rotulo era "Payload enviado no replay", e mentia: o textarea mostra o corpo
    // CAPTURADO, editavel, e a troca dos identificadores encadeados so acontece no
    // envio (montarPayload). Quem lia via o id velho na tela depois de reproduzir a
    // sequencia e concluia que o replay tinha reenviado o id errado.
    var encadeadas = (request.usedVariables || []).filter(function (ref) { return ref !== "$TOKEN"; });
    var nota = encadeadas.length
      ? 'Corpo como foi capturado. Os identificadores encadeados (' + e(encadeadas.join(", ")) +
        ') sao trocados <b>no envio</b> pelos valores que este replay obteve — por isso o numero acima nao muda na tela.'
      : 'Voce pode ajustar o corpo antes de enviar a request selecionada.';
    return '<div class="replay-tab-panel"><div class="replay-panel-head"><b>Corpo da request</b><span>capturado · editavel</span></div>' +
      '<textarea class="replay-textarea replay-editor-area body" data-replay-body spellcheck="false">' + e(replayBodyText(request)) + '</textarea>' +
      '<p class="replay-note">' + nota + '</p></div>';
  }

  // ---------- idade da captura ----------
  function idadeDaCaptura() {
    var quando = Date.parse(report.generatedAt);
    if (!quando) return "";
    var horas = Math.floor((Date.now() - quando) / 3600000);
    if (horas < 1) return "capturado agora ha pouco";
    if (horas < 24) return "capturado ha " + horas + (horas === 1 ? " hora" : " horas");
    var dias = Math.floor(horas / 24);
    return "capturado ha " + dias + (dias === 1 ? " dia" : " dias");
  }

  // ---------- sequencia em lista vertical ----------
  // "chamada" e a fase generica de quem o coletor nao conseguiu classificar.
  // Rotular um grupo de "CHAMADA" ou dizer "quebrou na chamada" nao informa nada,
  // entao a fase generica vira um rotulo neutro e some da nota.
  function faseNome(request) {
    return PHASE_LABELS[request.phase] || null;
  }

  function linhaHtml(test, request, selecionada) {
    var quebrou = request.id === test.failureRequestId && test.state === "failed";
    var ativa = selecionada && request.id === selecionada.id;
    var marcas = (request.generatedVariablePaths && Object.keys(request.generatedVariablePaths).length
        ? '<span class="seq-var">gera ' + e(Object.keys(request.generatedVariablePaths).join(", ")) + '</span>' : "") +
      ((request.usedVariables || []).length
        ? '<span class="seq-var">usa ' + e(request.usedVariables.join(", ")) + '</span>' : "") +
      (quebrou ? '<span class="seq-quebrou">quebrou aqui</span>' : "");
    return '<button class="seq-linha' + (quebrou ? " quebrou" : "") + '" type="button" data-request="' + e(request.id) + '"' +
      (ativa ? ' aria-current="true"' : "") + '>' +
      '<span class="seq-num">' + e(request.order) + '</span>' +
      '<span class="seq-metodo">' + e(request.method || "GET") + '</span>' +
      '<span class="seq-caminho" title="' + e(request.originalUrl || request.url || "") + '">' + e(chainedUrl(request)) + '</span>' +
      '<span class="seq-marcas">' + marcas + '</span>' +
      '<span class="seq-status">' + e(request.receivedStatus == null ? "—" : request.receivedStatus) + '</span>' +
      '</button>';
  }

  function chaveFase(test, request) {
    return replayScopeKey(test) + "::" + (request.phase || "generica");
  }

  function faseRecolhida(test, request) {
    // Tudo aberto por padrao: recolher e escolha do QA, nao estado inicial.
    return Boolean(state.fasesRecolhidas[chaveFase(test, request)]);
  }

  function sequenciaHtml(test, selecionada) {
    var requests = test.requests || [];
    if (!requests.length) return '<p class="empty-note">Nenhuma request capturada.</p>';

    // Agrupa em blocos contiguos de mesma fase, preservando a ordem do tempo.
    var blocos = [];
    requests.forEach(function (request) {
      var ultimo = blocos[blocos.length - 1];
      if (ultimo && ultimo.phase === request.phase) ultimo.requests.push(request);
      else blocos.push({ phase: request.phase, rotulo: faseNome(request), requests: [request] });
    });

    var linhas = blocos.map(function (bloco) {
      var recolhida = faseRecolhida(test, bloco.requests[0]);
      var temFalha = bloco.requests.some(function (r) {
        return r.id === test.failureRequestId && test.state === "failed";
      });
      var quantidade = bloco.requests.length;
      var cabecalho = '<button class="seq-fase" type="button" data-fase="' + e(chaveFase(test, bloco.requests[0])) + '"' +
        ' aria-expanded="' + (!recolhida) + '">' +
        '<span class="seq-fase-seta" aria-hidden="true">▾</span>' +
        '<span class="seq-fase-nome">' + e(bloco.rotulo || "Demais chamadas") + '</span>' +
        '<span class="seq-fase-conta">' + quantidade + (quantidade === 1 ? " chamada" : " chamadas") + '</span>' +
        (recolhida && temFalha ? '<span class="seq-quebrou">quebrou aqui</span>' : "") +
        '</button>';
      if (recolhida) return cabecalho;
      return cabecalho + bloco.requests.map(function (request) { return linhaHtml(test, request, selecionada); }).join("");
    }).join("");

    var falha = (test.requests || []).find(function (r) { return r.id === test.failureRequestId; });
    var faseDaFalha = falha && test.state === "failed" ? faseNome(falha) : null;
    var nota = requests.length + (requests.length === 1 ? " chamada" : " chamadas") +
      (faseDaFalha ? " · quebrou na " + faseDaFalha.toLowerCase() : "");

    return '<section class="card"><div class="card-head">' +
      '<h4 class="card-head-title">Sequencia capturada</h4>' +
      '<span class="card-head-sub">' + e(nota) + '</span></div>' +
      '<div class="seq-lista">' + linhas + '</div></section>';
  }

  // ---------- veredito honesto ----------
  function desfechoReplay(test, request) {
    var capturado = request ? request.receivedStatus : undefined;
    var entrada = replayState[replayKey(test, request)];
    var sequencia = replayUi.sequence[replayScopeKey(test)];

    if (sequencia && sequencia.loading) {
      return { estado: "executando", icone: "…", titulo: "Reproduzindo sequencia",
        texto: "Executando as chamadas capturadas em ordem.", replay: "—" };
    }
    if (!entrada) {
      return { estado: "inicial", icone: "›", titulo: "Pronto para reproduzir",
        texto: "Reenvie a chamada para confirmar se a API ainda se comporta como no teste.", replay: "—" };
    }
    if (entrada.loading) {
      return { estado: "executando", icone: "…", titulo: "Replay em andamento",
        texto: "Enviando a request pelo servidor local.", replay: "—" };
    }
    if (entrada.error || entrada.ok === false) {
      return { estado: "duvida", icone: "?", titulo: "Nao foi possivel confirmar",
        texto: "O replay nao chegou a receber resposta: " + (entrada.error || "erro desconhecido") + ".",
        replay: "—",
        alerta: { titulo: "O ambiente pode estar fora do ar",
          corpo: "Confirme se a aplicacao esta no ar e se essa URL e alcancavel a partir da sua maquina. Enquanto isso nao se resolve, o replay nao diz nada sobre o defeito." } };
    }

    var resposta = entrada.response || {};
    var atual = resposta.status;
    var naoAutorizado = atual === 401 || atual === 403;
    var eraNaoAutorizado = capturado === 401 || capturado === 403;

    // Gatilho estreito: so e suspeita de token quando o capturado NAO era 401/403.
    // Em teste de seguranca o 401 e o comportamento esperado e nao pode virar alarme.
    if (naoAutorizado && !eraNaoAutorizado) {
      return { estado: "duvida", icone: "?", titulo: "Nao foi possivel confirmar",
        texto: "O replay voltou " + atual + ", mas no teste esta chamada tinha devolvido " + capturado + ".",
        replay: atual,
        alerta: { titulo: "O token provavelmente expirou",
          corpo: "Troque o token na aba <b>Token</b> e reenvie, ou rode a suite de novo e reabra o FailLens para ter uma captura atual. " + idadeDaCaptura() + "." } };
    }

    var mesmoStatus = String(capturado) === String(atual);
    var atendeAgora = replayRequestMatchesExpectation(test, request, atual);
    var contrato = replayRequestExpectationKind(test, request) === "contract";

    if (contrato && atendeAgora) {
      return { estado: "corrigido", icone: "✓", titulo: "Contrato atendido agora",
        texto: "O replay retornou " + atual + ", dentro do contrato esperado. Vale reexecutar a suite para confirmar.", replay: atual };
    }
    if (mesmoStatus) {
      // "Erro reproduzido" so vale para a chamada que quebrou o teste. Nas demais
      // da sequencia o mesmo status e apenas a request repetindo o que ja fazia.
      var eACausadora = request && request.id === test.failureRequestId && test.state === "failed";
      return { estado: "reproduzido", icone: "!",
        titulo: eACausadora ? "Erro reproduzido" : "Request reproduzida",
        texto: contrato
          ? "A API retornou " + atual + " de novo, mas o contrato exige " + replayRequestExpectedLabel(test, request) + ". O defeito continua de pe."
          : eACausadora
            ? "A API devolveu " + atual + " de novo, igual ao capturado. O defeito continua de pe — pode printar esta tela."
            : "A request retornou " + atual + " de novo, igual ao capturado.",
        replay: atual };
    }
    return { estado: "mudou", icone: "≠", titulo: "Resultado mudou",
      texto: "O replay retornou " + atual + ", diferente do " + (capturado == null ? "—" : capturado) + " capturado. Alguma coisa mudou no ambiente desde a execucao.",
      replay: atual };
  }

  // Aviso de correlacao: propriedade do TESTE, nao do estado do replay. Fica
  // fora do desfechoReplay de proposito — la os return antecipados o engoliriam.
  // So aparece quando ha o que dizer: nos casos de alta confianca seria ruido.
  function alertaCorrelacao(test) {
    if (test.state !== "failed") return "";
    var c = test.failureRequestCorrelation || {};
    var erro = test.error || {};
    // AssertionError = o teste validou e reprovou. Qualquer outro nome (TypeError,
    // ReferenceError) = o teste quebrou sozinho, antes de validar coisa alguma.
    var quebrouSemValidar = Boolean(erro.name) && erro.name !== "AssertionError";
    var titulo = "";
    var corpo = "";
    if (quebrouSemValidar) {
      titulo = "O teste parou por um erro de codigo, nao por uma validacao.";
      corpo = "Nenhuma das chamadas abaixo reprovou: o teste quebrou antes de chegar a conclusao. " +
        "Quem precisa olhar isso e quem escreveu o teste, nao o desenvolvedor da API.";
    } else if (!test.failureRequestId) {
      titulo = "Nao deu para saber qual chamada quebrou o teste.";
      corpo = "Abra as chamadas na <b>Sequencia capturada</b> uma a uma ate achar a resposta que a validacao acima descreve.";
    } else if (c.citedBodyUnmatched) {
      titulo = "A resposta que a validacao descreve nao bate com a chamada aberta.";
      corpo = "Talvez a chamada certa seja outra: percorra a <b>Sequencia capturada</b> e compare com o texto da validacao.";
    } else {
      return "";
    }
    return '<div class="veredito-alerta atencao"><span class="veredito-alerta-icone" aria-hidden="true">!</span>' +
      '<div><b class="veredito-alerta-titulo">' + e(titulo) + '</b>' + corpo + '</div></div>';
  }

  function vereditoHtml(test, request) {
    var d = desfechoReplay(test, request);
    var capturado = request && request.receivedStatus != null ? request.receivedStatus : "—";
    return '<div class="veredito" data-estado="' + e(d.estado) + '">' +
      '<span class="veredito-icone" aria-hidden="true">' + e(d.icone) + '</span>' +
      '<div class="veredito-corpo">' +
        '<div class="veredito-titulo">' + e(d.titulo) + '</div>' +
        '<div class="veredito-texto">' + e(d.texto) + '</div>' +
        (d.alerta
          ? '<div class="veredito-alerta"><span class="veredito-alerta-icone" aria-hidden="true">!</span>' +
            '<div><b class="veredito-alerta-titulo">' + e(d.alerta.titulo) + '</b>' + d.alerta.corpo + '</div></div>'
          : "") +
        alertaCorrelacao(test) +
      '</div>' +
      '<div class="veredito-codigos">' +
        '<div><span>No teste</span><strong>' + e(capturado) + '</strong></div>' +
        '<div><span>Replay</span><strong>' + e(d.replay) + '</strong></div>' +
      '</div></div>';
  }

  // ---------- painel de resposta ----------
  function vistaResposta(test) {
    var escopo = replayScopeKey(test);
    var escolhida = replayUi.vista[escopo];
    var request = (test.requests || []).find(function (r) { return r.id === state.requestId; });
    var temEntrada = Boolean(replayState[replayKey(test, request)]);
    if (!temEntrada) return "teste";
    return escolhida || "replay";
  }

  // Destaca no JSON os valores citados pela assercao que quebrou. E heuristica
  // honesta: marcamos o que o proprio erro do teste menciona, sem inferir campo.
  function valoresDaFalha(test) {
    if (test.state !== "failed" || !test.error) return { textos: [], padroes: [] };
    var textos = [];
    var padroes = [];
    var actual = test.error.actual;
    // Booleano e numero curto nao ajudam: marcariam qualquer "true" do JSON.
    if (actual !== undefined && actual !== null && String(actual).length >= 3 &&
        String(actual) !== "true" && String(actual) !== "false") {
      textos.push(String(actual));
    }
    var mensagem = String(test.error.message || "");
    // Assercao com regex: o padrao diz exatamente o que o teste proibia ou
    // exigia. E a evidencia mais precisa que existe na mensagem.
    (mensagem.match(/\/(?:[^\/\\\n]|\\.){2,80}\/[gimsuy]*/g) || []).forEach(function (literal) {
      var fim = literal.lastIndexOf("/");
      var corpo = literal.slice(1, fim);
      var flags = literal.slice(fim + 1).replace(/[^gimsuy]/g, "");
      try {
        padroes.push(new RegExp(corpo, flags.indexOf("g") >= 0 ? flags : flags + "g"));
      } catch (_) { /* padrao invalido: ignoramos em silencio */ }
    });
    // Havendo regex, ela manda sozinha. O Chai imprime o corpo inteiro dentro da
    // mensagem, entao varrer aspas marcaria toda chave e todo valor do JSON —
    // pintando de vermelho justamente o que nao tem nada de errado.
    if (padroes.length) return { textos: [], padroes: padroes };

    // Sem regex, os trechos entre aspas sao o melhor sinal do valor observado.
    (mensagem.match(/'[^']{3,60}'|"[^"]{3,60}"/g) || []).forEach(function (t) {
      textos.push(t.slice(1, -1));
    });
    return {
      textos: textos.filter(function (v) { return v && v.length >= 3 && v.length <= 120; }),
      padroes: padroes,
    };
  }

  function jsonComDestaque(corpo, destaques) {
    var texto = e(json(corpo));
    if (!destaques) return texto;
    function marcar(alvo) {
      if (!alvo || texto.indexOf(alvo) < 0) return;
      texto = texto.split(alvo).join('<mark class="resp-marca">' + alvo + "</mark>");
    }
    (destaques.padroes || []).forEach(function (re) {
      var achados = texto.match(re);
      if (!achados) return;
      // Marca cada trecho distinto uma vez, sem reprocessar o que ja virou <mark>.
      Array.from(new Set(achados)).forEach(function (t) {
        if (t && t.indexOf("<mark") < 0) marcar(t);
      });
    });
    (destaques.textos || []).forEach(function (valor) { marcar(e(valor)); });
    return texto;
  }

  function colunaResposta(rotulo, status, corpo, tipoCopia, vazio, destaques) {
    var cabecalho = '<div class="resp-col-head"><span class="resp-col-title">' + e(rotulo) + '</span>' +
      (status == null ? "" : '<span class="status-chip ' + (Number(status) >= 400 ? "ko" : "ok") + '">' + e(status) + '</span>') +
      (tipoCopia ? '<button class="copy-button mini" data-copy-kind="' + tipoCopia + '" aria-label="Copiar JSON" title="Copiar JSON">' + COPY_ICON + '</button>' : "") +
      '</div>';
    var conteudo = vazio
      ? '<div class="resp-vazio"><div><b>' + e(vazio.titulo) + '</b><span>' + e(vazio.texto) + '</span></div></div>'
      : '<pre class="resp-json">' + jsonComDestaque(corpo, destaques || []) + '</pre>';
    return '<div class="resp-col">' + cabecalho + conteudo + '</div>';
  }

  // O que o teste afirmou e nao se confirmou. E a resposta direta para
  // "por que esta quebrando", sem o QA precisar caçar no JSON.
  function faixaAssercao(test, request) {
    if (test.state !== "failed" || !test.error) return "";
    if (!request || request.id !== test.failureRequestId) return "";
    var mensagem = String(test.error.message || "").split("\n")[0];
    if (!mensagem) return "";
    return '<div class="resp-assercao"><span class="resp-assercao-rotulo">Validacao que quebrou</span>' +
      '<code>' + e(mensagem) + '</code></div>';
  }

  function respostaHtml(test, request) {
    var entrada = replayState[replayKey(test, request)];
    var temEntrada = Boolean(entrada);
    var vista = vistaResposta(test);
    var resposta = entrada && entrada.response;

    var destaques = valoresDaFalha(test);

    function doTeste() {
      return colunaResposta("No teste", request && request.receivedStatus, request && request.responseBody, "captured-response",
        request && request.responseBody == null ? { titulo: "Resposta sem corpo", texto: "O status HTTP esta acima." } : null,
        destaques);
    }
    function doReplay() {
      if (!temEntrada) {
        return colunaResposta("Replay", null, null, null,
          { titulo: "Nada reproduzido ainda", texto: "Clique em Enviar request para reenviar a chamada e comparar." });
      }
      if (entrada.loading) {
        return colunaResposta("Replay", null, null, null, { titulo: "Enviando…", texto: "Aguardando a resposta do servidor." });
      }
      if (!resposta) {
        return colunaResposta("Replay", null, null, null,
          { titulo: "Sem resposta", texto: entrada.error || "O servidor nao respondeu." });
      }
      return colunaResposta("Replay", resposta.status, resposta.body, "replay-response",
        resposta.body == null ? { titulo: "Resposta sem corpo", texto: "O status HTTP esta acima." } : null,
        destaques);
    }

    var seletor = '<div class="resp-seletor" role="group" aria-label="Qual resposta mostrar">' +
      ["replay", "teste", "comparar"].map(function (v) {
        var rotulo = v === "replay" ? "Replay" : v === "teste" ? "No teste" : "Comparar";
        var desabilitado = v !== "teste" && !temEntrada;
        return '<button type="button" data-resp-vista="' + v + '" aria-pressed="' + (v === vista) + '"' +
          (desabilitado ? " disabled" : "") + '>' + rotulo + '</button>';
      }).join("") + '</div>';

    var corpo = vista === "teste" ? doTeste() : vista === "replay" ? doReplay() : doTeste() + doReplay();

    return '<section class="card painel"><div class="card-head">' +
      '<h4 class="card-head-title">Resposta</h4>' + seletor + botaoExpandir("resposta") + '</div>' +
      '<div class="painel-corpo">' + faixaAssercao(test, request) +
      '<div class="resp-grade' + (vista === "comparar" ? " duplo" : "") + '">' + corpo + '</div></div></section>';
  }

  // ---------- painel de request ----------
  function substituicaoHtml(test, request) {
    var subs = replaySubstitutionState(test)[request.id] || [];
    if (!subs.length) return "";
    return subs.map(function (item) {
      var origem = (test.requests || []).find(function (c) { return c.id === item.sourceRequestId; });
      var de = item.from == null ? "" : String(item.from);
      var para = item.to == null ? "" : String(item.to);
      // "762 → 771" se le sozinho; um numero solto obriga o leitor a adivinhar
      // qual dos dois ele esta vendo.
      var troca = de && para ? e(de) + " → " + e(para) : e(para || de);
      var alvo = item.ref ? e(String(item.ref)) : "Identificador";
      return '<div class="subst"><code>' + troca + '</code>' +
        '<span>' + alvo + ' trocado automaticamente no envio' +
        (origem
          ? ' — o registro do teste ja nao existe, entao vale o que ' +
            e(origem.method + " " + chainedUrl(origem)) + ' devolveu neste replay'
          : "") +
        '</span></div>';
    }).join("");
  }

  function botaoExpandir(alvo) {
    var atual = state.painelAmpliado;
    var ativo = atual === alvo;
    return '<button class="expandir" type="button" data-ampliar="' + alvo + '" aria-pressed="' + ativo + '"' +
      ' title="' + (ativo ? "Voltar os dois paineis ao mesmo tamanho" : "Ampliar este painel e recolher o outro") + '"' +
      ' aria-label="' + (ativo ? "Reduzir painel" : "Ampliar painel") + '">' + (ativo ? "⤡" : "⤢") + '</button>';
  }

  function requestHtml(test, request) {
    var chave = replayKey(test, request);
    var destrutivo = String(request.method || "").toUpperCase() === "DELETE";
    return '<section class="card painel" data-replay-form="' + e(chave) + '"><div class="card-head">' +
      '<h4 class="card-head-title">Request</h4>' +
      '<span class="card-head-sub">passo ' + e(request.order) + ' de ' + (test.requests || []).length + '</span>' +
      '<button class="acao-mini" type="button" data-copy-kind="curl" title="Copia esta chamada como comando cURL, para colar no chamado.">Copiar cURL</button>' +
      botaoExpandir("request") + '</div>' +
      '<div class="painel-corpo">' +
        '<div class="req-url"><select class="req-metodo" data-replay-method aria-label="Metodo HTTP">' + methodOptions(request.method || "GET") + '</select>' +
        '<input class="req-endereco" data-replay-url value="' + e(request.originalUrl || request.url || "") + '" aria-label="URL"></div>' +
        substituicaoHtml(test, request) +
        (destrutivo ? '<p class="aviso-destrutivo">Atencao: esta chamada apaga dados no ambiente.</p>' : "") +
        replayInnerTabsHtml(test) + replayTabContentHtml(test, request) +
      '</div></section>';
  }

  // ---------- montagem ----------
  function replayHtml(test, selectedRequest) {
    if (!selectedRequest) {
      return '<article class="card"><div class="card-body"><p class="diagnosis-body">Este teste nao capturou nenhuma request, entao nao ha o que reproduzir.</p></div></article>';
    }
    if (!localToken) {
      return '<article class="card"><div class="card-body"><h3 class="diagnosis-title">Replay disponivel apenas no modo localhost</h3>' +
        '<p class="diagnosis-body">Abra este relatorio com <code>npm run qa:replay:open</code>. O arquivo aberto direto no navegador nao consegue chamar o servidor local.</p></div></article>';
    }
    return '<div class="replay-shell" data-replay-shell>' +
      vereditoHtml(test, selectedRequest) +
      sequenciaHtml(test, selectedRequest) +
      '<div class="acoes">' +
        '<button class="acao-btn primaria" data-replay-send' +
        ' title="Reenvia apenas a chamada selecionada, com o que estiver nos campos abaixo.">Enviar esta request</button>' +
        '<button class="acao-btn" data-replay-sequence' +
        ' title="Reexecuta as chamadas capturadas na ordem original, ate a ultima da sequencia. O valor que uma request devolve entra automaticamente nas seguintes.">Reproduzir sequencia</button>' +
        '<button class="acao-btn" data-copiar-print' +
        ' title="Copia uma imagem da request e da resposta para colar no chamado. O conteudo rolavel entra inteiro e o token fica oculto.">' +
        CAMERA_ICON + ' Copiar print</button>' +
        '<button class="acao-btn" data-gerar-png' +
        ' title="Grava o PNG em reports/faillens/prints/ sem abrir janela de escolha de pasta.">' +
        CAMERA_ICON + ' Gerar PNG</button>' +
        '<button class="acao-btn" data-exportar-colecao' +
        ' title="Baixa a sequencia como colecao Postman v2.1 (.json), que o Postman abre nativamente e o Insomnia importa. Token e senha viram variaveis vazias.">' +
        'Exportar colecao</button>' +
        '<span class="acao-nota">Enviar reenvia a chamada de verdade. Nada sai daqui sem voce clicar.</span>' +
      '</div>' +
      '<div class="duo' + (state.painelAmpliado ? " ampliado-" + state.painelAmpliado : "") + '">' +
        requestHtml(test, selectedRequest) + respostaHtml(test, selectedRequest) + '</div>' +
      '</div>';
  }

  function statusBadgeHtml(test) {
    return '<span class="badge ' + e(test.state) + '">' + e(statusLabel(test.state)) + '</span>';
  }

  function renderDetail() {
    var item = selectedItem();
    if (!item) {
      detail.innerHTML = '<div class="empty-state"><div>Selecione um teste para reproduzir as requests.</div></div>';
      return;
    }
    var test = item.test;
    var requests = test.requests || [];
    var failure = failureRequest(test);
    if (!state.requestId || !requests.some(function (r) { return r.id === state.requestId; })) {
      state.requestId = failure ? failure.id : null;
    }
    var selecionada = requests.find(function (r) { return r.id === state.requestId; });
    var endpoint = failure
      ? '<span class="endpoint">' + e(report.project && report.project.name || "projeto") + ' / <span class="method">' + e(failure.method) + '</span> ' + e(chainedUrl(failure)) + '</span>'
      : '';
    detail.innerHTML = '<header class="detail-head">' +
      '<div class="detail-head-left"><h2>' + e(test.title) + '</h2>' +
      '<p class="detail-meta">' + endpoint + '</p></div>' +
      '<div class="detail-head-right">' + statusBadgeHtml(test) + '</div></header>' +
      replayHtml(test, selecionada);
  }

  function replayParseHeaders(value) {
    var headers = value ? JSON.parse(value) : {};
    if (!headers || typeof headers !== "object" || Array.isArray(headers)) throw new Error("Headers precisam ser um objeto JSON.");
    return headers;
  }

  function replayParseBody(value) {
    if (!value) return undefined;
    try { return JSON.parse(value); } catch (_) { return value; }
  }

  // ---------- print da dupla request/resposta ----------
  // Rasterizamos o proprio DOM por <foreignObject> de SVG: sem biblioteca
  // externa (o CSP bloquearia CDN) e sem reimplementar renderizacao, que e onde
  // html2canvas erra com color-mix e custom properties.
  var ROLAVEIS = ".resp-json, .replay-editor-area, .replay-token-preview, .seq-lista";

  function folhaDeEstiloInline() {
    var partes = [];
    for (var i = 0; i < document.styleSheets.length; i++) {
      try {
        var regras = document.styleSheets[i].cssRules;
        for (var j = 0; j < regras.length; j++) partes.push(regras[j].cssText);
      } catch (_) { /* folha inacessivel: ignora */ }
    }
    return partes.join("\n");
  }

  // O clone e mutado, nunca o DOM vivo: sem piscada na tela e sem estado para
  // restaurar se algo falhar no meio.
  function prepararClone(alvo, test, request) {
    var clone = alvo.cloneNode(true);

    // Cada painel toma a propria altura. Esticados lado a lado, o mais curto
    // ganha o vazio do mais longo — um terco da imagem em branco.
    clone.style.alignItems = "start";

    // Area rolavel mostra so o visivel. Um print com a linha que interessa
    // cortada e pior que print nenhum, porque ninguem percebe o corte.
    var vivos = alvo.querySelectorAll(ROLAVEIS);
    var clonados = clone.querySelectorAll(ROLAVEIS);
    for (var i = 0; i < vivos.length && i < clonados.length; i++) {
      var transborda = vivos[i].scrollHeight > vivos[i].clientHeight + 1;
      // Transbordou: fixa a altura do conteudo inteiro, senao o print corta.
      // Coube: solta a altura, senao a imagem herda a caixa vazia da tela.
      clonados[i].style.height = transborda ? vivos[i].scrollHeight + "px" : "auto";
      clonados[i].style.flex = "0 0 auto";
      clonados[i].style.minHeight = "0";
      clonados[i].style.maxHeight = "none";
      clonados[i].style.overflow = "visible";
      clonados[i].style.resize = "none";
    }

    // Textarea numa imagem nao e campo, e texto: como <pre> ele toma exatamente
    // a altura do conteudo, em vez de guardar a caixa vazia que tinha na tela.
    var editores = clone.querySelectorAll("textarea");
    for (var t = 0; t < editores.length; t++) {
      var bloco = document.createElement("pre");
      bloco.className = editores[t].className;
      bloco.style.cssText = "height:auto;min-height:0;margin:0;white-space:pre-wrap;word-break:break-word;overflow:visible";
      bloco.textContent = editores[t].value !== undefined ? editores[t].value : editores[t].textContent;
      editores[t].parentNode.replaceChild(bloco, editores[t]);
    }

    // O token e credencial de sessao: colado num chamado, vaza acesso.
    var previa = clone.querySelectorAll(".replay-token-preview span");
    for (var p = 0; p < previa.length; p++) previa[p].textContent = "Token ocultado no print";
    var campos = clone.querySelectorAll(".replay-token-input");
    for (var c = 0; c < campos.length; c++) campos[c].textContent = "Token ocultado no print";

    // Painel tem altura minima para a tela nao pular ao trocar de request. Na
    // imagem isso vira um terco de espaco em branco.
    var paineis = clone.querySelectorAll(".painel");
    for (var n = 0; n < paineis.length; n++) paineis[n].style.minHeight = "auto";

    // A URL vive num <input>: na imagem ela sai cortada na largura do campo, e
    // endereco cortado num chamado obriga o desenvolvedor a perguntar qual era.
    var enderecos = clone.querySelectorAll("[data-replay-url]");
    for (var u = 0; u < enderecos.length; u++) {
      var texto = document.createElement("div");
      texto.className = enderecos[u].className;
      texto.style.whiteSpace = "normal";
      texto.style.wordBreak = "break-all";
      texto.textContent = enderecos[u].value;
      enderecos[u].parentNode.replaceChild(texto, enderecos[u]);
    }

    // Controle que nao faz nada numa imagem so ocupa espaco e confunde quem le.
    var inuteis = clone.querySelectorAll("[data-ampliar], [data-copy-kind], .icon-wrap, .renovar-token");
    for (var x = 0; x < inuteis.length; x++) inuteis[x].remove();

    // Sem legenda, o desenvolvedor recebe dois JSON sem saber de que teste sao.
    var legenda = document.createElement("div");
    legenda.className = "print-legenda";
    legenda.innerHTML = '<b>' + e(test.title) + '</b><span>' +
      e((request && request.method) || "") + " " + e(caminhoDaUrl((request && (request.originalUrl || request.url)) || "")) +
      '</span>';
    clone.insertBefore(legenda, clone.firstChild);
    return clone;
  }

  function caminhoDaUrl(url) {
    try { return new URL(url).pathname; } catch (_) { return String(url); }
  }

  function rasterizarDupla(alvo, test, request) {
    var clone = prepararClone(alvo, test, request);
    // Medimos o clone ja expandido: a altura do elemento vivo nao serve mais.
    var palco = document.createElement("div");
    palco.style.cssText = "position:fixed;left:-99999px;top:0;width:" +
      Math.ceil(alvo.getBoundingClientRect().width) + "px";
    palco.appendChild(clone);
    document.body.appendChild(palco);
    var largura = Math.ceil(clone.getBoundingClientRect().width) || 1200;
    var altura = Math.ceil(clone.getBoundingClientRect().height) || 800;
    var markup = new XMLSerializer().serializeToString(clone);
    palco.remove();

    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + largura + '" height="' + altura + '">' +
      '<foreignObject width="100%" height="100%">' +
      '<div xmlns="http://www.w3.org/1999/xhtml" class="print-raiz"><style>' + folhaDeEstiloInline() + '</style>' +
      markup + '</div></foreignObject></svg>';

    return new Promise(function (resolve, reject) {
      var img = new Image();
      var limite = setTimeout(function () { reject(new Error("tempo esgotado ao gerar a imagem")); }, 15000);
      img.onload = function () {
        clearTimeout(limite);
        var canvas = document.createElement("canvas");
        // 2x para o texto continuar legivel quando ampliado no chamado.
        var escala = 2;
        canvas.width = largura * escala;
        canvas.height = altura * escala;
        var ctx = canvas.getContext("2d");
        ctx.scale(escala, escala);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob(function (blob) {
          if (blob) resolve(blob); else reject(new Error("nao foi possivel gerar o PNG"));
        }, "image/png");
      };
      img.onerror = function () { clearTimeout(limite); reject(new Error("o navegador recusou a imagem gerada")); };
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
    });
  }

  function baixarPng(blob, test) {
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = "faillens-" + String(test.title || "evidencia").replace(/[^a-z0-9]+/gi, "-").slice(0, 60) + ".png";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }

  // ---------- exportar coleção (Postman v2.1) ----------
  //
  // v2.1 em JSON, e nao YAML, porque colecao do Postman nao existe em YAML: o
  // formato e JSON por definicao. O unico YAML que os dois importam e OpenAPI,
  // que descreve endpoints — oito POST /cadastrar com corpos diferentes viram
  // uma operacao so, perdendo justamente a chamada que se quer reproduzir.
  // O Insomnia importa colecao Postman, entao um arquivo serve aos dois.
  var CHAVES_SECRETAS = /^(senha|password|client_?secret|secret|token|access_?token|refresh_?token|api_?key|jwt)$/i;

  function valorGeradoPor(test, ref) {
    var gerador = (test.requests || []).find(function (r) {
      return r.generatedVariablePaths && r.generatedVariablePaths[ref];
    });
    if (!gerador) return undefined;
    var valor = gerador.responseBody;
    var partes = String(gerador.generatedVariablePaths[ref]).split(".");
    for (var i = 0; i < partes.length; i += 1) {
      if (!valor || typeof valor !== "object") return undefined;
      valor = valor[partes[i]];
    }
    return ["string", "number", "boolean"].indexOf(typeof valor) >= 0 ? valor : undefined;
  }

  function nomeDeVariavel(ref) {
    return String(ref).replace(/^\$/, "").replace(/[^A-Za-z0-9_]/g, "_") || "VALOR";
  }

  // Troca o valor literal capturado pela variavel da colecao. Exportar o id cru
  // entrega uma colecao que so devolve 404: o registro morreu no cleanup.
  function comVariaveis(valor, trocas) {
    if (typeof valor === "string") {
      var saida = valor;
      trocas.forEach(function (t) { saida = saida.split(String(t.de)).join("{{" + t.para + "}}"); });
      return saida;
    }
    if (typeof valor === "number" || typeof valor === "boolean") {
      var achou = trocas.find(function (t) { return t.de === valor; });
      return achou ? "{{" + achou.para + "}}" : valor;
    }
    if (Array.isArray(valor)) return valor.map(function (item) { return comVariaveis(item, trocas); });
    if (valor && typeof valor === "object") {
      var objeto = {};
      Object.keys(valor).forEach(function (chave) {
        // Credencial nunca vai literal para um arquivo que sai da maquina.
        objeto[chave] = CHAVES_SECRETAS.test(chave)
          ? "{{" + chave.toLowerCase() + "}}"
          : comVariaveis(valor[chave], trocas);
      });
      return objeto;
    }
    return valor;
  }

  function itemDaColecao(test, request, trocas, segredos) {
    var url = String(request.originalUrl || request.url || "");
    var origem = "";
    try { origem = new URL(url).origin; } catch (_) {}
    var caminho = origem ? url.slice(origem.length) : url;
    var qs = request.requestQs || {};
    var busca = Object.keys(qs).map(function (chave) {
      return encodeURIComponent(chave) + "=" + encodeURIComponent(String(qs[chave]));
    }).join("&");

    var headers = [];
    Object.keys(request.requestHeaders || {}).forEach(function (chave) {
      var valor = String(request.requestHeaders[chave]);
      if (chave.toLowerCase() === "authorization") {
        valor = /^Bearer\s+/i.test(valor) ? "Bearer {{token}}" : "{{token}}";
      }
      headers.push({ key: chave, value: valor });
    });

    var item = {
      name: String(request.method || "GET") + " " + comVariaveis(caminho, trocas),
      request: {
        method: String(request.method || "GET").toUpperCase(),
        header: headers,
        url: "{{baseUrl}}" + comVariaveis(caminho, trocas) + (busca ? (caminho.indexOf("?") >= 0 ? "&" : "?") + busca : ""),
      },
    };

    if (request.requestAuth) {
      segredos.usuario = true;
      item.request.auth = {
        type: "basic",
        basic: [{ key: "username", value: "{{usuario}}" }, { key: "password", value: "{{senha}}" }],
      };
    }

    if (request.requestBody !== undefined && request.requestBody !== null) {
      var corpo = comVariaveis(request.requestBody, trocas);
      if (request.requestForm && corpo && typeof corpo === "object") {
        item.request.body = {
          mode: "urlencoded",
          urlencoded: Object.keys(corpo).map(function (chave) {
            return { key: chave, value: String(corpo[chave]) };
          }),
        };
      } else {
        var raw = typeof corpo === "string" ? corpo : JSON.stringify(corpo, null, 2);
        // Numero que virou variavel sai sem aspas: o corpo e template, e o
        // Postman resolve {{ID}} para 771 antes de enviar. Deixar "771" mudaria
        // o tipo do campo e o replay deixaria de ser fiel ao teste.
        trocas.forEach(function (t) {
          if (typeof t.de === "number") raw = raw.split('"{{' + t.para + '}}"').join("{{" + t.para + "}}");
        });
        item.request.body = { mode: "raw", raw: raw, options: { raw: { language: "json" } } };
      }
    }

    // Encadeamento: quem gera o id grava na variavel para as chamadas seguintes.
    var gera = Object.keys(request.generatedVariablePaths || {}).filter(function (ref) { return ref !== "$TOKEN"; });
    if (gera.length) {
      item.event = [{
        listen: "test",
        script: {
          type: "text/javascript",
          exec: ["var corpo = pm.response.json();"].concat(gera.map(function (ref) {
            var caminhoJs = String(request.generatedVariablePaths[ref]).split(".").map(function (p) {
              return "[" + JSON.stringify(p) + "]";
            }).join("");
            return 'pm.collectionVariables.set("' + nomeDeVariavel(ref) + '", corpo' + caminhoJs + ");";
          })),
        },
      }];
    }
    return item;
  }

  function postmanCollection(test) {
    var requests = test.requests || [];
    var trocas = [];
    var segredos = {};
    requests.forEach(function (r) {
      Object.keys(r.generatedVariablePaths || {}).forEach(function (ref) {
        if (ref === "$TOKEN" || trocas.some(function (t) { return t.ref === ref; })) return;
        var valor = valorGeradoPor(test, ref);
        if (valor !== undefined) trocas.push({ ref: ref, de: valor, para: nomeDeVariavel(ref) });
      });
    });

    var origem = "";
    for (var i = 0; i < requests.length && !origem; i += 1) {
      try { origem = new URL(String(requests[i].originalUrl || requests[i].url)).origin; } catch (_) {}
    }

    var itens = requests.map(function (r) { return itemDaColecao(test, r, trocas, segredos); });

    // Declara exatamente as variaveis que os itens usam, lendo o proprio JSON
    // gerado. Manter uma lista paralela a mao esquece a que foi acrescentada
    // depois — e variavel nao declarada e campo em branco no Postman, sem aviso.
    var variaveis = [{ key: "baseUrl", value: origem }];
    var declaradas = { baseUrl: true };
    var encontradas = JSON.stringify(itens).match(/\{\{([A-Za-z0-9_]+)\}\}/g) || [];
    encontradas.forEach(function (marca) {
      var nome = marca.slice(2, -2);
      if (declaradas[nome]) return;
      declaradas[nome] = true;
      variaveis.push({ key: nome, value: "" });
    });

    return {
      info: {
        name: (report.project && report.project.name ? report.project.name + " · " : "") + String(test.title || "Sequencia capturada"),
        schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
        description:
          "Sequencia capturada pelo FailLens em " + String(report.generatedAt || "") + ".\n\n" +
          "Credenciais e identificadores viraram variaveis: preencha token, usuario e senha antes de usar. " +
          "Os identificadores encadeados sao preenchidos sozinhos pela chamada que os gera.",
      },
      variable: variaveis,
      item: itens,
    };
  }

  function exportarColecao(test) {
    var texto = JSON.stringify(postmanCollection(test), null, 2);
    var blob = new Blob([texto], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = String(test.title || "faillens").replace(/[^a-z0-9]+/gi, "-").slice(0, 60) + ".postman_collection.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
    flash("Colecao baixada — importe no Postman ou no Insomnia");
  }

  function nomeDoPrint(test, request) {
    var partes = [String(test.title || "evidencia")];
    if (request && request.method) partes.push(request.method + "-" + caminhoDaUrl(request.originalUrl || request.url || ""));
    // O servidor reconstroi o nome a partir de caracteres seguros; aqui so
    // deixamos legivel. Sem carimbo de hora, dois prints do mesmo teste se
    // sobrescreveriam e o QA perderia a primeira evidencia sem perceber.
    return partes.join("-") + "-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "");
  }

  // Gravar direto no projeto evita a janela de escolha de pasta e mantem a
  // evidencia junto do relatorio que a originou. So o servidor local escreve.
  function gerarPng(test, request, botao) {
    var alvo = document.querySelector("[data-replay-shell] .duo");
    if (!alvo) return;
    var original = botao ? botao.innerHTML : "";
    if (botao) { botao.disabled = true; botao.textContent = "Gerando…"; }

    rasterizarDupla(alvo, test, request).then(function (blob) {
      return new Promise(function (resolve, reject) {
        var leitor = new FileReader();
        leitor.onload = function () { resolve(String(leitor.result)); };
        leitor.onerror = function () { reject(new Error("nao foi possivel ler a imagem")); };
        leitor.readAsDataURL(blob);
      });
    }).then(function (dataUrl) {
      return fetch("/__faillens/print?token=" + encodeURIComponent(localToken), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome: nomeDoPrint(test, request), png: dataUrl }),
      }).then(function (r) { return r.json(); });
    }).then(function (resultado) {
      if (!resultado || !resultado.ok) {
        flash("Nao deu para gravar: " + ((resultado && resultado.error) || "erro desconhecido"));
        return;
      }
      flash("PNG salvo em reports/faillens/" + resultado.relativo);
    }).catch(function (erro) {
      flash("Nao deu para gerar o PNG: " + String((erro && erro.message) || erro));
    }).then(function () {
      if (botao) { botao.disabled = false; botao.innerHTML = original; }
    });
  }

  function copiarPrint(test, request, botao) {
    var alvo = document.querySelector("[data-replay-shell] .duo");
    if (!alvo) return;
    var original = botao ? botao.innerHTML : "";
    if (botao) { botao.disabled = true; botao.textContent = "Gerando…"; }

    rasterizarDupla(alvo, test, request).then(function (blob) {
      // Nem todo navegador aceita imagem no clipboard; baixar o arquivo resolve
      // o mesmo problema e e melhor que um botao que nao faz nada.
      if (!navigator.clipboard || !window.ClipboardItem) {
        baixarPng(blob, test);
        flash("Print baixado (o navegador nao aceita imagem no clipboard)");
        return;
      }
      return navigator.clipboard.write([new ClipboardItem({ "image/png": blob })])
        .then(function () { flash("Print copiado — e so colar no chamado"); })
        .catch(function () {
          baixarPng(blob, test);
          flash("Print baixado (o clipboard foi recusado)");
        });
    }).catch(function (erro) {
      flash("Nao deu para gerar o print: " + String((erro && erro.message) || erro));
    }).then(function () {
      if (botao) { botao.disabled = false; botao.innerHTML = original; }
    });
  }

  // ---------- renovar token ----------
  // As candidatas vem do relatorio: sao as chamadas capturadas cuja RESPOSTA
  // traz um campo de token. Nada de anotacao no codigo do projeto — o metodo de
  // login de uma suite de API e um cy.request, e o servidor de replay roda em
  // Node puro, onde cy nao existe.
  function autenticacoes() {
    return (report && report.autenticacoes) || [];
  }
  function renovarTokenHtml(test) {
    var opcoes = autenticacoes();
    var estado = replayUi.renovacao[replayScopeKey(test)];

    if (!opcoes.length) {
      return '<div class="renovar-token vazio">' +
        '<b>Nenhuma chamada de autenticacao foi capturada.</b>' +
        '<span>Para renovar o token daqui, a chamada de login precisa passar por <code>cy.request</code> ' +
        'nesta execucao, ou o projeto precisa declarar <code>renovarToken</code> no <code>faillens.config.js</code>. ' +
        'Enquanto isso, cole um token novo pelo lapis acima.</span></div>';
    }

    var status = "";
    if (estado && estado.loading) status = '<span class="renovar-status">Renovando…</span>';
    else if (estado && estado.error) status = '<span class="renovar-status ruim">' + e(estado.error) + '</span>';
    else if (estado && estado.ok) status = '<span class="renovar-status bom">Token novo em uso.</span>';

    // Uma candidata vira botao direto; varias viram lista, porque so quem
    // conhece o projeto sabe qual sessao interessa.
    var controle = opcoes.length === 1
      ? '<button class="acao-mini" data-renovar-token="0">Gerar novo token</button>'
      : '<div class="renovar-lista">' + opcoes.map(function (opcao, indice) {
          return '<button class="acao-mini" data-renovar-token="' + indice + '" title="' + e(opcao.url) + '">' +
            e(rotuloAutenticacao(opcao)) + '</button>';
        }).join("") + '</div>';

    return '<div class="renovar-token">' + controle + status + '</div>';
  }
  function rotuloAutenticacao(opcao) {
    var caminho = String(opcao.url || "");
    try { caminho = new URL(caminho).pathname; } catch (_) { /* url relativa: usa como veio */ }
    return caminho || opcao.url;
  }

  function replayPayloadFor(test, request, form) {
    var methodField = form && form.querySelector("[data-replay-method]");
    var urlField = form && form.querySelector("[data-replay-url]");
    var headersField = form && form.querySelector("[data-replay-headers]");
    var bodyField = form && form.querySelector("[data-replay-body]");
    var method = methodField ? methodField.value : (request.method || "GET");
    var url = urlField ? urlField.value : (request.originalUrl || request.url || "");
    var headers = replayParseHeaders(headersField ? headersField.value.trim() : replayHeadersText(request, test));
    var body = replayParseBody(bodyField ? bodyField.value.trim() : replayBodyText(request));
    var token = replayTokenValue(test);
    var hasAuthorization = Object.keys(headers).some(function (key) { return key.toLowerCase() === "authorization"; });
    if (token && (hasAuthorization || (request.usedVariables || []).indexOf("$TOKEN") >= 0)) {
      var authKey = Object.keys(headers).find(function (key) { return key.toLowerCase() === "authorization"; }) || "authorization";
      headers[authKey] = /^Bearer\s+/i.test(token) ? token : "Bearer " + token;
    }
    var application = applyReplayVariables(test, request, { method: method, url: url, headers: headers, body: body }, replayVariableState(test));
    replaySubstitutionState(test)[request.id] = application.substitutions;
    // auth, form e qs vao como foram capturados: nao sao editaveis na tela e
    // mudam o que sai na rede. Omiti-los reenviava algo diferente do teste.
    if (request.requestAuth) application.payload.auth = request.requestAuth;
    if (request.requestForm) application.payload.form = true;
    if (request.requestQs) application.payload.qs = request.requestQs;
    return application.payload;
  }

  function sendReplayPayload(payload) {
    return fetch("/__faillens/replay?token=" + encodeURIComponent(localToken), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }).then(function (response) { return response.json(); });
  }

  // Le o token pelo caminho que o reporter descobriu (ex.: "access_token" ou
  // "data.jwt"). Sem isso teriamos que adivinhar o formato de cada provedor.
  function valorPorCaminho(objeto, caminho) {
    var atual = objeto;
    var partes = String(caminho || "").split(".");
    for (var i = 0; i < partes.length; i++) {
      if (!atual || typeof atual !== "object") return undefined;
      atual = atual[partes[i]];
    }
    return typeof atual === "string" || typeof atual === "number" ? String(atual) : undefined;
  }
  function renovarToken(test, indice) {
    var opcao = autenticacoes()[indice];
    if (!opcao) return;
    var escopo = replayScopeKey(test);
    replayUi.renovacao[escopo] = { loading: true };
    renderDetail();

    sendReplayPayload({
      method: opcao.method, url: opcao.url, headers: opcao.headers, body: opcao.body,
      auth: opcao.auth, form: opcao.form, qs: opcao.qs,
    }).then(function (resultado) {
      if (!resultado || !resultado.ok) {
        replayUi.renovacao[escopo] = { error: "A chamada de login falhou: " + ((resultado && resultado.error) || "sem resposta") + "." };
        renderDetail();
        return;
      }
      var resposta = resultado.response || {};
      if (resposta.status >= 400) {
        replayUi.renovacao[escopo] = { error: "O login respondeu " + resposta.status + ". Credenciais podem ter mudado." };
        renderDetail();
        return;
      }
      var token = valorPorCaminho(resposta.body, opcao.campo);
      if (!token) {
        replayUi.renovacao[escopo] = { error: "A resposta nao trouxe o campo " + (opcao.campo || "de token") + "." };
        renderDetail();
        return;
      }
      // Mesmo destino do token digitado a mao: memoria da aba, nunca disco.
      replayUi.tokenValue[escopo] = token;
      replayUi.renovacao[escopo] = { ok: true };
      renderDetail();
      flash("Token renovado");
    }).catch(function (erro) {
      replayUi.renovacao[escopo] = { error: String((erro && erro.message) || erro) };
      renderDetail();
    });
  }

  function runReplayRequest(test, request, form) {
    var key = replayKey(test, request);
    var payload = replayPayloadFor(test, request, form);
    replayState[key] = { loading: true };
    renderDetail();
    return sendReplayPayload(payload).then(function (result) {
      var token = result && result.response ? findTokenValue(result.response.body) : "";
      if (token) replayUi.tokenValue[replayScopeKey(test)] = token;
      rememberReplayVariables(test, request, result);
      replayState[key] = result;
      renderDetail();
      return result;
    }).catch(function (error) {
      replayState[key] = { ok: false, error: error.message || String(error) };
      renderDetail();
      return replayState[key];
    });
  }

  function runReplaySequence(item, form) {
    var test = item.test;
    var requests = test.requests || [];
    var scope = replayScopeKey(test);
    replayUi.sequence[scope] = { loading: true, index: 0, done: Object.create(null), runtimeFailureId: null };

    function focusSequenceResult() {
      var sequence = replayUi.sequence[scope];
      var target = requests.find(function (request) { return request.id === sequence.runtimeFailureId; });
      var reason = target ? "o Replay nao conseguiu concluir essa chamada" : "";
      if (!target && test.failureRequestId) {
        target = requests.find(function (request) { return request.id === test.failureRequestId; });
        if (target) reason = "ela contem a validacao que falhou no teste";
      }
      if (!target) {
        target = requests.find(function (request) {
          var entry = replayState[replayKey(test, request)];
          return entry && entry.response && !replayRequestMatchesExpectation(test, request, entry.response.status);
        });
        if (target) reason = "o resultado divergiu do esperado";
      }
      if (!target) {
        target = requests.find(function (request) { return request.id === state.requestId; }) || requests[0];
        if (target) reason = "e a chamada mais relevante para revisar";
      }
      sequence.completed = true;
      sequence.focusedRequestId = target && target.id;
      sequence.focusReason = reason;
      if (target) state.requestId = target.id;
      renderDetail();
      requestAnimationFrame(function () {
        var resultPanel = detail.querySelector(".replay-diagnostics");
        if (resultPanel) resultPanel.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }

    function next(index) {
      if (index >= requests.length) {
        replayUi.sequence[scope].loading = false;
        replayUi.sequence[scope].index = requests.length;
        focusSequenceResult();
        return Promise.resolve();
      }
      var request = requests[index];
      replayUi.sequence[scope].index = index;
      var selectedForm = request.id === state.requestId ? form : null;
      replayState[replayKey(test, request)] = { loading: true };
      renderDetail();
      return Promise.resolve().then(function () {
        return sendReplayPayload(replayPayloadFor(test, request, selectedForm));
      }).then(function (result) {
        var token = result && result.response ? findTokenValue(result.response.body) : "";
        if (token) replayUi.tokenValue[scope] = token;
        rememberReplayVariables(test, request, result);
        replayState[replayKey(test, request)] = result;
        replayUi.sequence[scope].done[request.id] = true;
        if (result && result.ok === false && !replayUi.sequence[scope].runtimeFailureId) {
          replayUi.sequence[scope].runtimeFailureId = request.id;
        }
        return next(index + 1);
      }).catch(function (error) {
        replayState[replayKey(test, request)] = { ok: false, error: error.message || String(error) };
        replayUi.sequence[scope].done[request.id] = true;
        replayUi.sequence[scope].loading = false;
        replayUi.sequence[scope].runtimeFailureId = request.id;
        focusSequenceResult();
      });
    }
    next(0);
  }


  function recolherLateral() {
    if (state.lateralRecolhida) return;
    state.lateralRecolhida = true;
    shell.classList.add("sidebar-collapsed");
    try { localStorage.setItem("faillens-sidebar-collapsed", "1"); } catch (_) {}
  }

  filterInput.addEventListener("input", function (event) {
    state.query = event.target.value;
    renderSidebar();
  });
  clearFilter.addEventListener("click", function () {
    state.query = "";
    filterInput.value = "";
    renderSidebar();
    filterInput.focus();
  });
  document.querySelector(".chips").addEventListener("click", function (event) {
    var button = event.target.closest("[data-mode]");
    if (!button) return;
    state.mode = button.dataset.mode;
    document.querySelectorAll("[data-mode]").forEach(function (node) { node.classList.toggle("active", node.dataset.mode === state.mode); });
    renderSidebar();
  });
  document.getElementById("sidebar-collapse").addEventListener("click", function () {
    var collapsed = shell.classList.toggle("sidebar-collapsed");
    state.lateralRecolhida = collapsed;
    try { localStorage.setItem("faillens-sidebar-collapsed", collapsed ? "1" : "0"); } catch (_) {}
  });
  document.getElementById("only-failures").addEventListener("click", function (event) {
    state.onlyFailures = !state.onlyFailures;
    event.currentTarget.setAttribute("aria-pressed", String(state.onlyFailures));
    renderSidebar();
  });
  function groupsSnapshot() {
    var groups = Object.create(null);
    all.forEach(function (item) { groups[item.spec.specPath] = true; });
    return groups;
  }
  document.getElementById("expand-all").addEventListener("click", function (event) {
    var allExpanded = Object.keys(groupsSnapshot()).every(function (path) { return !!state.expandedSpecs[path]; });
    Object.keys(groupsSnapshot()).forEach(function (path) { state.expandedSpecs[path] = !allExpanded; });
    // Os dois niveis andam juntos: recolher tudo e deixar os grupos abertos
    // deixaria o botao mentindo sobre o que fez.
    var prefixo = prefixoComumDosSpecs(all);
    Object.keys(groupsSnapshot()).forEach(function (path) {
      state.expandedGroups[grupoDoSpec(path, prefixo)] = !allExpanded;
    });
    event.currentTarget.textContent = allExpanded ? "Expandir tudo" : "Recolher tudo";
    renderSidebar();
  });
  sidebar.addEventListener("click", function (event) {
    var groupToggle = event.target.closest("[data-group-toggle]");
    if (groupToggle) {
      var grupo = groupToggle.dataset.groupToggle;
      state.expandedGroups[grupo] = !state.expandedGroups[grupo];
      renderSidebar();
      return;
    }
    var specToggle = event.target.closest("[data-spec-toggle]");
    if (specToggle) {
      var path = specToggle.dataset.specToggle;
      state.expandedSpecs[path] = !state.expandedSpecs[path];
      renderSidebar();
      return;
    }
    var passedToggle = event.target.closest("[data-passed-toggle]");
    if (passedToggle) {
      var key = passedToggle.dataset.passedToggle;
      state.passedShown[key] = !state.passedShown[key];
      renderSidebar();
      return;
    }
    var button = event.target.closest("[data-test]");
    if (!button) return;
    state.selected = button.dataset.test;
    state.requestId = null;
    renderSidebar();
  });
  detail.addEventListener("click", function (event) {
    var current = selectedItem();
    if (!current) return;

    var ampliarBtn = event.target.closest("[data-ampliar]");
    if (ampliarBtn) {
      var alvo = ampliarBtn.dataset.ampliar;
      state.painelAmpliado = state.painelAmpliado === alvo ? null : alvo;
      renderDetail();
      return;
    }
    var faseBtn = event.target.closest("[data-fase]");
    if (faseBtn) {
      var chave = faseBtn.dataset.fase;
      state.fasesRecolhidas[chave] = !state.fasesRecolhidas[chave];
      renderDetail();
      return;
    }
    var vistaBtn = event.target.closest("[data-resp-vista]");
    if (vistaBtn) {
      replayUi.vista[replayScopeKey(current.test)] = vistaBtn.dataset.respVista;
      renderDetail();
      return;
    }
    var replayTabButton = event.target.closest("[data-replay-tab]");
    if (replayTabButton) {
      replayUi.tab[replayScopeKey(current.test)] = replayTabButton.dataset.replayTab;
      renderDetail();
      return;
    }
    var png = event.target.closest("[data-gerar-png]");
    if (png) {
      var alvoPng = (current.test.requests || []).find(function (r) { return r.id === state.requestId; })
        || failureRequest(current.test);
      gerarPng(current.test, alvoPng, png);
      return;
    }
    var exportar = event.target.closest("[data-exportar-colecao]");
    if (exportar) {
      exportarColecao(current.test);
      return;
    }
    var print = event.target.closest("[data-copiar-print]");
    if (print) {
      var alvoPrint = (current.test.requests || []).find(function (r) { return r.id === state.requestId; })
        || failureRequest(current.test);
      copiarPrint(current.test, alvoPrint, print);
      return;
    }
    var renovar = event.target.closest("[data-renovar-token]");
    if (renovar) {
      renovarToken(current.test, Number(renovar.dataset.renovarToken));
      return;
    }
    var replayTokenEdit = event.target.closest("[data-replay-token-edit]");
    if (replayTokenEdit) {
      replayUi.tokenEditing[replayScopeKey(current.test)] = true;
      replayUi.tab[replayScopeKey(current.test)] = "token";
      renderDetail();
      return;
    }
    var replayTokenCancel = event.target.closest("[data-replay-token-cancel]");
    if (replayTokenCancel) {
      replayUi.tokenEditing[replayScopeKey(current.test)] = false;
      replayUi.tab[replayScopeKey(current.test)] = "token";
      renderDetail();
      return;
    }
    var replayTokenSave = event.target.closest("[data-replay-token-save]");
    if (replayTokenSave) {
      var form = replayTokenSave.closest("[data-replay-form]");
      var tokenInput = form && form.querySelector("[data-replay-token-input]");
      replayUi.tokenValue[replayScopeKey(current.test)] = tokenInput ? tokenInput.value.trim() : "";
      replayUi.tokenEditing[replayScopeKey(current.test)] = false;
      replayUi.tab[replayScopeKey(current.test)] = "token";
      renderDetail();
      return;
    }
    var replaySequence = event.target.closest("[data-replay-sequence]");
    if (replaySequence) {
      recolherLateral();
      runReplaySequence(current, replaySequence.closest("[data-replay-shell]"));
      return;
    }
    var replaySend = event.target.closest("[data-replay-send]");
    if (replaySend) {
      var alvo = (current.test.requests || []).find(function (r) { return r.id === state.requestId; });
      var formulario = detail.querySelector("[data-replay-form]");
      if (!alvo || !formulario || !localToken) return;
      recolherLateral();
      replayUi.vista[replayScopeKey(current.test)] = "replay";
      try {
        runReplayRequest(current.test, alvo, formulario);
      } catch (error) {
        replayState[replayKey(current.test, alvo)] = { ok: false, error: error.message || String(error) };
        renderDetail();
      }
      return;
    }
    var requestButton = event.target.closest("[data-request]");
    if (requestButton) {
      state.requestId = requestButton.dataset.request;
      renderDetail();
      return;
    }
    var copyButton = event.target.closest("[data-copy-kind]");
    if (!copyButton) return;
    var selecionada = (current.test.requests || []).find(function (r) { return r.id === state.requestId; });
    var kind = copyButton.dataset.copyKind;
    if (kind === "curl") copy(selecionada ? selecionada.curl : "", copyButton);
    else if (kind === "captured-response") copy(selecionada ? json(selecionada.responseBody) : "", copyButton);
    else if (kind === "replay-response") {
      var entrada = selecionada ? replayState[replayKey(current.test, selecionada)] : null;
      copy(entrada && entrada.response ? json(entrada.response.body) : "", copyButton);
    }
  });
  document.getElementById("theme-toggle").addEventListener("click", function () {
    // Sem carimbo o tema vem do sistema; sem consultar a media query o primeiro
    // clique escolheria o tema que ja esta valendo e pareceria nao fazer nada.
    var atual = document.documentElement.dataset.theme ||
      (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
    var next = atual === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("faillens-theme", next); } catch (_) {}
  });
  try {
    var savedTheme = localStorage.getItem("faillens-theme");
    if (savedTheme === "light" || savedTheme === "dark") document.documentElement.dataset.theme = savedTheme;
    if (localStorage.getItem("faillens-sidebar-collapsed") === "1") {
      shell.classList.add("sidebar-collapsed");
      state.lateralRecolhida = true;
    }
  } catch (_) {}
  if (localToken && window.EventSource) {
    var lifecycle = new EventSource("/__faillens/events?token=" + encodeURIComponent(localToken));
    window.addEventListener("pagehide", function () { lifecycle.close(); }, { once: true });
  }
  var faixaIdade = document.getElementById("capture-age");
  if (faixaIdade) faixaIdade.textContent = idadeDaCaptura();
  document.querySelectorAll("[data-mode]").forEach(function (node) { node.classList.toggle("active", node.dataset.mode === state.mode); });
  var botaoFalhas = document.getElementById("only-failures");
  if (botaoFalhas) botaoFalhas.setAttribute("aria-pressed", String(state.onlyFailures));
  renderSidebar();
})();
`;
