// Valide schemas com modo estrito e formatos reais. Adapte os JSON ao contrato aprovado.

import Ajv from "ajv";
import addFormats from "ajv-formats";

const ajv = new Ajv({ allErrors: true, strict: true, validateFormats: true });
addFormats(ajv);

const validadores = new Map();
const carregamentosEmVoo = new Map();

const obterValidador = (nomeSchema) => {
  if (validadores.has(nomeSchema)) {
    return cy.wrap(validadores.get(nomeSchema), { log: false });
  }
  if (carregamentosEmVoo.has(nomeSchema)) return carregamentosEmVoo.get(nomeSchema);

  const carregamento = cy.fixture(`schemas/${nomeSchema}.schema.json`).then((schema) => {
    const existente = validadores.get(nomeSchema) || (schema.$id ? ajv.getSchema(schema.$id) : null);
    const validar = existente || ajv.compile(schema);
    validadores.set(nomeSchema, validar);
    carregamentosEmVoo.delete(nomeSchema);
    return validar;
  });
  carregamentosEmVoo.set(nomeSchema, carregamento);
  return carregamento;
};

const formatarErros = (erros) =>
  (erros || []).map((erro) => `  - ${erro.instancePath || "(raiz)"} ${erro.message}`).join("\n");

export const validarContra = (nomeSchema, corpoResposta) =>
  obterValidador(nomeSchema).then((validar) => {
    const valido = validar(corpoResposta);
    expect(
      valido,
      `Resposta deve conformar ao schema "${nomeSchema}":\n${formatarErros(validar.errors)}`,
    ).to.be.true;
    return corpoResposta;
  });
