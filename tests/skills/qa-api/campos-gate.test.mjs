import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  extrairCampos,
  detectarNoDeEntidade,
  reconciliarCampos,
  temMagnitude,
  trechoDeDesconhecimento,
  interpretarExcecao,
  validarCamposDoManifesto,
} from "../../../skills/qa-api/scripts/cobertura/campos/index.mjs";
import { extrairTags, parseTagString } from "../../../skills/qa-api/scripts/cobertura/tags.mjs";
import {
  ehExecucaoDireta,
  validateSuite,
} from "../../../skills/qa-api/scripts/validar-suite-gerada.mjs";
import { ehExecucaoDireta as ehExecucaoDiretaRelatorio } from "../../../skills/qa-api/scripts/qa-cobertura.mjs";

// Schema no formato real do consumidor: envelope {code, entity} com a PK aninhada e
// um campo de flag com enum (que dispensa CAT-04 sozinho).
const SCHEMA_ENTIDADE = {
  $schema: "http://json-schema.org/draft-07/schema#",
  type: "object",
  required: ["code", "entity"],
  properties: {
    code: { type: "integer", const: 200 },
    entity: {
      type: "object",
      required: ["pk", "description"],
      properties: {
        pk: {
          type: "object",
          required: ["id", "enterpriseId"],
          properties: {
            id: { type: "integer" },
            enterpriseId: { type: "integer" },
          },
        },
        description: { type: ["string", "null"] },
        ativo: { type: "string", enum: ["S", "N"] },
      },
    },
  },
};

// Campos do schema acima: pk.id, pk.enterpriseId, description (com magnitude) e ativo (enum).
function criarSchemas(context, schema = SCHEMA_ENTIDADE, nome = "x-entidade") {
  const dir = mkdtempSync(join(tmpdir(), "qa-api-schemas-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, `${nome}.schema.json`), JSON.stringify(schema, null, 2), "utf8");
  return dir;
}

function it(endpoint, cat, campos) {
  return { endpoint, cats: [cat], campos, semTag: false, titulo: `t ${cat} ${campos}` };
}

const codigos = (resultado) => resultado.errors.map((erro) => erro.code);
const endpointPadrao = (extra = {}) => ({
  endpoint: "POST /x",
  schemaEntrada: "x-entidade",
  ...extra,
});

// ---------------------------------------------------------------------------
// Extracao do denominador
// ---------------------------------------------------------------------------

test("extrairCampos desembrulha o envelope {code, entity} e achata a PK", () => {
  const no = detectarNoDeEntidade(SCHEMA_ENTIDADE);
  const campos = extrairCampos(no);

  assert.deepEqual([...campos.keys()].sort(), [
    "ativo",
    "description",
    "pk.enterpriseId",
    "pk.id",
  ]);
  // "code" e do envelope, nao da entidade: nao pode virar campo cobravel.
  assert.ok(!campos.has("code"));
  // O container pk nao e campo; as folhas sao.
  assert.ok(!campos.has("pk"));
  assert.equal(campos.get("pk.id").tipos[0], "integer");
  // ["string","null"] normaliza para string: a nulidade nao muda a categoria aplicavel.
  assert.deepEqual(campos.get("description").tipos, ["string"]);
});

test("temMagnitude separa campo com fronteira de campo com conjunto fechado", () => {
  const campos = extrairCampos(detectarNoDeEntidade(SCHEMA_ENTIDADE));
  assert.equal(temMagnitude(campos.get("description")), true, "string tem comprimento");
  assert.equal(temMagnitude(campos.get("pk.id")), true, "integer tem valor");
  assert.equal(temMagnitude(campos.get("ativo")), false, "enum colapsa na CAT-03");
});

// ---------------------------------------------------------------------------
// Tag @campo
// ---------------------------------------------------------------------------

test("parseTagString le @campo simples, com virgula e repetido", () => {
  assert.deepEqual(parseTagString("@endpoint POST /x @cat CAT-04 @campo description").campos, [
    "description",
  ]);
  assert.deepEqual(parseTagString("@cat CAT-02 @campo a,b").campos, ["a", "b"]);
  assert.deepEqual(parseTagString("@cat CAT-02 @campo a @campo b").campos, ["a", "b"]);
  assert.deepEqual(parseTagString("@endpoint POST /x @cat CAT-01").campos, []);
});

test("extrairTags anexa campos ao it e nao quebra specs sem a tag", () => {
  const entradas = extrairTags(
    `// @endpoint POST /x  @cat CAT-04  @campo description  @alvo probe
it("probe de comprimento", () => {});

// @endpoint POST /x @cat CAT-01
it("fluxo principal", () => {});
`,
  );
  assert.deepEqual(entradas[0].campos, ["description"]);
  assert.equal(entradas[0].alvo, "probe");
  assert.deepEqual(entradas[1].campos, []);
});

// ---------------------------------------------------------------------------
// QAAPI-025 — campo nao endereçado
// ---------------------------------------------------------------------------

test("QAAPI-025: campo do schema sem teste e sem excecao vira lacuna", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [endpointPadrao()],
    its: [],
    dirSchemas,
  });

  assert.ok(codigos(resultado).includes("QAAPI-025"));
  // description exige as 3; pk.id e pk.enterpriseId as 3; ativo dispensa CAT-04 -> 11.
  assert.equal(resultado.resumo.lacunas, 11);
  assert.equal(resultado.resumo.dispensadas, 1, "CAT-04 do enum e dispensada sozinha");
  assert.match(
    resultado.errors[0].message,
    /campo "[^"]+" sem CAT-\d\d/,
    "a mensagem precisa nomear campo e categoria",
  );
});

test("QAAPI-025: teste com @campo cobre a celula exata", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [endpointPadrao()],
    its: [it("POST /x", "CAT-04", ["description"])],
    dirSchemas,
  });

  const celula = resultado.linhas[0].celulas.find(
    (item) => item.campo === "description" && item.cat === "CAT-04",
  );
  assert.equal(celula.estado, "coberta");
  assert.equal(resultado.resumo.cobertas, 1);
  // As outras continuam cobradas: cobrir um campo nao absolve os demais.
  assert.equal(resultado.resumo.lacunas, 10);
});

test("QAAPI-025: @campo com sufixo unico resolve o caminho pontilhado (id -> pk.id)", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [endpointPadrao()],
    its: [it("POST /x", "CAT-03", ["id"])],
    dirSchemas,
  });

  const celula = resultado.linhas[0].celulas.find(
    (item) => item.campo === "pk.id" && item.cat === "CAT-03",
  );
  assert.equal(celula.estado, "coberta");
});

test("na fase de gabarito (sem specs) a cobertura por campo nao e cobrada", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [endpointPadrao()],
    its: [],
    dirSchemas,
    verificarCobertura: false,
  });

  assert.ok(!codigos(resultado).includes("QAAPI-025"));
  assert.equal(resultado.resumo.lacunas, 0);
});

// ---------------------------------------------------------------------------
// QAAPI-026 — excecoes
// ---------------------------------------------------------------------------

test("interpretarExcecao le o prefixo de estado e cai em naoAplica sem prefixo", () => {
  assert.deepEqual(interpretarExcecao("bloqueada: regra vive no core"), {
    estado: "bloqueada",
    motivo: "regra vive no core",
    explicito: true,
  });
  const semPrefixo = interpretarExcecao("campo de auditoria do servidor");
  assert.equal(semPrefixo.estado, "naoAplica");
  assert.equal(semPrefixo.explicito, false);
});

test("trechoDeDesconhecimento reconhece as desculpas que apagaram campos", () => {
  // Justificativas VERBATIM dos manifestos que deixaram ~8 campos sem teste nenhum.
  // Sao a razao de existir deste check: cada uma descreve o limite do autor, nao a
  // inexistencia da capacidade no endpoint.
  assert.ok(
    trechoDeDesconhecimento(
      "Sem enum/formato de entrada declarado nos campos graváveis de Reason alem do tipo da chave",
    ),
    "lista de substantivos com barra precisa ser reconhecida",
  );
  assert.ok(
    trechoDeDesconhecimento(
      "A entidade Reason nao declara min/max de descricao nem de numericos no codigo disponivel",
    ),
  );
  assert.ok(
    trechoDeDesconhecimento(
      "Deduplicacao/idempotencia de escrita reside no service generico compilado (crm-core) indisponivel como fonte",
    ),
  );
  assert.ok(
    trechoDeDesconhecimento(
      "campos do filtro Node nao tem contrato de tipo/enum exposto nas fontes fornecidas",
    ),
  );
  assert.ok(trechoDeDesconhecimento("nao foi possivel confirmar o limite"));
  assert.ok(trechoDeDesconhecimento("nao encontrei restricao de tamanho"));

  // Prova de inexistencia real nao pode ser confundida com desconhecimento: quem
  // demonstra que a capacidade nao existe continua podendo usar naoAplica.
  assert.equal(
    trechoDeDesconhecimento("o endpoint nao recebe corpo: e um GET sem parametros"),
    undefined,
  );
  assert.equal(
    trechoDeDesconhecimento("campo de auditoria preenchido no prePersist; nao e entrada do cliente"),
    undefined,
  );
});

test("QAAPI-026: naoAplica por desconhecimento e rejeitado; pendente/bloqueada passa", (context) => {
  const dirSchemas = criarSchemas(context);
  const motivo = "sem limite declarado na fonte disponivel";

  const comoNaoAplica = reconciliarCampos({
    endpoints: [endpointPadrao({ campos: { description: { "CAT-04": `naoAplica: ${motivo}` } } })],
    its: [],
    dirSchemas,
  });
  const erro = comoNaoAplica.errors.find((item) => item.code === "QAAPI-026");
  assert.ok(erro, "desconhecimento nao pode fechar a categoria como naoAplica");
  assert.match(erro.message, /pendente|bloqueada/, "a mensagem precisa indicar a saida correta");

  // O MESMO motivo, declarado com honestidade, e aceito — e continua visivel como buraco.
  const comoBloqueada = reconciliarCampos({
    endpoints: [endpointPadrao({ campos: { description: { "CAT-04": `bloqueada: ${motivo}` } } })],
    its: [],
    dirSchemas,
  });
  assert.ok(!codigos(comoBloqueada).includes("QAAPI-026"));
  assert.equal(comoBloqueada.resumo.bloqueadas, 1);
});

test("QAAPI-026: excecao no formato compacto vale para as categorias do campo", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [
      endpointPadrao({
        campos: { description: "naoAplica: campo derivado do servidor no prePersist" },
      }),
    ],
    its: [],
    dirSchemas,
  });

  const deDescription = resultado.linhas[0].celulas.filter((item) => item.campo === "description");
  assert.equal(deDescription.length, 3);
  assert.ok(deDescription.every((item) => item.estado === "naoAplica"));
});

test("QAAPI-026: excecao fraca e excecao para campo inexistente sao reportadas", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [
      endpointPadrao({
        campos: { description: { "CAT-02": "n/a" }, naoExiste: "naoAplica: campo fantasma aqui" },
      }),
    ],
    its: [],
    dirSchemas,
  });

  const mensagens = resultado.errors.filter((e) => e.code === "QAAPI-026").map((e) => e.message);
  assert.ok(mensagens.some((m) => /excecao fraca/.test(m)));
  assert.ok(mensagens.some((m) => /nao existe no schema/.test(m)));
});

// ---------------------------------------------------------------------------
// QAAPI-027 — superficie de entrada declarada
// ---------------------------------------------------------------------------

test("QAAPI-027: escrita sem schemaEntrada so reprova com exigir", (context) => {
  const dirSchemas = criarSchemas(context);
  const semExigir = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x" }],
    its: [],
    dirSchemas,
  });
  assert.deepEqual(semExigir.errors, [], "sem a flag, suites antigas seguem passando");

  const comExigir = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x" }],
    its: [],
    dirSchemas,
    exigir: true,
  });
  assert.ok(codigos(comExigir).includes("QAAPI-027"));
});

test("QAAPI-027: leitura sem corpo nao e cobrada; semCorpo justificado dispensa", (context) => {
  const dirSchemas = criarSchemas(context);
  const leitura = reconciliarCampos({
    endpoints: [{ endpoint: "GET /x/all" }],
    its: [],
    dirSchemas,
    exigir: true,
  });
  assert.deepEqual(leitura.errors, [], "GET nao recebe corpo: nada a cobrar");

  const comSemCorpo = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x/acao", semCorpo: "aciona rotina sem payload; sem entrada" }],
    its: [],
    dirSchemas,
    exigir: true,
  });
  assert.deepEqual(comSemCorpo.errors, []);

  const justificativaFraca = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x/acao", semCorpo: "n/a" }],
    its: [],
    dirSchemas,
    exigir: true,
  });
  assert.ok(codigos(justificativaFraca).includes("QAAPI-027"));
});

test("QAAPI-027: schemaEntrada que nao resolve e denunciado", (context) => {
  const dirSchemas = criarSchemas(context);
  const resultado = reconciliarCampos({
    endpoints: [endpointPadrao({ schemaEntrada: "nao-existe" })],
    its: [],
    dirSchemas,
  });

  assert.ok(codigos(resultado).includes("QAAPI-027"));
  assert.match(resultado.errors[0].message, /nao encontrado/);
});

// ---------------------------------------------------------------------------
// Integracao com o gate
// ---------------------------------------------------------------------------

function criarRecursoCompleto(context, { manifesto, spec }) {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-campos-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));

  const escrever = (caminho, conteudo) => {
    const destino = join(raiz, caminho);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, conteudo, "utf8");
  };
  // Layout canonico: subpasta do recurso dentro do diretorio de schemas.
  escrever(
    "cypress/fixtures/schemas/x/entidade.schema.json",
    JSON.stringify(SCHEMA_ENTIDADE, null, 2),
  );
  escrever("cypress/e2e/apis/x/_support/cobertura.json", JSON.stringify(manifesto, null, 2));
  if (spec) escrever("cypress/e2e/apis/x/crud.cy.js", spec);
  return join(raiz, "cypress", "e2e", "apis", "x");
}

// Manifesto que contabiliza as 12 categorias, para isolar o efeito da dimensao de campo.
function endpointDoManifesto(endpoint, extra = {}) {
  const naoAplica = {};
  for (let n = 2; n <= 12; n += 1) {
    naoAplica[`CAT-${String(n).padStart(2, "0")}`] =
      `nao se aplica a ${endpoint} porque a capacidade nao existe nesse endpoint`;
  }
  return { endpoint, cats: ["CAT-01"], naoAplica, ...extra };
}

test("gate: schemaEntrada declarado faz o campo sem teste reprovar (QAAPI-025)", (context) => {
  const root = criarRecursoCompleto(context, {
    manifesto: {
      recurso: "x",
      endpoints: [endpointDoManifesto("POST /x", { schemaEntrada: "entidade" })],
    },
    spec: `// @endpoint POST /x @cat CAT-01\nit("fluxo principal", () => {});\n`,
  });

  const resultado = validateSuite(root, { manifestOnly: true, requireManifest: true });
  assert.equal(resultado.valid, false);
  const deCampo = resultado.errors.filter((erro) => erro.code === "QAAPI-025");
  assert.ok(deCampo.length > 0, "o schema localizado pela subida de diretorio deve ser cobrado");
  assert.equal(deCampo[0].file, "_support/cobertura.json");
});

test("gate: manifesto sem a dimensao de campo continua valido (retrocompatibilidade)", (context) => {
  const root = criarRecursoCompleto(context, {
    manifesto: { recurso: "x", endpoints: [endpointDoManifesto("POST /x")] },
    spec: `// @endpoint POST /x @cat CAT-01\nit("fluxo principal", () => {});\n`,
  });

  const resultado = validateSuite(root, { manifestOnly: true, requireManifest: true });
  assert.equal(resultado.valid, true, JSON.stringify(resultado.errors));
});

test("gate: cobrindo todos os campos por tag e excecao o recurso fica valido", (context) => {
  const spec = [
    "// @endpoint POST /x @cat CAT-01",
    'it("fluxo principal", () => {});',
    "// @endpoint POST /x @cat CAT-02 @campo description,pk.id,pk.enterpriseId,ativo",
    'it("omite cada campo do corpo", () => {});',
    "// @endpoint POST /x @cat CAT-03 @campo description,pk.id,pk.enterpriseId,ativo",
    'it("rejeita tipo incompativel por campo", () => {});',
    "// @endpoint POST /x @cat CAT-04 @campo description,pk.id,pk.enterpriseId",
    'it("probe de magnitude por campo", () => {});',
    "",
  ].join("\n");
  const root = criarRecursoCompleto(context, {
    manifesto: {
      recurso: "x",
      endpoints: [endpointDoManifesto("POST /x", { schemaEntrada: "entidade" })],
    },
    spec,
  });

  const resultado = validateSuite(root, { manifestOnly: true, requireManifest: true });
  assert.equal(resultado.valid, true, JSON.stringify(resultado.errors));
});

// ---------------------------------------------------------------------------
// QAAPI-029 — layout do diretorio de schemas
// ---------------------------------------------------------------------------

test("QAAPI-029: schema na raiz e sinalizado; em subpasta do recurso passa", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "qa-api-layout-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const conteudo = JSON.stringify(SCHEMA_ENTIDADE, null, 2);

  // Layout legado: arquivo achatado com prefixo do recurso na raiz.
  writeFileSync(join(dir, "x-entidade.schema.json"), conteudo, "utf8");
  const naRaiz = reconciliarCampos({
    endpoints: [endpointPadrao()],
    its: [],
    recurso: "x",
    dirSchemas: dir,
    verificarCobertura: false,
  });
  const aviso = naRaiz.errors.find((erro) => erro.code === "QAAPI-029");
  assert.ok(aviso, "schema achatado na raiz precisa ser sinalizado");
  assert.match(aviso.message, /x\/entidade/, "a mensagem precisa indicar o destino canonico");

  // Layout canonico: subpasta do recurso, referenciada pelo nome curto.
  mkdirSync(join(dir, "x"), { recursive: true });
  writeFileSync(join(dir, "x", "entidade.schema.json"), conteudo, "utf8");
  const porRecurso = reconciliarCampos({
    endpoints: [endpointPadrao({ schemaEntrada: "entidade" })],
    its: [],
    recurso: "x",
    dirSchemas: dir,
    verificarCobertura: false,
  });
  assert.equal(
    porRecurso.errors.some((erro) => erro.code === "QAAPI-029"),
    false,
    "subpasta do recurso e o layout canonico",
  );

  // Referencia ja pontilhada ("x/entidade") tambem e canonica.
  const pontilhado = reconciliarCampos({
    endpoints: [endpointPadrao({ schemaEntrada: "x/entidade" })],
    its: [],
    recurso: "x",
    dirSchemas: dir,
    verificarCobertura: false,
  });
  assert.deepEqual(pontilhado.errors, []);
});

// ---------------------------------------------------------------------------
// Guard de execucao direta (o gate silenciosamente ausente)
// ---------------------------------------------------------------------------

test("guard de CLI reconhece o proprio caminho e ignora outro script", () => {
  const proprio = fileURLToPath(
    new URL("../../../skills/qa-api/scripts/validar-suite-gerada.mjs", import.meta.url),
  );
  const outro = fileURLToPath(
    new URL("../../../skills/qa-api/scripts/qa-cobertura.mjs", import.meta.url),
  );

  assert.equal(ehExecucaoDireta(proprio), true);
  assert.equal(ehExecucaoDireta(outro), false);
  assert.equal(ehExecucaoDireta(undefined), false);
  assert.equal(ehExecucaoDiretaRelatorio(outro), true, "cada script reconhece o proprio arquivo");

  // Caixa diferente na letra do drive nao pode transformar o CLI em no-op silencioso.
  if (process.platform === "win32" && /^[A-Za-z]:/.test(proprio)) {
    const trocado = proprio[0] === proprio[0].toUpperCase()
      ? proprio[0].toLowerCase() + proprio.slice(1)
      : proprio[0].toUpperCase() + proprio.slice(1);
    assert.equal(ehExecucaoDireta(trocado), true, "drive em caixa diferente deve executar igual");
  }
});

// ---------------------------------------------------------------------------
// Correcoes de defeitos do proprio gate
// ---------------------------------------------------------------------------

test("@campo entre aspas expressa nome que comeca com @ (discriminador de filtro)", () => {
  // Sem aspas o nome colidiria com o inicio de outra tag e o campo ficava inexprimivel.
  assert.deepEqual(parseTagString('@endpoint POST /x @cat CAT-03 @campo "@type"').campos, [
    "@type",
  ]);
  assert.deepEqual(parseTagString("@cat CAT-03 @campo '@type'").campos, ["@type"]);
  // A forma sem aspas segue funcionando e nao engole a tag seguinte.
  const misto = parseTagString("@endpoint POST /x @cat CAT-02 @campo nome @alvo ausencia");
  assert.deepEqual(misto.campos, ["nome"]);
  assert.equal(misto.alvo, "ausencia");
});

test("import de modulo com ponto no nome resolve (asserts.base, auth.api)", (context) => {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-import-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));
  const escrever = (caminho, conteudo) => {
    const destino = join(raiz, caminho);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, conteudo, "utf8");
  };
  escrever("cypress/support/api/asserts.base.js", "export const validar = () => true;\n");
  escrever(
    "cypress/e2e/apis/x/_support/asserts.js",
    'import { validar } from "../../../../support/api/asserts.base";\nexport const usar = () => validar();\n',
  );
  escrever(
    "cypress/e2e/apis/x/crud.cy.js",
    '/**\n * Recurso X.\n */\nimport { usar } from "./_support/asserts.js";\n// @endpoint POST /x @cat CAT-01\nit("cria", () => { usar(); });\n',
  );
  escrever(
    "cypress/e2e/apis/x/_support/cobertura.json",
    JSON.stringify({ recurso: "x", endpoints: [endpointDoManifesto("POST /x")] }, null, 2),
  );

  const resultado = validateSuite(join(raiz, "cypress", "e2e", "apis", "x"), {
    baseSpecs: [],
  });
  const naoResolvido = resultado.errors.filter(
    (erro) => erro.code === "QAAPI-004" && /asserts\.base/.test(erro.message),
  );
  assert.equal(naoResolvido.length, 0, JSON.stringify(resultado.errors));
});

test("declaracao longa sem 'from' nao trava o parser de imports", (context) => {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-backtrack-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));
  const membros = Array.from({ length: 40 }, (_, i) => `  metodo${i}: (parametro) => parametro,`);
  const destino = join(raiz, "_support", "api.js");
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, `export const RecursoApi = {\n${membros.join("\n")}\n};\n`, "utf8");
  writeFileSync(
    join(raiz, "_support", "cobertura.json"),
    JSON.stringify({ recurso: "x", endpoints: [endpointDoManifesto("POST /x")] }, null, 2),
    "utf8",
  );

  // Antes da correcao o backtracking exponencial travava aqui por minutos.
  const inicio = process.hrtime.bigint();
  validateSuite(raiz, { baseSpecs: [] });
  const decorridoMs = Number(process.hrtime.bigint() - inicio) / 1e6;
  assert.ok(decorridoMs < 5000, `validacao demorou ${decorridoMs.toFixed(0)}ms`);
});

test("validarCamposDoManifesto anexa arquivo e linha do endpoint", (context) => {
  const dirSchemas = criarSchemas(context);
  const dados = {
    recurso: "x",
    endpoints: [endpointPadrao()],
  };
  const rawText = JSON.stringify(dados, null, 2);
  const resultado = validarCamposDoManifesto(dados, {
    arquivo: "_support/cobertura.json",
    rawText,
    dirSchemas,
  });

  assert.ok(resultado.errors.length > 0);
  assert.equal(resultado.errors[0].file, "_support/cobertura.json");
  assert.ok(resultado.errors[0].line >= 1);
});
