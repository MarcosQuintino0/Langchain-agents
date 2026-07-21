// Gere dados exclusivos desta execução. Não use um prefixo compartilhado para limpeza global.

import { campoConfirmado } from "../../../../support/api/profile";

const normalizarIdentificador = (valor) =>
  String(valor || "execucao")
    .replace(/[^a-zA-Z0-9._-]+/g, "-")
    .slice(-60);
const idExecucao = normalizarIdentificador(Date.now());
const idSpec = normalizarIdentificador(Cypress.spec?.relative || Cypress.spec?.name || "spec");
const idInstancia =
  globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Cypress._.random(1_000_000_000)}`;
let sequencia = 0;

export const PREFIXO_EXECUCAO = `QA-API-${idExecucao}-${idSpec}-${idInstancia}`;

export const nomeUnico = (sufixo = "") => {
  sequencia += 1;
  return `${PREFIXO_EXECUCAO}${sufixo ? `-${sufixo}` : ""}-${sequencia}`;
};

const valido = (sobrescritas = {}) => ({
  [campoConfirmado("recurso", "businessField")]: nomeUnico(),
  [campoConfirmado("recurso", "validationField")]:
    "__CONFIRMAR_VALOR_VALIDO_CAMPO_VALIDACAO__",
  ...sobrescritas,
});

const semCampo = (campo, sobrescritas = {}) => {
  const payload = valido(sobrescritas);
  delete payload[campo];
  return payload;
};

const comCampo = (campo, valor, sobrescritas = {}) =>
  valido({ ...sobrescritas, [campo]: valor });

export const RecursoPayload = Object.freeze({ valido, semCampo, comCampo });
