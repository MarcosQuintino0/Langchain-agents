// Centralize credenciais e tokens; specs nunca devem conhecê-los nem registrá-los em logs.

import {
  apiProfile,
  exigirTextoConfirmado,
  metodoHttpConfirmado,
  nomeHeaderConfirmado,
  rotaConfirmada,
  statusConfirmado,
  urlAbsolutaConfirmada,
} from "./profile";
import { requestApiComLog } from "./request-logger.api";

const headersJson = () => ({ "Content-Type": "application/json" });
let tokenUsuarioPadrao;

const lerCaminho = (objeto, caminho) =>
  String(caminho)
    .split(".")
    .reduce((atual, parte) => atual?.[parte], objeto);

const obterUrlLogin = (variaveis) => {
  const urlConfigurada = variaveis[apiProfile.env.loginUrl];
  if (urlConfigurada) return urlAbsolutaConfirmada(urlConfigurada, `env.${apiProfile.env.loginUrl}`);

  const baseUrl = urlAbsolutaConfirmada(
    variaveis[apiProfile.env.apiBaseUrl],
    `env.${apiProfile.env.apiBaseUrl}`,
  );
  const rotaLogin = rotaConfirmada(apiProfile.auth.loginPath, "auth.loginPath");
  return `${String(baseUrl).replace(/\/$/, "")}${rotaLogin}`;
};

export const autenticarUsuarioApi = ({ usuario, senha }) => {
  const metodo = metodoHttpConfirmado(apiProfile.auth.loginMethod, "auth.loginMethod");
  const campoUsuario = exigirTextoConfirmado(apiProfile.auth.userField, "auth.userField");
  const campoSenha = exigirTextoConfirmado(apiProfile.auth.passwordField, "auth.passwordField");

  return cy
    .env([apiProfile.env.loginUrl, apiProfile.env.apiBaseUrl], { log: false })
    .then((variaveis) =>
      requestApiComLog(
        {
          method: metodo,
          url: obterUrlLogin(variaveis),
          headers: headersJson(),
          body: { [campoUsuario]: usuario, [campoSenha]: senha },
        },
        { nome: `${metodo} login`, failOnError: false },
      ),
    )
    .then((response) => {
      expect(response.status, "status exato do login").to.eq(statusConfirmado("login"));
      const caminhoToken = exigirTextoConfirmado(
        apiProfile.auth.tokenBodyPath,
        "auth.tokenBodyPath",
      );
      const token = lerCaminho(response.body, caminhoToken);
      const tokenValido = typeof token === "string" && token.trim() !== "";
      expect(tokenValido, `token válido em response.body.${caminhoToken}`).to.be.true;
      return token;
    });
};

const autenticarComEnv = (envUsuario, envSenha) =>
  cy.env([envUsuario, envSenha], { log: false }).then((variaveis) =>
    autenticarUsuarioApi({
      usuario: exigirTextoConfirmado(variaveis[envUsuario], `env.${envUsuario}`),
      senha: exigirTextoConfirmado(variaveis[envSenha], `env.${envSenha}`),
    }),
  );

export const autenticarUsuarioPadraoApi = () =>
  autenticarComEnv(apiProfile.env.usuario, apiProfile.env.senha).then((token) => {
    tokenUsuarioPadrao = token;
    return token;
  });

export const autenticarUsuarioSemPermissaoApi = () =>
  autenticarComEnv(apiProfile.env.usuarioSemPermissao, apiProfile.env.senhaSemPermissao);

export const tokenCredencialInvalida = () =>
  cy.env([apiProfile.env.tokenInvalido], { log: false }).then((variaveis) =>
    exigirTextoConfirmado(
      variaveis[apiProfile.env.tokenInvalido],
      `env.${apiProfile.env.tokenInvalido}`,
    ),
  );

export const headersAutenticados = (token = tokenUsuarioPadrao) => {
  const nomeHeader = nomeHeaderConfirmado(apiProfile.auth.headerName, "auth.headerName");
  const scheme = exigirTextoConfirmado(apiProfile.auth.scheme, "auth.scheme");
  const tokenConfirmado = exigirTextoConfirmado(token, "token autenticado em memória");
  return { ...headersJson(), [nomeHeader]: `${scheme} ${tokenConfirmado}` };
};

export const headersSemAutenticacao = () => headersJson();
