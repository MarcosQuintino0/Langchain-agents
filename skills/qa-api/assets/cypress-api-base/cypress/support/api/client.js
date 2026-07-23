// Único ponto do scaffold autorizado a executar cy.request e registrar logs seguros.
import { tokenPadrao } from "./auth.js";
import { apiConfig } from "./config.js";

const CHAVES_SENSIVEIS = [
  "authorization",
  "cookie",
  "password",
  "senha",
  "token",
  "accesstoken",
  "refreshtoken",
];

const validarPath = (path) => {
  if (typeof path !== "string" || !path.startsWith("/")) {
    throw new Error(`Path relativo de API inválido: ${String(path)}`);
  }
};

const validarMetodo = (method) => {
  if (typeof method !== "string" || method.trim().length === 0) {
    throw new Error(`Método HTTP inválido: ${String(method)}`);
  }
};

const normalizarDestino = (destino) => String(destino).replace(/\/+$/, "");

const validarDestino = () => {
  const baseUrl = Cypress.config("baseUrl");
  const permitidos = Cypress.env(apiConfig.destinosPermitidosEnv) ?? [];
  const destinoAtual = normalizarDestino(baseUrl);
  const destinosNormalizados = Array.isArray(permitidos) ? permitidos.map(normalizarDestino) : [];

  if (!destinosNormalizados.includes(destinoAtual)) {
    throw new Error(
      `Destino de API não autorizado: ${String(baseUrl)}. Configure ${apiConfig.destinosPermitidosEnv}.`,
    );
  }
};

const chaveSensivel = (chave) => {
  const nome = String(chave).toLowerCase();
  return CHAVES_SENSIVEIS.some((sensivel) => nome.includes(sensivel));
};

const mascararSegredos = (valor) => {
  if (typeof valor === "string") {
    return valor.replace(
      /((?:authorization|access_token|refresh_token|token|password|senha)[=:\s]+)([^\s,;"']+)/gi,
      "$1***",
    );
  }
  if (Array.isArray(valor)) return valor.map(mascararSegredos);
  if (valor !== null && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor).map(([chave, conteudo]) => [
        chave,
        chaveSensivel(chave) ? "***" : mascararSegredos(conteudo),
      ]),
    );
  }
  return valor;
};

const registrarLog = ({ nome, mensagem, dados }) => {
  if (typeof Cypress.log !== "function") return;
  Cypress.log({
    name: nome,
    message: mensagem,
    consoleProps: () => mascararSegredos(dados),
  });
};

export const apiRequest = ({
  method,
  path,
  token,
  autenticado = true,
  body,
  qs,
  headers = {},
  encoding,
  serializarJson = true,
  failOnStatusCode = false,
}) => {
  validarMetodo(method);
  validarPath(path);
  validarDestino();

  const requestHeaders = {
    Accept: "application/json",
    ...headers,
  };

  if (autenticado) {
    requestHeaders.Authorization = `Bearer ${token ?? tokenPadrao()}`;
  }

  if (body !== undefined && requestHeaders["Content-Type"] === undefined) {
    requestHeaders["Content-Type"] = "application/json";
  }

  const opcoes = {
    method,
    url: path,
    headers: requestHeaders,
    failOnStatusCode,
    log: false,
  };

  // Preservar body null, escalar e string: todos podem ser alvos contratuais distintos.
  if (body !== undefined) {
    const contentType = String(requestHeaders["Content-Type"] ?? "").toLowerCase();
    opcoes.body =
      serializarJson && contentType.includes("application/json") ? JSON.stringify(body) : body;
  }
  if (qs !== undefined) opcoes.qs = qs;
  if (encoding !== undefined) opcoes.encoding = encoding;

  registrarLog({
    nome: "API REQUEST",
    mensagem: `${method.toUpperCase()} ${path}`,
    dados: opcoes,
  });

  return cy.request(opcoes).then((resposta) => {
    registrarLog({
      nome: "API RESPONSE",
      mensagem: `${resposta.status} ${method.toUpperCase()} ${path}`,
      dados: {
        status: resposta.status,
        headers: resposta.headers,
        body: resposta.body,
      },
    });
    return resposta;
  });
};
