// O schema valida formato; estes asserts aplicam status e regras de negócio confirmados.

import { statusConfirmado } from "./profile";
import { validarContra } from "./schema";
import { ErroAssert } from "../assertions/error.assertions";

export const validarStatus = (response, esperado) =>
  expect(response.status, `status HTTP esperado ${esperado}`).to.eq(esperado);

export const validarSemConteudo = (response, statusEsperado) => {
  validarStatus(response, statusEsperado);
  expect(
    response.body === "" || response.body === null,
    "resposta sem conteúdo não deve trazer corpo",
  ).to.be.true;
  return response;
};

export const validarErroValidacao = (response, { campo, mensagem } = {}) => {
  ErroAssert.padrao(response, statusConfirmado("validacao"));
  return validarContra("erro-validacao", response.body).then(() => {
    if (campo) ErroAssert.deCampo(response, campo, mensagem);
    return response;
  });
};

export const validarErroNegocio = (response, status, mensagem) => {
  ErroAssert.padrao(response, status, mensagem);
  return validarContra("erro", response.body).then(() => response);
};

export const BaseAssert = Object.freeze({
  validarStatus,
  validarSemConteudo,
  validarErroValidacao,
  validarErroNegocio,
  status: validarStatus,
  semConteudo: validarSemConteudo,
  erroValidacao: validarErroValidacao,
  erroNegocio: validarErroNegocio,
  contra: validarContra,
  erro: ErroAssert,
});
