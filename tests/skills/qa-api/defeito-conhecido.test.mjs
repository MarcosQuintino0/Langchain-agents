/**
 * Marcação de defeito confirmado (`@bug`) e legibilidade da justificativa de `naoAplica`.
 *
 * As duas regras existem pelo mesmo motivo: informação que só quem escreveu consegue
 * interpretar não serve para o time. `@bug` separa vermelho esperado de regressão nova;
 * `QAAPI-036` impede que a justificativa vire recado para quem lê o código do backend.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { extrairTags, parseTagString } from "../../../skills/qa-api/scripts/cobertura/tags.mjs";
import { validarManifesto } from "../../../skills/qa-api/scripts/cobertura/manifesto.mjs";
import { validateSuite } from "../../../skills/qa-api/scripts/validar-suite-gerada.mjs";

const codigos = (resultado) => (resultado.errors ?? []).map((item) => item.code);
const avisos = (resultado) => (resultado.warnings ?? []).map((item) => item.code);

// --- Parser -----------------------------------------------------------------

test("@bug e reconhecida como marcador, sem confundir com palavra parecida", () => {
  assert.equal(parseTagString("@endpoint POST /x  @cat CAT-02  @bug").bug, true);
  assert.equal(parseTagString("@endpoint POST /x  @cat CAT-02").bug, false);
  assert.equal(
    parseTagString("@endpoint POST /x  @cat CAT-02  @bugaboo").bug,
    false,
    "prefixo nao pode ativar a tag",
  );
});

test("a descricao do defeito e lida da linha // bug: seguinte", () => {
  const spec = [
    "describe('x', () => {",
    "  // @endpoint POST /x  @cat CAT-02  @campo nome  @bug",
    "  // bug: contrato exige 400; a API responde 500 com stack trace.",
    "  it('recusa sem nome', () => {});",
    "",
    "  // @endpoint GET /x  @cat CAT-01  @alvo listagem",
    "  it('lista', () => {});",
    "});",
  ].join("\n");

  const entradas = extrairTags(spec, "x.cy.js");
  assert.equal(entradas[0].bug, true);
  assert.match(entradas[0].motivoBug, /contrato exige 400/);
  assert.equal(entradas[1].bug, false);
  assert.equal(entradas[1].motivoBug, null);
});

test("@bug sem a linha de descricao nao inventa motivo", () => {
  const spec = [
    "describe('x', () => {",
    "  // @endpoint POST /x  @cat CAT-02  @bug",
    "  it('sem descricao', () => {});",
    "});",
  ].join("\n");

  const [entrada] = extrairTags(spec, "x.cy.js");
  assert.equal(entrada.bug, true);
  assert.equal(entrada.motivoBug, null, "sem motivo o gate precisa poder reprovar");
});

// --- QAAPI-035 --------------------------------------------------------------

function criarSuite(spec) {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-bug-"));
  mkdirSync(join(raiz, "_support"), { recursive: true });
  writeFileSync(join(raiz, "listagem.cy.js"), spec, "utf8");
  return raiz;
}

test("QAAPI-035: @bug sem descricao reprova, com descricao passa", () => {
  const comDescricao = criarSuite(
    [
      "describe('x', () => {",
      "  // @endpoint GET /x  @cat CAT-01  @bug",
      "  // bug: contrato exige 400 para page negativa; a API responde 200 com lista vazia.",
      "  it('recusa page negativa', () => { cy.wrap(1).should('eq', 1); });",
      "});",
    ].join("\n"),
  );
  const semDescricao = criarSuite(
    [
      "describe('x', () => {",
      "  // @endpoint GET /x  @cat CAT-01  @bug",
      "  it('recusa page negativa', () => { cy.wrap(1).should('eq', 1); });",
      "});",
    ].join("\n"),
  );

  try {
    assert.equal(
      codigos(validateSuite(comDescricao)).includes("QAAPI-035"),
      false,
      "defeito documentado nao deve ser barrado",
    );

    const resultado = validateSuite(semDescricao);
    assert.ok(codigos(resultado).includes("QAAPI-035"));
    assert.match(
      resultado.errors.find((erro) => erro.code === "QAAPI-035").message,
      /o que o contrato exige/,
      "a mensagem precisa dizer o que escrever",
    );
  } finally {
    rmSync(comDescricao, { recursive: true, force: true });
    rmSync(semDescricao, { recursive: true, force: true });
  }
});

// --- QAAPI-036 --------------------------------------------------------------

function manifestoCom(justificativaCat02) {
  const naoAplica = { "CAT-02": justificativaCat02 };
  for (let n = 3; n <= 12; n += 1) {
    naoAplica[`CAT-${String(n).padStart(2, "0")}`] =
      "A requisicao nao envia dados, entao nao existe campo para violar nesta categoria.";
  }
  return {
    recurso: "x",
    endpoints: [{ endpoint: "GET /x", cats: ["CAT-01"], naoAplica }],
  };
}

test("QAAPI-036: nome de metodo do backend na justificativa vira aviso", () => {
  const resultado = validarManifesto(
    manifestoCom("getAllPaged nao possui corpo nem campo obrigatorio"),
  );

  assert.deepEqual(resultado.errors, [], "e aviso, nunca erro");
  assert.ok(avisos(resultado).includes("QAAPI-036"));
  assert.match(
    resultado.warnings.find((aviso) => aviso.code === "QAAPI-036").message,
    /sem abrir o backend/,
  );
});

test("QAAPI-036: nome de classe do backend na justificativa vira aviso", () => {
  const resultado = validarManifesto(
    manifestoCom("consulta sem regra de negocio (ChannelService nao tem logica propria)"),
  );

  assert.ok(avisos(resultado).includes("QAAPI-036"));
});

test("QAAPI-036: justificativa escrita para o revisor passa limpa", () => {
  const resultado = validarManifesto(
    manifestoCom(
      "A requisicao nao envia dados, entao nao existe campo obrigatorio para omitir. Os filtros de pagina sao opcionais e testados em CAT-10.",
    ),
  );

  assert.deepEqual(resultado.errors, []);
  assert.deepEqual(
    avisos(resultado),
    [],
    "linguagem de contrato nao pode ser confundida com jargao de codigo",
  );
});

test("QAAPI-036 nao dispara antes da QAAPI-022: justificativa fraca so gera o erro", () => {
  const resultado = validarManifesto(manifestoCom("n/a"));

  assert.ok(codigos(resultado).includes("QAAPI-022"));
  assert.equal(
    avisos(resultado).includes("QAAPI-036"),
    false,
    "avisar sobre estilo de uma justificativa ja rejeitada seria ruido",
  );
});
