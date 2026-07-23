// Assertions compartilhadas: status exato, erro contratual e não vazamento.
import { apiConfig } from "./config.js";

const possuiChaveRecursiva = (valor, chave) => {
  if (valor === null || typeof valor !== "object") return false;
  if (Object.prototype.hasOwnProperty.call(valor, chave)) return true;
  return Object.values(valor).some((item) => possuiChaveRecursiva(item, chave));
};

export const validarStatus = (
  resposta,
  esperado,
  descricao = "operação deve retornar o status HTTP confirmado",
) => {
  expect(resposta.status, descricao).to.equal(esperado);
};

export const validarNaoVazaInterno = (resposta) => {
  for (const chave of apiConfig.chavesInternasProibidas) {
    expect(
      possuiChaveRecursiva(resposta.body, chave),
      `resposta não deve expor a chave interna ${chave}`,
    ).to.equal(false);
  }

  const texto = JSON.stringify(resposta.body ?? "");
  for (const padrao of apiConfig.padroesInternosProibidos) {
    expect(texto, `resposta não deve corresponder a ${padrao}`).not.to.match(padrao);
  }
};

export const validarErroContratual = (resposta, { status, codigo, mensagem }) => {
  validarStatus(resposta, status, "erro deve retornar o status HTTP confirmado");
  expect(resposta.body.code, "erro deve retornar o código contratual confirmado").to.equal(codigo);
  expect(resposta.body.message, "erro deve retornar a mensagem contratual confirmada").to.equal(
    mensagem,
  );
  validarNaoVazaInterno(resposta);
};

export const validarErroDeCampo = (resposta, { status, codigo, campo, mensagem }) => {
  validarErroContratual(resposta, { status, codigo, mensagem });
  expect(resposta.body.field, "erro de validação deve identificar o campo rejeitado").to.equal(
    campo,
  );
};

export const validarSemConteudo = (resposta, status = 204) => {
  validarStatus(resposta, status, "exclusão deve retornar o status HTTP sem conteúdo confirmado");
  expect(resposta.body, "resposta sem conteúdo não deve devolver uma entidade").to.equal("");
};

export const BaseAssert = Object.freeze({
  status: validarStatus,
  semConteudo: validarSemConteudo,
  erroContratual: validarErroContratual,
  erroDeCampo: validarErroDeCampo,
  naoVazaInterno: validarNaoVazaInterno,
});
