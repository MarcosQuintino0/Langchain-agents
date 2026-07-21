// Único ponto autorizado a chamar cy.request. Nunca envie request/response brutos ao runner.

import { apiProfile } from "./profile.js";

const CAMPOS_SENSIVEIS = Object.freeze([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "password",
  "senha",
  "secret",
  "accessToken",
  "access_token",
  "refreshToken",
  "refresh_token",
  "idToken",
  "id_token",
  "token",
  "apiKey",
  "api_key",
  "api-key",
  "x-api-key",
  "clientSecret",
  "client_secret",
  "pwd",
  "jwt",
  "credential",
  "userLogin",
  "username",
]);

export const camposSensiveisDoPerfil = (profile = apiProfile) =>
  [
    profile.auth?.passwordField,
    profile.auth?.userField,
    profile.auth?.headerName,
    String(profile.auth?.tokenBodyPath || "")
      .split(".")
      .at(-1),
  ].filter((campo) => typeof campo === "string" && campo !== "");

const campoSensivel = (campo, camposAdicionais) => {
  const normalizar = (valor) => String(valor).toLowerCase().replace(/[^a-z0-9]/g, "");
  const normalizado = normalizar(campo);
  return [...CAMPOS_SENSIVEIS, ...camposAdicionais].some((item) =>
    normalizado.includes(normalizar(item)),
  );
};

const escaparRegex = (valor) => String(valor).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const mascararTexto = (valor, camposAdicionais = []) => {
  const nomes = [...new Set([...CAMPOS_SENSIVEIS, ...camposAdicionais])]
    .filter(Boolean)
    .sort((a, b) => String(b).length - String(a).length)
    .map(escaparRegex)
    .join("|");

  return valor
    .replace(/(https?:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1***:***@")
    .replace(/\bBearer\s+[^\s,'"}]+/gi, "Bearer ***")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "***")
    .replace(
      new RegExp(`((?:${nomes})\\s*=)([^&\\s'"]+)`, "gi"),
      "$1***",
    )
    .replace(
      new RegExp(`(["'](?:${nomes})["']\\s*:\\s*["'])([^"']*)(["'])`, "gi"),
      "$1***$3",
    );
};

export const resumirUrlParaLog = (valor) => {
  try {
    const url = new URL(valor);
    // Segmentos podem conter tokens de reset, convites, e-mails ou IDs pessoais.
    // Preserve somente a origem; nunca tente adivinhar quais segmentos são seguros.
    return `${url.origin}${url.pathname === "/" ? "/" : "/***"}`;
  } catch {
    return "[URL REDACTED]";
  }
};

export const mascararDadosSensiveis = (valor, camposAdicionais = camposSensiveisDoPerfil()) => {
  if (typeof valor === "string") return mascararTexto(valor, camposAdicionais);
  if (Array.isArray(valor)) {
    return valor.map((item) => mascararDadosSensiveis(item, camposAdicionais));
  }
  if (valor && typeof valor === "object") {
    return Object.fromEntries(
      Object.entries(valor).map(([campo, conteudo]) => [
        campo,
        campoSensivel(campo, camposAdicionais)
          ? "***"
          : mascararDadosSensiveis(conteudo, camposAdicionais),
      ]),
    );
  }
  return valor;
};

export const requestApiComLog = (requestOptions, { nome = "API", failOnError = true } = {}) => {
  const requestControlada = {
    ...requestOptions,
    failOnStatusCode: false,
    log: false,
  };

  Cypress.log({
    name: "API REQUEST",
    displayName: "API REQ",
    message: `${requestOptions.method} request`,
    consoleProps: () => ({
      request: {
        method: requestControlada.method,
      },
    }),
  });

  return cy.request(requestControlada).then((response) => {
    Cypress.log({
      name: "API RESPONSE",
      displayName: "API RES",
      message: `${response.status} ${requestControlada.method} response`,
      consoleProps: () => ({
        response: { status: response.status },
      }),
    });

    if (failOnError) {
      expect(response.status < 400, "request deve retornar status menor que 400").to.be.true;
    }
    return response;
  });
};
