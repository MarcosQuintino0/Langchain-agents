import assert from "node:assert/strict";
import test from "node:test";

import {
  blocosDataDriven,
  lerArrayLiteral,
  resolverTemplate,
  resolverTitulos,
} from "../../../skills/qa-api/scripts/cobertura/dinamicos.mjs";
import { extrairTags } from "../../../skills/qa-api/scripts/cobertura/tags.mjs";
import { alertasDeIntegridade } from "../../../skills/qa-api/scripts/cobertura/integridade.mjs";

// ---------------------------------------------------------------------------
// Parser de literal: resolve o que e certo, desiste do resto
// ---------------------------------------------------------------------------

test("lerArrayLiteral entende o subconjunto suportado", () => {
  assert.deepEqual(lerArrayLiteral('[{ campo: "id", rotulo: "id" }]'), [
    { campo: "id", rotulo: "id" },
  ]);
  assert.deepEqual(lerArrayLiteral('["a", "b"]'), ["a", "b"]);
  assert.deepEqual(lerArrayLiteral("[{ n: 1, ok: true, nada: null }]"), [
    { n: 1, ok: true, nada: null },
  ]);
  assert.deepEqual(lerArrayLiteral('[{ "com-hifen": "x" }]'), [{ "com-hifen": "x" }]);
});

test("lerArrayLiteral desiste do que exigiria executar codigo", () => {
  // Valor vindo de identificador, chamada ou expressao: nao e literal.
  assert.equal(lerArrayLiteral("[{ campo: CONSTANTE }]"), undefined);
  assert.equal(lerArrayLiteral("[{ campo: gerar() }]"), undefined);
  assert.equal(lerArrayLiteral("[{ campo: 1 + 1 }]"), undefined);
  // Shorthand e spread nao dizem o valor.
  assert.equal(lerArrayLiteral("[{ campo }]"), undefined);
  assert.equal(lerArrayLiteral("[{ ...base, campo: 'a' }]"), undefined);
  // Template com interpolacao dentro do proprio dado.
  assert.equal(lerArrayLiteral("[{ campo: `pre${x}` }]"), undefined);
  // Lixo depois do array.
  assert.equal(lerArrayLiteral('["a"].filter(Boolean)'), undefined);
});

// ---------------------------------------------------------------------------
// Resolucao do template
// ---------------------------------------------------------------------------

test("resolverTemplate substitui identificador simples e acesso pontilhado", () => {
  assert.equal(resolverTemplate("sem ${campo} na chave", { campo: "id" }), "sem id na chave");
  assert.equal(
    resolverTemplate("com ${dado.valor}", { dado: { valor: 7 } }),
    "com 7",
    "acesso pontilhado deve resolver",
  );
  assert.equal(resolverTemplate("sem interpolacao", { campo: "id" }), "sem interpolacao");
});

test("resolverTemplate devolve undefined para o que nao da para garantir", () => {
  // Variavel ausente no caso: resolver daria titulo errado.
  assert.equal(resolverTemplate("sem ${rotulo}", { campo: "id" }), undefined);
  // Expressao no template.
  assert.equal(resolverTemplate("x ${a ? 1 : 2}", { a: true }), undefined);
  assert.equal(resolverTemplate("x ${campo.toUpperCase()}", { campo: "id" }), undefined);
  // Objeto nao vira texto previsivel.
  assert.equal(resolverTemplate("x ${dado}", { dado: { a: 1 } }), undefined);
});

// ---------------------------------------------------------------------------
// Integracao com extrairTags
// ---------------------------------------------------------------------------

const SPEC_RESOLVIVEL = `describe("x", () => {
  [
    { campo: "id", rotulo: "o id" },
    { campo: "enterpriseId", rotulo: "a empresa" },
  ].forEach(({ campo, rotulo }) => {
    // @endpoint POST /x  @cat CAT-02  @campo id,enterpriseId  @alvo omissao
    it(\`deve recusar sem \${rotulo} na chave\`, () => {
      usar(campo);
    });
  });
});
`;

test("it data-driven vira uma entrada por caso, com o titulo que o Cypress produz", () => {
  const entradas = extrairTags(SPEC_RESOLVIVEL, "validacoes.cy.js");

  assert.equal(entradas.length, 2, "duas execucoes reais, duas entradas");
  assert.deepEqual(
    entradas.map((e) => e.titulo),
    ["deve recusar sem o id na chave", "deve recusar sem a empresa na chave"],
  );
  // A tag e a mesma para todos os casos e continua rastreando endpoint/cat/campo.
  for (const entrada of entradas) {
    assert.equal(entrada.endpoint, "POST /x");
    assert.deepEqual(entrada.cats, ["CAT-02"]);
    assert.deepEqual(entrada.campos, ["id", "enterpriseId"]);
    assert.equal(entrada.dataDriven, true);
    assert.equal(entrada.tituloTemplate, "deve recusar sem ${rotulo} na chave");
  }
});

test("array nao literal mantem o comportamento atual: uma entrada com o template", () => {
  const spec = `describe("x", () => {
  CAMPOS.forEach(({ campo }) => {
    // @endpoint POST /x  @cat CAT-02  @campo a,b
    it(\`deve recusar sem \${campo}\`, () => {});
  });
});
`;
  const entradas = extrairTags(spec, "validacoes.cy.js");

  assert.equal(entradas.length, 1, "sem o array nao da para saber quantas execucoes existem");
  assert.equal(entradas[0].titulo, "deve recusar sem ${campo}");
  assert.equal(entradas[0].dataDriven, undefined);
});

test("it estatico nao e afetado, mesmo dentro de um bloco data-driven", () => {
  const spec = `describe("x", () => {
  [{ campo: "a" }].forEach(({ campo }) => {
    // @endpoint POST /x @cat CAT-01
    it("titulo estavel", () => { usar(campo); });
  });
});
`;
  const entradas = extrairTags(spec, "crud.cy.js");
  assert.equal(entradas.length, 1);
  assert.equal(entradas[0].titulo, "titulo estavel");
});

test("blocosDataDriven ignora forEach de alvo nomeado e casa o mais interno", () => {
  const blocos = blocosDataDriven(SPEC_RESOLVIVEL);
  assert.equal(blocos.length, 1);
  assert.equal(blocos[0].casos.length, 2);

  const aninhado = `[{ a: "1" }].forEach(({ a }) => {
    [{ b: "2" }].forEach(({ b }) => {
      it(\`x \${b}\`, () => {});
    });
  });`;
  const offsetDoIt = aninhado.indexOf("it(`");
  assert.deepEqual(resolverTitulos("x ${b}", aninhado, offsetDoIt), ["x 2"]);
});

test("titulos resolvidos colidindo invalidam o bloco (nao daria para distinguir no report)", () => {
  const spec = `[{ campo: "a", rotulo: "mesmo" }, { campo: "b", rotulo: "mesmo" }].forEach(({ campo, rotulo }) => {
    it(\`x \${rotulo}\`, () => { usar(campo); });
  });`;
  const offsetDoIt = spec.indexOf("it(`");
  assert.equal(resolverTitulos("x ${rotulo}", spec, offsetDoIt), undefined);
});

// ---------------------------------------------------------------------------
// Alerta DINAMICO
// ---------------------------------------------------------------------------

test("DINAMICO cala para titulo resolvido e continua avisando para o irresolvivel", () => {
  const resolvido = extrairTags(SPEC_RESOLVIVEL, "a.cy.js");
  const semAlerta = alertasDeIntegridade({ dir: ".", its: resolvido });
  assert.equal(
    semAlerta.alertas.some((a) => a.codigo === "DINAMICO"),
    false,
    "resolvido nao pode mais ser tratado como irrastreavel",
  );

  const irresolvivel = extrairTags(
    "CAMPOS.forEach(({ campo }) => {\n  it(`x ${campo}`, () => {});\n});\n",
    "b.cy.js",
  );
  const comAlerta = alertasDeIntegridade({ dir: ".", its: irresolvivel });
  const alerta = comAlerta.alertas.find((a) => a.codigo === "DINAMICO");
  assert.ok(alerta, "o que nao resolve continua sinalizado");
  assert.match(alerta.detalhe, /array literal/);
});
