// Asserts de regra de negócio do recurso. Adapte nomes de campos ao DTO aprovado.

import { validarContra } from "../../../../support/api/schema";
import { campoConfirmado, statusConfirmado } from "../../../../support/api/profile";
import { BaseAssert } from "../../../../support/api/asserts.base";

const exigirOraculoDeAusenciaNaoAmbiguo = () => {
  if (statusConfirmado("buscar") === statusConfirmado("recursoInexistente")) {
    throw new Error(
      "[qa-api] O status de busca existente e o de recurso ausente devem ser distintos para este oráculo.",
    );
  }
};

export const validarContrato = (body, valoresEsperados, idEsperado) =>
  validarContra("recurso", body).then(() => {
    const campoNegocio = campoConfirmado("recurso", "businessField");
    const campoValidacao = campoConfirmado("recurso", "validationField");
    const campoId = campoConfirmado("recurso", "idField");
    if (valoresEsperados) {
      [campoNegocio, campoValidacao].forEach((campo) => {
        if (Object.hasOwn(valoresEsperados, campo)) {
          expect(body[campo], `${campo} deve refletir o payload enviado`).to.eq(
            valoresEsperados[campo],
          );
        }
      });
    }
    if (idEsperado !== undefined) {
      expect(body[campoId], `${campoId} deve ser preservado`).to.eq(idEsperado);
    }
    return body;
  });

export const validarCriado = (response, payload) => {
  BaseAssert.status(response, statusConfirmado("criar"));
  return validarContrato(response.body, payload);
};

export const validarAtualizado = (response, payload, idEsperado) => {
  BaseAssert.status(response, statusConfirmado("atualizar"));
  return validarContrato(response.body, payload, idEsperado);
};

export const validarCriacaoPersistida = ({ resposta, consulta, enviado }) => {
  const campoId = campoConfirmado("recurso", "idField");
  BaseAssert.status(resposta, statusConfirmado("criar"));
  return validarContrato(resposta.body, enviado).then(() => {
    BaseAssert.status(consulta, statusConfirmado("buscar"));
    return validarContrato(consulta.body, enviado, resposta.body[campoId]);
  });
};

export const validarAtualizacaoPersistida = ({ resposta, consulta, enviado, preservado = {} }) => {
  const campoId = campoConfirmado("recurso", "idField");
  BaseAssert.status(resposta, statusConfirmado("atualizar"));
  return validarContrato(resposta.body, { ...enviado, ...preservado }, preservado[campoId]).then(() => {
    BaseAssert.status(consulta, statusConfirmado("buscar"));
    return validarContrato(consulta.body, { ...enviado, ...preservado }, preservado[campoId]);
  });
};

export const validarExclusaoEAusencia = ({ resposta, consulta, mensagem }) => {
  exigirOraculoDeAusenciaNaoAmbiguo();
  BaseAssert.status(resposta, statusConfirmado("excluir"));
  return BaseAssert.erroNegocio(
    consulta,
    statusConfirmado("recursoInexistente"),
    mensagem,
  );
};

export const validarPreservouOriginal = ({ consulta, original }) => {
  const campoId = campoConfirmado("recurso", "idField");
  BaseAssert.status(consulta, statusConfirmado("buscar"));
  return validarContrato(consulta.body, original, original[campoId]);
};

export const validarAusenciaPorChave = ({ consulta, mensagem }) => {
  exigirOraculoDeAusenciaNaoAmbiguo();
  return BaseAssert.erroNegocio(
    consulta,
    statusConfirmado("recursoInexistente"),
    mensagem,
  );
};

export const RecursoAssert = Object.freeze({
  contrato: validarContrato,
  criado: validarCriado,
  atualizado: validarAtualizado,
  criacaoPersistida: validarCriacaoPersistida,
  atualizacaoPersistida: validarAtualizacaoPersistida,
  exclusaoConfirmada: validarExclusaoEAusencia,
  preservouOriginal: validarPreservouOriginal,
  ausenciaPorChave: validarAusenciaPorChave,
});
