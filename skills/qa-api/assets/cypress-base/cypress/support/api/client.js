// Cliente HTTP genérico. Centralize aqui base URL, autenticação, log e tratamento de erro.

import {
  apiProfile,
  booleanConfirmado,
  metodoHttpConfirmado,
  rotaConfirmada,
  urlAbsolutaConfirmada,
} from "./profile";
import { headersAutenticados, headersSemAutenticacao } from "./auth.api";
import { requestApiComLog } from "./request-logger.api";

const montarUrl = (path, baseUrlConfigurada) => {
  const baseUrl = urlAbsolutaConfirmada(baseUrlConfigurada, `env.${apiProfile.env.apiBaseUrl}`);
  const rota = rotaConfirmada(path, "RotasApi.<recurso>.<operação>");
  return `${baseUrl.replace(/\/$/, "")}/${rota.replace(/^\//, "")}`;
};

export const apiRequest = ({
  method,
  path,
  body,
  query,
  token,
  autenticado,
  failOnError = true,
  nome,
}) =>
  cy.env([apiProfile.env.apiBaseUrl], { log: false }).then((variaveis) => {
    const metodo = metodoHttpConfirmado(method, "request.method");
    const usarAutenticacao =
      autenticado ?? booleanConfirmado(apiProfile.auth.enabled, "auth.enabled");
    return requestApiComLog(
      {
        method: metodo,
        url: montarUrl(path, variaveis[apiProfile.env.apiBaseUrl]),
        headers: usarAutenticacao ? headersAutenticados(token) : headersSemAutenticacao(),
        ...(body !== undefined ? { body } : {}),
        ...(query !== undefined ? { qs: query } : {}),
      },
      { nome: nome || `${metodo} ${path}`, failOnError },
    );
  });
