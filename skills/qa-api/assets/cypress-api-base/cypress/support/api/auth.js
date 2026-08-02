// Tokens vêm exclusivamente da configuração segura do ambiente.
import { apiConfig } from "./config.js";

const exigirToken = (token, origem) => {
  if (typeof token !== "string" || token.length === 0) {
    throw new Error(`Token de API ausente em ${origem}`);
  }
  return token;
};

export const tokenPadrao = () =>
  exigirToken(Cypress.env(apiConfig.tokenPadraoEnv), `Cypress.env("${apiConfig.tokenPadraoEnv}")`);

export const tokenDoPerfil = (perfil) => {
  if (typeof perfil !== "string" || perfil.length === 0) {
    throw new Error(
      "Nome do perfil ausente. Configure no ambiente o perfil confirmado para este cenário.",
    );
  }
  const tokens = Cypress.env(apiConfig.tokensPorPerfilEnv) ?? {};
  return exigirToken(tokens[perfil], `Cypress.env("${apiConfig.tokensPorPerfilEnv}").${perfil}`);
};
