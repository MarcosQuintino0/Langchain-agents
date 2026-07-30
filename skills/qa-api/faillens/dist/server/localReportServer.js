"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.startReportServer = startReportServer;
const node_crypto_1 = require("node:crypto");
const node_fs_1 = require("node:fs");
const node_http_1 = require("node:http");
const node_path_1 = __importDefault(require("node:path"));
const safeJson_1 = require("../utils/safeJson");
function secureTokenMatches(received, expected) {
    if (!received)
        return false;
    const left = (0, node_crypto_1.createHash)("sha256").update(received).digest();
    const right = (0, node_crypto_1.createHash)("sha256").update(expected).digest();
    return (0, node_crypto_1.timingSafeEqual)(left, right);
}
function writeSecurityHeaders(response, contentType) {
    response.setHeader("Content-Type", contentType);
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
}
function collectReplayOrigins(report) {
    const origins = new Set();
    if (!report || typeof report !== "object")
        return origins;
    const specs = report.specs;
    if (!Array.isArray(specs))
        return origins;
    for (const spec of specs) {
        const tests = spec && typeof spec === "object" ? spec.tests : undefined;
        if (!Array.isArray(tests))
            continue;
        for (const test of tests) {
            const requests = test && typeof test === "object" ? test.requests : undefined;
            if (!Array.isArray(requests))
                continue;
            for (const request of requests) {
                const value = request && typeof request === "object" ? request : {};
                const url = typeof value.originalUrl === "string" ? value.originalUrl : value.url;
                try {
                    const parsed = new URL(String(url));
                    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && !parsed.username && !parsed.password) {
                        origins.add(parsed.origin);
                    }
                }
                catch { /* request sem URL absoluta não cria origem de replay */ }
            }
        }
    }
    return origins;
}
function writeJson(response, status, payload) {
    writeSecurityHeaders(response, "application/json; charset=utf-8");
    response.writeHead(status);
    response.end(JSON.stringify(payload));
}
async function readJsonRequest(request, limit = 512 * 1024) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > limit)
            throw new Error("Payload de replay maior que o limite permitido.");
        chunks.push(buffer);
    }
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    return raw ? JSON.parse(raw) : {};
}
function asRecord(value) {
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function normalizeReplayHeaders(value) {
    const out = {};
    for (const [key, item] of Object.entries(asRecord(value))) {
        if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(key))
            continue;
        if (/^(host|content-length|connection)$/i.test(key))
            continue;
        if (item === undefined || item === null)
            continue;
        out[key] = String(item);
    }
    return out;
}
function assertReplayTarget(value, allowedOrigins) {
    if (typeof value !== "string" || !value.trim())
        throw new Error("URL de replay invalida.");
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
        throw new Error("Replay aceita apenas HTTP/HTTPS.");
    if (parsed.username || parsed.password)
        throw new Error("Replay não aceita URL com credenciais embutidas.");
    if (!allowedOrigins.has(parsed.origin))
        throw new Error("Origem bloqueada: não existe nas requests capturadas neste relatório.");
    return parsed;
}
// Gravar arquivo e a unica capacidade de escrita do servidor. O nome vem do
// navegador, entao ele e reconstruido a partir de caracteres seguros em vez de
// filtrado: lista de bloqueio sempre esquece um caso, lista de permissao nao.
function nomeSeguroDePrint(valor) {
    const base = String(valor || "")
        // Escapes explicitos: um literal com acentos combinantes no arquivo e
        // fragil a qualquer conversao de encoding no caminho.
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .replace(/[^A-Za-z0-9._-]+/g, "-")
        .replace(/^[-.]+|[-.]+$/g, "")
        .slice(0, 90);
    return (base || "print") + ".png";
}
async function salvarPrint(payload, reportDir) {
    const input = asRecord(payload);
    const dados = typeof input.png === "string" ? input.png : "";
    const base64 = dados.replace(/^data:image\/png;base64,/, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64))
        throw new Error("Conteudo de imagem invalido.");
    const buffer = Buffer.from(base64, "base64");
    // Assinatura PNG. Conferir o conteudo vale mais que exigir um tamanho
    // minimo: impede que o endpoint vire um gravador de arquivo arbitrario.
    const ASSINATURA_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(ASSINATURA_PNG))
        throw new Error("O conteudo enviado nao e um PNG.");
    // 25 MB e folgado para um print e barra qualquer tentativa de encher o disco.
    if (buffer.length > 25 * 1024 * 1024)
        throw new Error("Imagem grande demais para gravar.");

    const pasta = node_path_1.default.join(reportDir, "prints");
    const arquivo = node_path_1.default.join(pasta, nomeSeguroDePrint(input.nome));
    // Cinto e suspensorio: mesmo com o nome reconstruido, o caminho final tem
    // que continuar dentro da pasta de prints.
    if (node_path_1.default.dirname(node_path_1.default.resolve(arquivo)) !== node_path_1.default.resolve(pasta))
        throw new Error("Caminho de destino invalido.");

    await node_fs_1.promises.mkdir(pasta, { recursive: true });
    await node_fs_1.promises.writeFile(arquivo, buffer);
    return { ok: true, arquivo, relativo: node_path_1.default.join("prints", node_path_1.default.basename(arquivo)), bytes: buffer.length };
}
async function replayRequest(payload, allowedOrigins) {
    const input = asRecord(payload);
    const method = String(input.method || "GET").toUpperCase();
    if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method))
        throw new Error("Metodo HTTP nao permitido para replay.");
    const target = assertReplayTarget(input.url, allowedOrigins);
    const headers = normalizeReplayHeaders(input.headers);
    let body = input.body;

    // qs entra na URL. O cy.request monta assim, entao o replay tem que montar igual.
    const qs = asRecord(input.qs);
    for (const [chave, valor] of Object.entries(qs)) {
        if (valor !== undefined && valor !== null)
            target.searchParams.set(chave, String(valor));
    }

    // Basic auth: o cy.request deriva o cabecalho a partir de auth. Reproduzimos
    // aqui em vez de exigir que quem escreveu o teste monte o header a mao.
    // Cabecalho HTTP e case-insensitive, mas o objeto preserva o caso original:
    // procurar em minusculas criaria um segundo "content-type" e o destino
    // receberia um dos dois de forma imprevisivel.
    const temCabecalho = (nome) =>
        Object.keys(headers).some((chave) => chave.toLowerCase() === nome);

    const auth = asRecord(input.auth);
    if (typeof auth.username === "string" && typeof auth.password === "string" && !temCabecalho("authorization")) {
        const credencial = Buffer.from(`${auth.username}:${auth.password}`, "utf8").toString("base64");
        headers.Authorization = `Basic ${credencial}`;
    }

    // form: true no cy.request serializa o corpo como x-www-form-urlencoded.
    // Sem isso o servidor recebe JSON onde esperava formulario e devolve 400.
    if (input.form === true && body && typeof body === "object") {
        const formulario = new URLSearchParams();
        for (const [chave, valor] of Object.entries(asRecord(body))) {
            if (valor !== undefined && valor !== null) formulario.set(chave, String(valor));
        }
        body = formulario.toString();
        if (!temCabecalho("content-type")) headers["Content-Type"] = "application/x-www-form-urlencoded";
    }

    const started = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    try {
        const response = await fetch(target, {
            method,
            headers,
            body: method === "GET" || method === "HEAD"
                ? undefined
                : body === undefined || body === null
                    ? undefined
                    : typeof body === "string"
                        ? body
                        : JSON.stringify(body),
            signal: controller.signal,
            redirect: "manual",
        });
        const contentType = response.headers.get("content-type") || "";
        const text = await response.text();
        let responseBody = text;
        if (/json/i.test(contentType) && text) {
            try {
                responseBody = JSON.parse(text);
            }
            catch {
                responseBody = text;
            }
        }
        return {
            ok: true,
            replayedAt: new Date().toISOString(),
            request: {
                method,
                url: target.toString(),
                headers,
                body: (0, safeJson_1.toJsonSafe)(body),
            },
            response: {
                status: response.status,
                statusText: response.statusText,
                headers: Object.fromEntries(response.headers.entries()),
                body: (0, safeJson_1.toJsonSafe)(responseBody),
                durationMs: Date.now() - started,
            },
        };
    }
    catch (error) {
        return {
            ok: false,
            replayedAt: new Date().toISOString(),
            error: error instanceof Error ? error.message : String(error),
            durationMs: Date.now() - started,
        };
    }
    finally {
        clearTimeout(timeout);
    }
}
async function startReportServer(options) {
    const host = "127.0.0.1";
    const reportDir = node_path_1.default.resolve(options.reportDir);
    const projectRoot = node_path_1.default.resolve(options.projectRoot);
    const realProjectRoot = await node_fs_1.promises.realpath(projectRoot);
    const htmlPath = node_path_1.default.join(reportDir, "index.html");
    const jsonPath = node_path_1.default.join(reportDir, "faillens-report.json");
    const [standaloneHtml, reportText] = await Promise.all([
        node_fs_1.promises.readFile(htmlPath, "utf8"),
        node_fs_1.promises.readFile(jsonPath, "utf8"),
    ]);
    const report = JSON.parse(reportText);
    const allowedReplayOrigins = collectReplayOrigins(report);
    const localHtml = standaloneHtml.replace(/connect-src\s+'none'/, "connect-src 'self'");
    const token = (0, node_crypto_1.randomBytes)(24).toString("base64url");
    const clients = new Set();
    let idleTimer;
    let graceTimer;
    let closing;
    let resolveClosed;
    const closed = new Promise((resolve) => { resolveClosed = resolve; });
    const server = (0, node_http_1.createServer)((request, response) => {
        const address = server.address();
        const port = address && typeof address === "object" ? address.port : options.port || 0;
        const hostHeader = request.headers.host || "";
        if (hostHeader !== `${host}:${port}` && hostHeader !== `localhost:${port}`) {
            response.writeHead(403).end("Forbidden");
            return;
        }
        const url = new URL(request.url || "/", `http://${hostHeader}`);
        const authorized = secureTokenMatches(url.searchParams.get("token"), token);
        const resetIdle = () => {
            if (idleTimer)
                clearTimeout(idleTimer);
            if (clients.size === 0)
                idleTimer = setTimeout(() => void close(), options.idleTimeoutMs ?? 15 * 60_000);
        };
        resetIdle();
        if (url.pathname === "/") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            writeSecurityHeaders(response, "text/html; charset=utf-8");
            response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; font-src data:; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'none'");
            response.end(localHtml);
            return;
        }
        if (url.pathname === "/__faillens/health") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            writeSecurityHeaders(response, "application/json; charset=utf-8");
            response.end('{"status":"ok"}');
            return;
        }
        if (url.pathname === "/faillens-report.json") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            writeSecurityHeaders(response, "application/json; charset=utf-8");
            response.end(reportText);
            return;
        }
        if (url.pathname === "/__faillens/replay") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            if (request.method !== "POST") {
                writeJson(response, 405, { ok: false, error: "Use POST para replay." });
                return;
            }
            void readJsonRequest(request)
                .then((payload) => replayRequest(payload, allowedReplayOrigins))
                .then((result) => writeJson(response, 200, result))
                .catch((error) => writeJson(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }));
            return;
        }
        if (url.pathname === "/__faillens/print") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            if (request.method !== "POST") {
                writeJson(response, 405, { ok: false, error: "Use POST para gravar o print." });
                return;
            }
            // Limite proprio: o padrao de 512 KB serve para payload de replay, e
            // um print em base64 passa disso com facilidade.
            void readJsonRequest(request, 34 * 1024 * 1024)
                .then((payload) => salvarPrint(payload, reportDir))
                .then((result) => writeJson(response, 200, result))
                .catch((error) => writeJson(response, 400, { ok: false, error: error instanceof Error ? error.message : String(error) }));
            return;
        }
        if (url.pathname === "/__faillens/events") {
            if (!authorized) {
                response.writeHead(403).end("Forbidden");
                return;
            }
            if (idleTimer)
                clearTimeout(idleTimer);
            if (graceTimer)
                clearTimeout(graceTimer);
            writeSecurityHeaders(response, "text/event-stream; charset=utf-8");
            response.setHeader("Connection", "keep-alive");
            response.flushHeaders();
            clients.add(response);
            response.write("event: ready\ndata: connected\n\n");
            const remove = () => {
                clients.delete(response);
                if (clients.size === 0 && !closing) {
                    graceTimer = setTimeout(() => void close(), options.closeGraceMs ?? 7_500);
                }
            };
            request.once("close", remove);
            return;
        }
        response.writeHead(404).end("Not found");
    });
    const close = async () => {
        if (closing)
            return closing;
        closing = new Promise((resolve) => {
            if (idleTimer)
                clearTimeout(idleTimer);
            if (graceTimer)
                clearTimeout(graceTimer);
            for (const client of clients)
                client.end();
            clients.clear();
            server.close(() => { resolveClosed?.(); resolve(); });
            server.closeIdleConnections?.();
        });
        return closing;
    };
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(options.port ?? 0, host, () => { server.off("error", reject); resolve(); });
    });
    const address = server.address();
    if (!address || typeof address === "string")
        throw new Error("Não foi possível obter a porta do servidor local.");
    idleTimer = setTimeout(() => void close(), options.idleTimeoutMs ?? 15 * 60_000);
    return {
        url: `http://${host}:${address.port}/?token=${encodeURIComponent(token)}`,
        port: address.port,
        token,
        closed,
        close,
    };
}
//# sourceMappingURL=localReportServer.js.map