// Validação de respostas JSON com contrato confirmado. Requer ajv e ajv-formats.
import Ajv from "ajv";
import addFormats from "ajv-formats";

// strict: true pega schema mal escrito (chave desconhecida, formato inexistente) e vale a
// pena. allowUnionTypes é a exceção necessária: API que aceita um campo de mais de um tipo
// existe, e o schema fiel a ela declara `"type": ["string", "null"]` — sem esta linha o AJV
// recusa o schema CORRETO, e o caminho fácil vira afrouxar o contrato para o teste passar.
const ajv = new Ajv({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);
const validadores = new Map();

const obterValidador = (schema) => {
  if (!validadores.has(schema)) validadores.set(schema, ajv.compile(schema));
  return validadores.get(schema);
};

export const validarContraSchema = (schema, valor, nome = "resposta") => {
  const validar = obterValidador(schema);
  const valido = validar(valor);
  const erros = validar.errors
    ?.map(
      ({ instancePath, message, params }) =>
        `${instancePath || "/"} ${message ?? "inválido"} ${JSON.stringify(params)}`,
    )
    .join("; ");

  expect(valido, `${nome} deve respeitar o JSON Schema${erros ? `: ${erros}` : ""}`).to.equal(true);
};

export const validarFixtureContraSchema = ({ fixture, valor, nome = "resposta" }) =>
  cy.fixture(fixture, { log: false }).then((schema) => {
    validarContraSchema(schema, valor, nome);
  });
