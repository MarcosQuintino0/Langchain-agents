import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  bindingsDoBloco,
  blocosDataDriven,
  lerArrayLiteral,
  resolverTemplate,
  resolverTitulos,
} from "../../../skills/qa-api/scripts/cobertura/dinamicos.mjs";
import { extrairTags } from "../../../skills/qa-api/scripts/cobertura/tags.mjs";
import { alertasDeIntegridade } from "../../../skills/qa-api/scripts/cobertura/integridade.mjs";
import { validateSuite } from "../../../skills/qa-api/scripts/validar-suite-gerada.mjs";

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
// Bindings: parametro identificador, indice e lista de strings
// ---------------------------------------------------------------------------

test("lista de strings com parametro identificador resolve titulo e binding", () => {
  const spec = `[
    "GET /crm/x/all",
    "POST /crm/x/insert",
  ].forEach((endpoint) => {
    it(\`deve bloquear \${endpoint} sem credencial\`, () => { invocar(endpoint); });
  });`;
  const blocos = blocosDataDriven(spec);
  assert.equal(blocos.length, 1);
  assert.deepEqual(bindingsDoBloco(blocos[0]), [
    { endpoint: "GET /crm/x/all" },
    { endpoint: "POST /crm/x/insert" },
  ]);

  const offsetDoIt = spec.indexOf("it(`");
  assert.deepEqual(resolverTitulos("deve bloquear ${endpoint} sem credencial", spec, offsetDoIt), [
    "deve bloquear GET /crm/x/all sem credencial",
    "deve bloquear POST /crm/x/insert sem credencial",
  ]);
});

test("segundo parametro identificador recebe o indice, como no proprio JavaScript", () => {
  const comIdentificador = blocosDataDriven(`["a", "b"].forEach((caso, indice) => {
    it(\`x \${caso} \${indice}\`, () => {});
  });`);
  assert.deepEqual(bindingsDoBloco(comIdentificador[0]), [
    { caso: "a", indice: 0 },
    { caso: "b", indice: 1 },
  ]);

  const comDestructuring = blocosDataDriven(`[{ campo: "id" }].forEach(({ campo }, posicao) => {
    it(\`x \${campo} \${posicao}\`, () => {});
  });`);
  assert.deepEqual(bindingsDoBloco(comDestructuring[0]), [{ campo: "id", posicao: 0 }]);
});

// ---------------------------------------------------------------------------
// Tags dinamicas resolvidas por caso
// ---------------------------------------------------------------------------

const SPEC_TAG_DINAMICA = `describe("x", () => {
  [
    "GET /crm/x/all",
    "POST /crm/x/insert",
  ].forEach((endpoint) => {
    // @endpoint \${endpoint}  @cat CAT-08  @alvo sem-credencial
    it(\`deve bloquear \${endpoint} sem credencial\`, () => {
      invocar(endpoint);
    });
  });
});
`;

test("tag com \\${...} e resolvida caso a caso: cada entrada rastreia o proprio endpoint", () => {
  const entradas = extrairTags(SPEC_TAG_DINAMICA, "transversais.cy.js");

  assert.equal(entradas.length, 2);
  assert.deepEqual(
    entradas.map((entrada) => entrada.endpoint),
    ["GET /crm/x/all", "POST /crm/x/insert"],
    "a tag deixa de ser uma so para o loop: vira uma por caso",
  );
  for (const entrada of entradas) {
    assert.deepEqual(entrada.cats, ["CAT-08"]);
    assert.equal(entrada.alvo, "sem-credencial");
    assert.equal(entrada.dataDriven, true);
    assert.equal(entrada.tagDinamicaNaoResolvida, undefined);
  }
});

test("@campo \\${campo} por iteracao substitui o lump de todos os campos numa tag so", () => {
  const spec = `[
    { campo: "description", tipo: "string" },
    { campo: "pk.id", tipo: "number" },
  ].forEach(({ campo, tipo }) => {
    // @endpoint POST /crm/x/insert  @cat CAT-03  @campo \${campo}  @alvo tipo-incompativel
    it(\`deve recusar \${campo} em tipo incompativel (\${tipo})\`, () => { usar(campo); });
  });
`;
  const entradas = extrairTags(spec, "validacoes.cy.js");
  assert.deepEqual(
    entradas.map((entrada) => entrada.campos),
    [["description"], ["pk.id"]],
    "cada caso prova exatamente o campo que exercitou",
  );
});

test("celulas identicas: o spec expandido e o data-driven produzem a mesma cobertura", () => {
  const expandido = `describe("x", () => {
  // @endpoint GET /crm/x/all  @cat CAT-08  @alvo sem-credencial
  it("deve bloquear GET /crm/x/all sem credencial", () => { invocar("GET /crm/x/all"); });

  // @endpoint POST /crm/x/insert  @cat CAT-08  @alvo sem-credencial
  it("deve bloquear POST /crm/x/insert sem credencial", () => { invocar("POST /crm/x/insert"); });
});
`;
  const celula = ({ endpoint, cats, alvo, titulo }) => ({ endpoint, cats, alvo, titulo });
  assert.deepEqual(
    extrairTags(SPEC_TAG_DINAMICA, "t.cy.js").map(celula),
    extrairTags(expandido, "t.cy.js").map(celula),
    "compressao muda a sintaxe da prova, nunca a aritmetica da cobertura",
  );
});

test("tag dinamica sem bloco resolvivel ganha o flag, nunca passa em silencio", () => {
  // Array importado: quantos casos existem nao e legivel estaticamente.
  const importado = extrairTags(
    `ENDPOINTS.forEach((endpoint) => {
    // @endpoint \${endpoint}  @cat CAT-08
    it(\`deve bloquear \${endpoint}\`, () => { invocar(endpoint); });
  });`,
    "transversais.cy.js",
  );
  assert.equal(importado.length, 1);
  assert.equal(importado[0].tagDinamicaNaoResolvida, true);

  // Titulo estatico dentro do loop: sem fan-out de titulo nao ha caso para resolver a tag.
  const tituloEstatico = extrairTags(
    `["a"].forEach((caso) => {
    // @endpoint POST /x/\${caso}  @cat CAT-01
    it("titulo fixo", () => { usar(caso); });
  });`,
    "crud.cy.js",
  );
  assert.equal(tituloEstatico[0].tagDinamicaNaoResolvida, true);
});

test("tag estatica dentro de bloco data-driven segue exatamente como antes", () => {
  const entradas = extrairTags(SPEC_RESOLVIVEL, "validacoes.cy.js");
  for (const entrada of entradas) {
    assert.equal(entrada.tagDinamicaNaoResolvida, undefined);
    assert.equal(entrada.endpoint, "POST /x");
  }
});

// ---------------------------------------------------------------------------
// QAAPI-034 no gate
// ---------------------------------------------------------------------------

function recursoTemporario(context, conteudoDoSpec) {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-tag-dinamica-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));
  mkdirSync(join(raiz, "_support"), { recursive: true });
  writeFileSync(join(raiz, "validacoes.cy.js"), conteudoDoSpec, "utf8");
  return raiz;
}

test("QAAPI-034: gate reprova tag dinamica irresolvivel e aceita a forma literal", (context) => {
  const irresolvivel = recursoTemporario(
    context,
    `import { Api } from "./_support/api";
CAMPOS.forEach((campo) => {
  // @endpoint POST /x  @cat CAT-02  @campo \${campo}  @alvo omissao
  it(\`deve recusar sem \${campo}\`, () => { Api.criar(campo); });
});
`,
  );
  const reprovado = validateSuite(irresolvivel, { baseSpecs: [] });
  assert.ok(
    reprovado.errors.some((erro) => erro.code === "QAAPI-034"),
    JSON.stringify(reprovado.errors),
  );

  const literal = recursoTemporario(
    context,
    `import { Api } from "./_support/api";
[
  "description",
  "sigla",
].forEach((campo) => {
  // @endpoint POST /x  @cat CAT-02  @campo \${campo}  @alvo omissao
  it(\`deve recusar sem \${campo}\`, () => { Api.criar(campo); });
});
`,
  );
  const aprovado = validateSuite(literal, { baseSpecs: [] });
  assert.equal(
    aprovado.errors.some((erro) => erro.code === "QAAPI-034"),
    false,
    JSON.stringify(aprovado.errors),
  );
});

// ---------------------------------------------------------------------------
// QAAPI-035 — documento de cobertura persistido
// ---------------------------------------------------------------------------

test("QAAPI-035: matriz/inventario no recurso viram aviso; README e specs nao", (context) => {
  const raiz = recursoTemporario(
    context,
    `import { Api } from "./_support/api";
// @endpoint POST /x  @cat CAT-01  @alvo criacao
it("deve criar o recurso", () => { Api.criar(); });
`,
  );
  writeFileSync(join(raiz, "_support", "inventario.md"), "# Inventario\n", "utf8");
  writeFileSync(join(raiz, "_support", "matriz-cobertura.md"), "# Matriz\n", "utf8");
  writeFileSync(join(raiz, "README.md"), "# Como rodar\n", "utf8");

  const resultado = validateSuite(raiz, { baseSpecs: [] });
  const avisos = (resultado.warnings ?? []).filter((aviso) => aviso.code === "QAAPI-035");
  assert.deepEqual(
    avisos.map((aviso) => aviso.file).sort(),
    ["_support/inventario.md", "_support/matriz-cobertura.md"],
    "README nao e copia do gabarito e nao deve ser sinalizado",
  );
  assert.match(avisos[0].message, /_support\/cobertura\.json/);
  assert.equal(
    resultado.errors.some((erro) => erro.code === "QAAPI-035"),
    false,
    "aviso, nunca erro: suite anterior a regra nao pode falhar por um arquivo a mais",
  );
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
