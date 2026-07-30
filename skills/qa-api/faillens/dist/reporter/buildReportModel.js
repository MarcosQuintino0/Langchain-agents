"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inferMainRequest = inferMainRequest;
exports.inferFailureRequest = inferFailureRequest;
exports.buildReportModel = buildReportModel;
const curlGenerator_1 = require("../collector/curlGenerator");
const sensitiveMask_1 = require("../collector/sensitiveMask");
const format_1 = require("../utils/format");
const parseAssertionError_1 = require("./diagnostics/parseAssertionError");
const VERSION = "0.1.0-replay.1";
function numeric(value) {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && /^\d{3}$/.test(value.trim()))
        return Number(value);
    return undefined;
}
function isSafeJsonPath(value) {
    return value.split(".").every((part) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(part));
}
// "Chamada validada pelo teste": o sinal determin\u00edstico mais forte \u00e9 o request
// cujo status recebido \u00e9 igual ao 'actual' afirmado pela asser\u00e7\u00e3o. Depois disso,
// preferimos m\u00e9todos de muta\u00e7\u00e3o e a ordem. Sem palavras de t\u00edtulo nem nomes de
// endpoint \u2014 funciona em qualquer API e qualquer idioma.
function inferMainRequest(test, ruleRefs = []) {
    if (!test.requests.length)
        return undefined;
    const actual = numeric(test.error?.actual);
    const operations = new Set(ruleRefs
        .filter((ref) => ref.resolved && typeof ref.rule?.attributes.operation === "string")
        .map((ref) => String(ref.rule?.attributes.operation).toUpperCase()));
    const contractOperation = operations.size === 1 ? Array.from(operations)[0] : undefined;
    let winner = test.requests[0];
    let winnerScore = -Infinity;
    test.requests.forEach((request, index) => {
        let score = 0;
        if (contractOperation && request.method === contractOperation)
            score += 100 + index * 0.02;
        if (actual !== undefined && request.receivedStatus === actual)
            score += 50;
        if (request.method === "DELETE" && test.requests.slice(index + 1).some((next) => next.method === "GET" && next.receivedStatus === 404))
            score += 60;
        if (["POST", "PUT", "PATCH", "DELETE"].includes(request.method))
            score += 5;
        score -= index * 0.01; // empate: a a\u00e7\u00e3o costuma vir antes da verifica\u00e7\u00e3o
        if (score > winnerScore) {
            winner = request;
            winnerScore = score;
        }
    });
    return winner;
}
// O Chai escapa as aspas ao imprimir uma string dentro da mensagem de erro.
// Comparar sem barras normaliza os dois lados sem depender do estilo de escape.
const semBarras = (valor) => String(valor == null ? "" : valor).split("\\").join("");
// Quando a mensagem da assercao cita o corpo de uma resposta, essa e a request
// de que ela fala. E evidencia direta, mais forte que o carimbo de
// latestCompletedRequestId (hooks.js), que guarda apenas a ultima request
// concluida e erra sempre que a validacao roda depois de uma chamada de
// verificacao — o caso "valida o erro do PUT so depois de conferir que o
// registro nao mudou".
function correlacionarPorCorpo(test) {
    const mensagem = semBarras(test.error?.message);
    if (!mensagem)
        return { citouCorpo: false, casam: [] };
    // A assercao esta falando de um corpo estruturado? Serve para distinguir
    // "nao havia evidencia" de "havia evidencia e ela nao bateu com nada".
    // Mensagem truncada pelo Chai nao conta: o corpo deixa de casar por um
    // motivo inocente, e tratar isso como divergencia gera alarme falso.
    const truncada = /…|\.\.\.'/.test(mensagem);
    const citouCorpo = !truncada && /expected\s+'?[[{]/.test(mensagem);
    const casam = (test.requests || []).filter((request) => {
        let corpo;
        try {
            corpo = semBarras(JSON.stringify(request.responseBody));
        }
        catch {
            return false; // corpo nao serializavel nunca decide
        }
        // Corpo curto (null, {}, "", um status solto) casaria com varias
        // requests por coincidencia: o tamanho e o que separa evidencia de acaso.
        return corpo.length >= 20 && mensagem.includes(corpo);
    });
    return { citouCorpo, casam };
}
function inferFailureRequestByBody(test) {
    const { casam } = correlacionarPorCorpo(test);
    // Ambiguidade nao decide: duas respostas iguais nao provam qual quebrou.
    return casam.length === 1 ? casam[0] : undefined;
}
function inferFailureRequest(test) {
    const byId = new Map(test.requests.map((request) => [request.id, request]));
    const porCorpo = inferFailureRequestByBody(test);
    if (porCorpo)
        return { request: porCorpo, confidence: "high", strategy: "assertion-body" };
    const failedAssertion = (test.assertions || []).find((assertion) => assertion.state === "failed" && assertion.requestId);
    if (failedAssertion?.requestId && byId.has(failedAssertion.requestId)) {
        // "medium" e nao "high": o carimbo vem da ultima request concluida, e
        // medimos que ele erra quando a assercao roda depois de outra chamada.
        return { request: byId.get(failedAssertion.requestId), confidence: "medium", strategy: "assertion-request" };
    }
    const errored = test.requests.find((request) => request.error);
    if (errored)
        return { request: errored, confidence: "high", strategy: "request-error" };
    const actual = numeric(test.error?.actual);
    if (actual !== undefined) {
        const matches = test.requests.filter((request) => request.receivedStatus === actual);
        if (matches.length === 1)
            return { request: matches[0], confidence: "medium", strategy: "status-match" };
    }
    if (test.requests.length === 1)
        return { request: test.requests[0], confidence: "medium", strategy: "status-match" };
    return { confidence: "low", strategy: "unavailable" };
}
function maskError(error, maskConfig) {
    if (!error)
        return undefined;
    if (!(0, sensitiveMask_1.hasMaskRules)(maskConfig))
        return error;
    const parsed = (0, parseAssertionError_1.parseAssertionError)(error, maskConfig);
    return {
        ...parsed,
        message: (0, sensitiveMask_1.maskSensitiveText)(error.message, maskConfig),
        stack: error.stack ? (0, sensitiveMask_1.maskSensitiveText)(error.stack, maskConfig) : undefined,
        expected: (0, sensitiveMask_1.maskSensitiveData)(parsed.expected, maskConfig),
        actual: (0, sensitiveMask_1.maskSensitiveData)(parsed.actual, maskConfig),
    };
}
const TOKEN_KEY = /^(access[_-]?token|id[_-]?token|refresh[_-]?token|token|jwt)$/i;
// Nome shell-safe derivado da CHAVE real do campo: camelCase -> SNAKE_CASE.
function shellNameFromKey(key) {
    const snake = key
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .toUpperCase();
    return snake || "VALUE";
}
function collectScalars(value) {
    const out = [];
    const visited = new Set();
    const walk = (node, path) => {
        if (!node || typeof node !== "object" || visited.has(node))
            return;
        visited.add(node);
        for (const [key, child] of Object.entries(node)) {
            const nextPath = [...path, key];
            if (typeof child === "string" || typeof child === "number") {
                const text = String(child);
                if (text && text !== "***" && !/^<.*>$/.test(text))
                    out.push({ path: nextPath.join("."), key, value: text });
            }
            else {
                walk(child, nextPath);
            }
        }
    };
    walk(value, []);
    return out;
}
// Localiza um campo de token na resposta mesmo que o VALOR esteja mascarado:
// a captura é feita por caminho (jq), então só precisamos da chave/caminho.
function findTokenField(value) {
    let result;
    const visited = new Set();
    const walk = (node, path) => {
        if (result || !node || typeof node !== "object" || visited.has(node))
            return;
        visited.add(node);
        for (const [key, child] of Object.entries(node)) {
            const nextPath = [...path, key];
            if ((typeof child === "string" || typeof child === "number") && TOKEN_KEY.test(key)) {
                result = { path: nextPath.join(".") };
                return;
            }
            walk(child, nextPath);
        }
    };
    walk(value, []);
    return result;
}
function usesBearer(request) {
    return Object.entries(request.requestHeaders || {}).some(([key, value]) => /authorization/i.test(key) && /bearer/i.test(String(value)));
}
function requestText(request) {
    let body = "";
    try {
        body = JSON.stringify(request.requestBody ?? null);
    }
    catch {
        body = String(request.requestBody ?? "");
    }
    return { url: request.url || "", body };
}
function appearsIn(text, value) {
    const encoded = encodeURIComponent(value);
    return text.url.includes(value) || text.url.includes(encoded) || text.body.includes(value);
}
// Detecção 100% determinística: um valor da resposta vira variável APENAS se
// reaparecer literalmente em um request posterior (encadeamento real). Tokens
// são o único caso especial — costumam vir mascarados, então casamos pela
// chave (token/jwt/...) quando algum request seguinte usa Authorization: Bearer.
function computeChain(requests) {
    const used = requests.map(() => []);
    const generated = requests.map(() => []);
    const takenNames = new Set();
    const requestTexts = requests.map(requestText);
    const bearerUsage = requests.map(usesBearer);
    const requestOffsets = [];
    const requestChunks = requestTexts.map((text) => `${text.url}\n${text.body}\u0000`);
    let textLength = 0;
    for (const chunk of requestChunks) {
        requestOffsets.push(textLength);
        textLength += chunk.length;
    }
    const allRequestText = requestChunks.join("");
    const bearerAfter = requests.map(() => false);
    let laterBearer = false;
    for (let index = requests.length - 1; index >= 0; index -= 1) {
        bearerAfter[index] = laterBearer;
        laterBearer ||= bearerUsage[index];
    }
    const uniqueName = (base) => {
        let name = base || "VALUE";
        let suffix = 2;
        while (takenNames.has(name))
            name = `${base}_${suffix++}`;
        takenNames.add(name);
        return name;
    };
    const availableValues = new Set();
    const variableUses = new Map();
    let tokenAvailable = false;
    const requestIndexAt = (position) => {
        let low = 0;
        let high = requestOffsets.length - 1;
        while (low <= high) {
            const middle = (low + high) >>> 1;
            if (requestOffsets[middle] <= position)
                low = middle + 1;
            else
                high = middle - 1;
        }
        return Math.max(0, high);
    };
    const findUses = (value, sourceIndex) => {
        const indexes = new Set();
        const futureOffset = sourceIndex + 1 < requestOffsets.length
            ? requestOffsets[sourceIndex + 1]
            : allRequestText.length;
        const encoded = encodeURIComponent(value);
        for (const needle of encoded === value ? [value] : [value, encoded]) {
            let position = allRequestText.indexOf(needle, futureOffset);
            while (position >= 0) {
                const requestIndex = requestIndexAt(position);
                if (requestIndex > sourceIndex && appearsIn(requestTexts[requestIndex], value))
                    indexes.add(requestIndex);
                position = allRequestText.indexOf(needle, requestOffsets[requestIndex] + requestChunks[requestIndex].length);
            }
        }
        return Array.from(indexes).sort((left, right) => left - right);
    };
    requests.forEach((request, index) => {
        const scalars = collectScalars(request.responseBody);
        const newVars = [];
        const tokenField = findTokenField(request.responseBody);
        if (tokenField && isSafeJsonPath(tokenField.path) && bearerAfter[index] && !tokenAvailable) {
            const name = uniqueName("TOKEN");
            const variable = { name, ref: `$${name}`, path: tokenField.path, value: undefined, kind: "token" };
            variableUses.set(variable, bearerUsage.flatMap((uses, requestIndex) => uses && requestIndex > index ? [requestIndex] : []));
            newVars.push(variable);
        }
        scalars.forEach((scalar) => {
            if (scalar.value.length < 3)
                return;
            if (!isSafeJsonPath(scalar.path))
                return;
            if (availableValues.has(scalar.value) || newVars.some((item) => item.value === scalar.value))
                return;
            const useIndexes = findUses(scalar.value, index);
            if (!useIndexes.length)
                return;
            const name = uniqueName(shellNameFromKey(scalar.key));
            const variable = { name, ref: `$${name}`, path: scalar.path, value: scalar.value, kind: "value" };
            variableUses.set(variable, useIndexes);
            newVars.push(variable);
        });
        newVars.forEach((variable) => {
            generated[index].push(variable);
            for (const requestIndex of variableUses.get(variable) || [])
                used[requestIndex].push(variable);
            if (variable.kind === "token")
                tokenAvailable = true;
            else if (variable.value !== undefined)
                availableValues.add(variable.value);
        });
    });
    return { used, generated };
}
function annotateRequests(test, main, chain) {
    const mainIndex = main ? test.requests.findIndex((request) => request.id === main.id) : -1;
    const { used, generated } = chain;
    test.requests.forEach((request, index) => {
        if (request.id === main?.id)
            request.phase = "validacao";
        else if (mainIndex >= 0 && index < mainIndex)
            request.phase = "preparacao";
        else if (index > mainIndex && request.method === "GET")
            request.phase = "verificacao";
        else if (index > mainIndex && request.method === "DELETE")
            request.phase = "limpeza";
        else
            request.phase = "chamada";
        request.usedVariables = used[index].map((item) => item.ref);
        request.generatedVariables = generated[index].map((item) => item.ref);
        request.generatedVariablePaths = Object.fromEntries(generated[index].map((item) => [item.ref, item.path]));
    });
}
function sanitizeRequest(request, maskConfig) {
    if (!(0, sensitiveMask_1.hasMaskRules)(maskConfig)) {
        return {
            ...request,
            curl: (0, curlGenerator_1.generateCurl)({
                method: request.method,
                url: request.url,
                headers: request.requestHeaders,
                body: request.requestBody,
            }, false),
        };
    }
    const sanitized = {
        ...request,
        url: (0, sensitiveMask_1.maskUrl)(request.url, maskConfig),
        originalUrl: request.originalUrl ? (0, sensitiveMask_1.maskUrl)(request.originalUrl, maskConfig) : undefined,
        requestHeaders: (0, sensitiveMask_1.maskSensitiveData)(request.requestHeaders || {}, maskConfig),
        requestBody: (0, sensitiveMask_1.maskSensitiveData)(request.requestBody, maskConfig),
        responseHeaders: (0, sensitiveMask_1.maskSensitiveData)(request.responseHeaders || {}, maskConfig),
        responseBody: (0, sensitiveMask_1.maskSensitiveData)(request.responseBody, maskConfig),
        redirects: request.redirects?.map((redirect) => ({
            statusCode: redirect.statusCode,
            location: (0, sensitiveMask_1.maskUrl)(redirect.location, maskConfig),
        })),
        error: maskError(request.error, maskConfig),
    };
    sanitized.curl = (0, curlGenerator_1.generateCurl)({
        method: sanitized.method,
        url: sanitized.url,
        headers: sanitized.requestHeaders,
        body: sanitized.requestBody,
    }, maskConfig);
    return sanitized;
}
function prepareAssertions(source, error, maskConfig) {
    if (source.assertions?.length) {
        if (!(0, sensitiveMask_1.hasMaskRules)(maskConfig)) {
            return source.assertions.map((assertion, index) => ({
                ...assertion,
                id: assertion.id || `assertion-${index + 1}`,
                title: assertion.title || "Assertion observada",
            }));
        }
        return source.assertions.map((assertion, index) => ({
            ...assertion,
            id: assertion.id || `assertion-${index + 1}`,
            title: (0, sensitiveMask_1.maskSensitiveText)(assertion.title || "Assertion observada", maskConfig),
            message: assertion.message
                ? (0, sensitiveMask_1.maskSensitiveText)(assertion.message, maskConfig)
                : undefined,
            expected: (0, sensitiveMask_1.maskSensitiveData)(assertion.expected, maskConfig),
            actual: (0, sensitiveMask_1.maskSensitiveData)(assertion.actual, maskConfig),
        }));
    }
    if (!error)
        return [];
    return [{
            id: "assertion-failure",
            title: error.assertionMessage || "Assertion principal",
            state: "failed",
            message: error.message,
            expected: error.expected,
            actual: error.actual,
            file: error.file,
            line: error.line,
            column: error.column,
        }];
}
function resolveStatusExpectation(test, failure) {
    let expectation = test.statusExpectation
        ? { source: "asserted", ...test.statusExpectation }
        : undefined;
    if (!expectation) {
        const statusAssertion = test.assertions?.find((assertion) => assertion.target === "status");
        const expected = numeric(statusAssertion?.expected);
        if (expected !== undefined) {
            expectation = { type: "exact", label: String(expected), expected, source: "asserted" };
        }
    }
    if (!expectation) {
        const expected = numeric(test.error?.expected);
        const actual = numeric(test.error?.actual);
        if (expected !== undefined && actual !== undefined) {
            expectation = { type: "exact", label: String(expected), expected, source: "asserted" };
        }
    }
    if (!expectation)
        return undefined;
    const actual = failure?.receivedStatus;
    if (actual === undefined)
        return expectation;
    const matched = expectation.type === "exact"
        ? actual === expectation.expected
        : expectation.type === "set"
            ? Boolean(expectation.values?.includes(actual))
            : (expectation.min === undefined || actual >= expectation.min)
                && (expectation.max === undefined || actual <= expectation.max);
    return { ...expectation, actual, matched };
}
// A chamada de autenticacao se identifica sozinha: e aquela cuja RESPOSTA traz
// um campo de token. Nao precisa de anotacao no codigo nem de convencao de nome
// — e por isso funciona em qualquer projeto, em qualquer idioma.
//
// Anotar o metodo de login do projeto e chamar a funcao anotada nao e uma opcao:
// em suite de API esse metodo e um `cy.request`, e o servidor de replay roda em
// Node puro, onde `cy` nao existe.
function descobrirAutenticacoes(tests, configurada) {
    const candidatas = [];
    const vistas = new Set();

    // A declarada no faillens.config.js vem primeiro: e escolha explicita do
    // projeto e vale mais que qualquer descoberta.
    if (configurada && typeof configurada === "object" && typeof configurada.url === "string") {
        candidatas.push({
            origem: "config",
            method: String(configurada.method || "POST").toUpperCase(),
            url: configurada.url,
            headers: (0, format_1.asRecord)(configurada.headers),
            body: configurada.body ?? null,
            auth: configurada.auth,
            form: configurada.form === true ? true : undefined,
            qs: configurada.qs,
            campo: typeof configurada.campo === "string" ? configurada.campo : undefined,
        });
        vistas.add(`${String(configurada.method || "POST").toUpperCase()} ${configurada.url}`);
    }

    for (const test of tests) {
        for (const request of test.requests || []) {
            if (request.receivedStatus === undefined || request.receivedStatus >= 400)
                continue;
            const campo = findTokenField(request.responseBody);
            if (!campo)
                continue;
            // A mesma chamada de login aparece uma vez por teste; a tela precisa
            // de uma entrada por endpoint, nao de uma por execucao.
            const chave = `${request.method} ${request.url}`;
            if (vistas.has(chave))
                continue;
            vistas.add(chave);
            candidatas.push({
                origem: "capturada",
                requestId: request.id,
                method: request.method,
                url: request.url,
                headers: request.requestHeaders,
                body: request.requestBody,
                auth: request.requestAuth,
                form: request.requestForm,
                qs: request.requestQs,
                campo: campo.path,
            });
        }
    }
    return candidatas;
}
function prepareTest(source, maskConfig) {
    // Campos das funcionalidades removidas nunca sao copiados do source.
    const { persistenceExpectation: _expectation, persistenceEvidence: _evidence, bddScenario: _bdd, evidence: _screenshots, facts: _facts, ruleRefs: _refs, contractId: _contract, diagnosis: _diagnosis, ...safeSource } = source;
    const test = {
        ...safeSource,
        title: source.titlePath?.length
            ? source.titlePath[source.titlePath.length - 1]
            : source.title,
        error: maskError(source.error, maskConfig),
        requests: source.requests.map((request) => sanitizeRequest(request, maskConfig)),
    };
    const main = inferMainRequest(test);
    const chain = computeChain(test.requests);
    // As assercoes alimentam a correlacao da request causadora e a expectativa de
    // status exibidas no Replay, mas nao sao persistidas: nada mais as renderiza.
    test.assertions = prepareAssertions(source, test.error, maskConfig);
    const failure = inferFailureRequest(test);
    test.mainRequestId = main?.id;
    test.failureRequestId = failure.request?.id;
    // A tela precisa distinguir evidencia de palpite para poder avisar quando
    // nao sabe. Antes isso era calculado e jogado fora.
    const evidencia = correlacionarPorCorpo(test);
    test.failureRequestCorrelation = {
        confidence: failure.confidence,
        strategy: failure.strategy,
        // Havia evidencia e ela nao apontou para nenhuma request capturada: a
        // assercao fala de uma resposta que nao esta na sequencia.
        citedBodyUnmatched: evidencia.citouCorpo && evidencia.casam.length === 0,
    };
    annotateRequests(test, main, chain);
    test.statusExpectation = resolveStatusExpectation(test, failure.request);
    delete test.assertions;
    return test;
}
function buildReportModel(inputSpecs, options = {}) {
    const maskConfig = {
        fields: options.config?.maskFields ?? [],
        patterns: options.config?.maskPatterns ?? [],
    };
    const specs = inputSpecs.map((spec) => {
        const tests = spec.tests.map((test) => prepareTest(test, maskConfig));
        return {
            specPath: spec.specPath,
            durationMs: spec.durationMs || tests.reduce((sum, test) => sum + test.durationMs, 0),
            tests,
        };
    });
    const tests = specs.flatMap((spec) => spec.tests);
    const autenticacoes = descobrirAutenticacoes(tests, options.config?.renovarToken);
    const passed = tests.filter((test) => test.state === "passed").length;
    const failed = tests.filter((test) => test.state === "failed").length;
    const skipped = tests.filter((test) => test.state === "skipped").length;
    const total = tests.length;
    return {
        generatedAt: options.generatedAt ?? new Date().toISOString(),
        tool: { name: "FailLens Replay", packageName: "faillens", version: VERSION },
        project: {
            name: options.config?.projectName,
            runId: options.config?.runId,
            branch: options.config?.branch,
        },
        // Sem escolha explicita do projeto, o tema fica ausente e a pagina segue
        // a preferencia do sistema de quem abrir o relatorio.
        ...(options.config?.theme === "light" || options.config?.theme === "dark"
            ? { theme: options.config.theme }
            : {}),
        // Paleta do projeto consumidor, quando declarada. Sem ela vale o padrao.
        ...(options.config?.cores ? { cores: options.config.cores } : {}),
        // Logo do projeto consumidor. Sem ela o cabecalho usa o selo com a inicial.
        ...(options.config?.logo ? { logo: options.config.logo } : {}),
        // Chamadas que devolvem token: e com elas que a tela renova a sessao
        // quando o token capturado expira. Lista vazia vira aviso na aba Token.
        autenticacoes,
        summary: {
            tests: total,
            passed,
            failed,
            skipped,
            requests: tests.reduce((sum, test) => sum + test.requests.length, 0),
            durationMs: specs.reduce((sum, spec) => sum + spec.durationMs, 0),
            passRate: total ? (0, format_1.round)((passed / total) * 100, 1) : 0,
        },
        specs,
    };
}
