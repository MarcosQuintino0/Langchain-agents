import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  analisar,
  construirMatriz,
  extrairTags,
  gerarHtml,
  lerManifesto,
} from "../../../skills/qa-api/scripts/qa-cobertura.mjs";
import { parseTagString } from "../../../skills/qa-api/scripts/cobertura/tags.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const script = join(repoRoot, "skills", "qa-api", "scripts", "qa-cobertura.mjs");

function createTemporarySuite() {
  return mkdtempSync(join(tmpdir(), "qa-api-cobertura-"));
}

function write(root, path, content) {
  const destino = join(root, path);
  mkdirSync(dirname(destino), { recursive: true });
  writeFileSync(destino, content, "utf8");
}

// Dois specs tagueados (um it com @alvo, um sem @alvo), um it sem tag nenhuma,
// mais o manifesto do esperado e um report.json (um passou, um falhou).
function createFixture(root) {
  write(
    root,
    "criacao.cy.js",
    `// @endpoint POST /service-requests  @cat CAT-04  @alvo title-limite-superior
it("deve rejeitar title com 121 caracteres sem criar registro", () => {
  cy.wrap(422).should("equal", 422);
});

// @endpoint POST /service-requests @cat CAT-01
it("deve criar service-request valido", () => {
  cy.wrap(201).should("equal", 201);
});

it("deve fazer algo sem tag nenhuma", () => {
  cy.wrap(true).should("equal", true);
});
`,
  );
  write(
    root,
    "listagem.cy.js",
    `// @endpoint GET /service-requests @cat CAT-10
it("deve paginar resultados", () => {
  cy.wrap(200).should("equal", 200);
});
`,
  );
  write(
    root,
    "_support/cobertura.json",
    `${JSON.stringify(
      {
        recurso: "service-requests",
        endpoints: [
          {
            endpoint: "POST /service-requests",
            cats: ["CAT-01", "CAT-02", "CAT-04", "CAT-08"],
            naoAplica: { "CAT-12": "endpoint nao recebe arquivo" },
          },
          { endpoint: "GET /service-requests", cats: ["CAT-10"] },
        ],
      },
      null,
      2,
    )}\n`,
  );
  write(
    root,
    "report.json",
    `${JSON.stringify(
      {
        stats: { suites: 1, tests: 3, passes: 1, failures: 1, pending: 0 },
        results: [
          {
            title: "service-requests",
            tests: [
              {
                title: "deve rejeitar title com 121 caracteres sem criar registro",
                fullTitle:
                  "service-requests deve rejeitar title com 121 caracteres sem criar registro",
                state: "passed",
                pass: true,
                fail: false,
              },
              {
                title: "deve criar service-request valido",
                fullTitle: "service-requests deve criar service-request valido",
                state: "failed",
                pass: false,
                fail: true,
              },
            ],
          },
        ],
      },
      null,
      2,
    )}\n`,
  );
  return { reportPath: join(root, "report.json") };
}

function fixture(context) {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const meta = createFixture(root);
  return { root, ...meta };
}

function celula(model, endpoint, cat) {
  const linha = model.linhas.find((item) => item.endpoint === endpoint);
  assert.ok(linha, `endpoint ausente na matriz: ${endpoint}`);
  const alvo = linha.celulas.find((item) => item.cat === cat);
  assert.ok(alvo, `categoria ausente na linha: ${cat}`);
  return alvo;
}

test("extrairTags le @endpoint/@cat/@alvo e marca it sem tag", () => {
  const source = `// @endpoint POST /service-requests  @cat CAT-04  @alvo title-limite-superior
it("deve rejeitar title com 121 caracteres sem criar registro", () => {
  cy.wrap(422).should("equal", 422);
});

it("deve fazer algo sem tag nenhuma", () => {
  cy.wrap(true).should("equal", true);
});
`;

  const entradas = extrairTags(source);

  assert.equal(entradas.length, 2);
  const [tagueado, semTag] = entradas;

  assert.equal(tagueado.endpoint, "POST /service-requests");
  assert.deepEqual(tagueado.cats, ["CAT-04"]);
  assert.equal(tagueado.alvo, "title-limite-superior");
  assert.equal(tagueado.semTag, false);
  assert.equal(tagueado.linha, 2);
  assert.equal(
    tagueado.titulo,
    "deve rejeitar title com 121 caracteres sem criar registro",
  );

  assert.equal(semTag.semTag, true);
  assert.equal(semTag.endpoint, null);
  assert.deepEqual(semTag.cats, []);
  assert.equal(semTag.alvo, null);
});

test("extrairTags preserva o texto bruto de titulos template com ${...}", () => {
  const source =
    "// @endpoint GET /service-requests/:id @cat CAT-01\n" +
    "it(`deve retornar ${id} existente`, () => {});\n";

  const [entrada] = extrairTags(source);

  assert.equal(entrada.endpoint, "GET /service-requests/:id");
  assert.deepEqual(entrada.cats, ["CAT-01"]);
  assert.equal(entrada.titulo, "deve retornar ${id} existente");
});

test("extrairTags: parser robusto (comentado, test/specify, CAT-010, linha em branco)", () => {
  // it comentado NAO conta como teste.
  const comentado = extrairTags(
    `// @endpoint POST /x @cat CAT-01\n// it("removido", () => {})\nit("real", () => {})`,
  );
  assert.equal(comentado.length, 1);
  assert.equal(comentado[0].titulo, "real");

  // test() e specify() sao visiveis (nao so it()).
  assert.equal(
    extrairTags(`// @endpoint POST /x @cat CAT-01\ntest("a", () => {});\nspecify("b", () => {})`).length,
    2,
  );

  // CAT-010 nao e lido como CAT-01.
  const dezena = parseTagString("@cat CAT-010");
  assert.deepEqual(dezena.cats, []);
  assert.deepEqual(dezena.catsInvalidas, ["CAT-010"]);

  // Linha em branco entre a tag e o it nao perde a tag (concorda com o gate).
  const comBranco = extrairTags(`// @endpoint POST /x @cat CAT-01\n\nit("com branco", () => {})`);
  assert.equal(comBranco[0].semTag, false);
  assert.equal(comBranco[0].endpoint, "POST /x");

  // it dentro de string nao conta como teste.
  assert.equal(extrairTags(`const s = "it(\\"fake\\", () => {})";`).length, 0);
});

test("categoria esperada no manifesto sem it correspondente vira lacuna", (context) => {
  const { root } = fixture(context);

  const model = analisar(root);

  assert.equal(celula(model, "POST /service-requests", "CAT-02").estado, "lacuna");
  assert.equal(celula(model, "POST /service-requests", "CAT-08").estado, "lacuna");
  // as categorias cobertas por it nao sao lacuna
  assert.equal(celula(model, "POST /service-requests", "CAT-04").estado, "declarada");
  assert.equal(celula(model, "GET /service-requests", "CAT-10").estado, "declarada");
});

test("com --report um it que passou vira aprovada; sem report fica declarada", (context) => {
  const { root, reportPath } = fixture(context);

  const semReport = analisar(root);
  assert.equal(semReport.resumo.temReport, false);
  assert.equal(celula(semReport, "POST /service-requests", "CAT-04").estado, "declarada");
  assert.equal(semReport.resumo.aprovadas, 0);

  const comReport = analisar(root, { reportPath });
  assert.equal(comReport.resumo.temReport, true);
  // it "deve rejeitar title..." passou -> aprovada
  assert.equal(celula(comReport, "POST /service-requests", "CAT-04").estado, "aprovada");
  // it "deve criar..." falhou no report -> celula "falhou", nunca verde
  assert.equal(celula(comReport, "POST /service-requests", "CAT-01").estado, "falhou");
  assert.equal(comReport.resumo.aprovadas, 1);
});

test("célula com alvos mistos (um passa, um falha) fica 'falhou', nunca aprovada", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    root,
    "crud.cy.js",
    `// @endpoint POST /x  @cat CAT-01  @alvo passa
it("cria e persiste", () => { cy.wrap(201).should("equal", 201); });
// @endpoint POST /x  @cat CAT-01  @alvo falha
it("cria no limite e persiste", () => { cy.wrap(1).should("equal", 1); });
`,
  );
  write(root, "_support/cobertura.json", JSON.stringify({ recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01"] }] }));
  write(
    root,
    "report.json",
    JSON.stringify({
      results: [
        {
          title: "X",
          tests: [
            { title: "cria e persiste", fullTitle: "cria e persiste", state: "passed", pass: true },
            { title: "cria no limite e persiste", fullTitle: "cria no limite e persiste", state: "failed", fail: true },
          ],
        },
      ],
    }),
  );

  const model = analisar(root, { reportPath: join(root, "report.json") });
  const cel = celula(model, "POST /x", "CAT-01");
  assert.equal(cel.its.length, 2, "a categoria tem dois alvos");
  assert.equal(cel.estado, "falhou", "um alvo falhou: a célula não pode ficar verde");
  assert.equal(model.resumo.aprovadas, 0, "nada aprovado enquanto houver falha na categoria");
});

test("dois diretórios reprovam em vez de escolher o primeiro em silêncio", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, "crud.cy.js", `// @endpoint POST /x @cat CAT-01\nit("cria", () => {});\n`);
  write(root, "_support/cobertura.json", JSON.stringify({ recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01"] }] }));

  // Nasce de `npm run qa:cobertura -- <recurso>` sobre um script que já fixou o
  // diretório: os dois chegam no argv. Escolher o primeiro entrega o relatório da
  // suíte inteira a quem pediu um recurso — escopo errado que ninguém confere.
  const resultado = spawnSync(process.execPath, [script, root, join(root, "sub"), "--json"], {
    encoding: "utf8",
  });
  assert.equal(resultado.status, 1, "aceitou dois caminhos");
  assert.match(resultado.stderr, /dois diretorios informados/);
  assert.equal(resultado.stdout.trim(), "", "gerou relatório mesmo com escopo ambíguo");
});

test("reporter json de fábrica do Cypress: estado vem da lista, não de um campo", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    root,
    "crud.cy.js",
    `// @endpoint POST /p  @cat CAT-01
it("deve criar e persistir", () => {});
// @endpoint POST /p  @cat CAT-02
it("deve rejeitar campo obrigatório ausente", () => {});
`,
  );
  write(
    root,
    "_support/cobertura.json",
    JSON.stringify({ recurso: "p", endpoints: [{ endpoint: "POST /p", cats: ["CAT-01", "CAT-02"] }] }),
  );

  // Forma REAL do reporter `json` que vem no Cypress: nenhum teste carrega
  // state/pass/fail; a informação está em qual lista ele aparece, e o mesmo
  // objeto é repetido em `tests` e em `passes`/`failures`. Sem ler as listas, o
  // relatório saía com "aprovadas: 0" e "falhas: 0" numa suíte que rodou de
  // verdade — errado para os dois lados e sem nenhum aviso.
  const passou = { title: "deve criar e persistir", fullTitle: "deve criar e persistir", duration: 12, err: {} };
  const falhou = {
    title: "deve rejeitar campo obrigatório ausente",
    fullTitle: "deve rejeitar campo obrigatório ausente",
    duration: 8,
    err: { message: "esperava 422" },
  };
  write(
    root,
    "report.json",
    JSON.stringify({
      stats: { suites: 1, tests: 2, passes: 1, failures: 1, pending: 0 },
      tests: [passou, falhou],
      pending: [],
      failures: [falhou],
      passes: [passou],
    }),
  );

  const model = analisar(root, { reportPath: join(root, "report.json") });
  assert.equal(celula(model, "POST /p", "CAT-01").estado, "aprovada", "o que passou ficou sem crédito");
  assert.equal(celula(model, "POST /p", "CAT-02").estado, "falhou", "a falha real sumiu do relatório");
  assert.equal(model.resumo.aprovadas, 1);
  assert.equal(model.resumo.falhas, 1);
});

test("casamento de título é exato: 'criar usuario' não é aprovado por 'criar usuario admin'", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, "crud.cy.js", `// @endpoint POST /u @cat CAT-01\nit("deve criar usuario", () => {});\n`);
  write(root, "_support/cobertura.json", JSON.stringify({ recurso: "u", endpoints: [{ endpoint: "POST /u", cats: ["CAT-01"] }] }));
  write(root, "report.json", JSON.stringify({ results: [{ title: "U", tests: [
    { title: "deve criar usuario administrador", fullTitle: "deve criar usuario administrador", state: "passed", pass: true },
  ] }] }));

  const model = analisar(root, { reportPath: join(root, "report.json") });
  // O it "deve criar usuario" NÃO deve casar com o resultado de "...administrador".
  assert.equal(celula(model, "POST /u", "CAT-01").estado, "declarada");
  assert.equal(model.resumo.aprovadas, 0);
});

test("título dinâmico (${...}) gera alerta de integridade", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, "crud.cy.js", "// @endpoint POST /x @cat CAT-01\nit(`deve rejeitar ${campo}`, () => {});\n");
  write(root, "_support/cobertura.json", JSON.stringify({ recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01"] }] }));

  const model = analisar(root);
  assert.ok(model.integridade.alertas.some((a) => a.codigo === "DINAMICO"));
});

test("aprovação fora do manifesto não infla o resumo; naoAplica testado gera alerta", (context) => {
  const foraRoot = createTemporarySuite();
  const naRoot = createTemporarySuite();
  context.after(() => {
    rmSync(foraRoot, { recursive: true, force: true });
    rmSync(naRoot, { recursive: true, force: true });
  });

  // Manifesto espera CAT-01 (lacuna). Teste real cobre CAT-02 (fora do manifesto) e passa.
  write(foraRoot, "crud.cy.js", `// @endpoint POST /y @cat CAT-02\nit("teste fora do manifesto", () => {});\n`);
  write(foraRoot, "_support/cobertura.json", JSON.stringify({ recurso: "y", endpoints: [{ endpoint: "POST /y", cats: ["CAT-01"] }] }));
  write(foraRoot, "report.json", JSON.stringify({ results: [{ title: "Y", tests: [
    { title: "teste fora do manifesto", fullTitle: "teste fora do manifesto", state: "passed", pass: true },
  ] }] }));

  const fora = analisar(foraRoot, { reportPath: join(foraRoot, "report.json") });
  const linha = fora.linhas.find((l) => l.endpoint === "POST /y");
  assert.equal(linha.resumoLinha.aprovadas, 0, "aprovação fora do manifesto não conta no numerador");
  assert.equal(linha.resumoLinha.esperadas, 1);
  assert.equal(fora.resumo.lacunas, 1, "CAT-01 continua lacuna");
  assert.equal(fora.resumo.tagsForaDoManifesto, 1);

  // Manifesto marca CAT-05 naoAplica, mas existe teste tagueado CAT-05.
  write(naRoot, "crud.cy.js", `// @endpoint POST /z @cat CAT-05\nit("testa algo declarado naoAplica", () => {});\n`);
  write(naRoot, "_support/cobertura.json", JSON.stringify({ recurso: "z", endpoints: [{ endpoint: "POST /z", cats: ["CAT-01"], naoAplica: { "CAT-05": "declarado que nao se aplica aqui" } }] }));

  const naModel = analisar(naRoot);
  assert.equal(naModel.alertas.naoAplicaTestado.length, 1, "testar algo naoAplica precisa alertar");
});

test("naoAplica nao conta como lacuna", (context) => {
  const { root } = fixture(context);

  const model = analisar(root);
  const na = celula(model, "POST /service-requests", "CAT-12");

  assert.equal(na.estado, "na");
  assert.equal(na.na, true);
  assert.match(na.justificativa, /nao recebe arquivo/);

  const catsLacuna = model.linhas.flatMap((linha) =>
    linha.celulas.filter((item) => item.estado === "lacuna").map((item) => item.cat),
  );
  assert.ok(!catsLacuna.includes("CAT-12"), "CAT-12 em naoAplica nao pode ser lacuna");
  assert.equal(model.resumo.lacunas, 2);
});

test("construirMatriz e lerManifesto compoem o universo de endpoints e o esperado", (context) => {
  const { root } = fixture(context);

  const manifesto = lerManifesto(root);
  assert.equal(manifesto.encontrados, 1);
  assert.equal(manifesto.endpoints.size, 2);

  const matriz = construirMatriz({
    its: [],
    manifesto,
    report: null,
  });
  // sem nenhum it, todo esperado vira lacuna e nada fica declarado
  assert.equal(matriz.resumo.endpoints, 2);
  assert.equal(matriz.resumo.esperadas, 5);
  assert.equal(matriz.resumo.declaradas, 0);
  assert.equal(matriz.resumo.lacunas, 5);
});

test("gerarHtml produz relatorio self-contained com avisos honestos", (context) => {
  const { root, reportPath } = fixture(context);

  const semReport = gerarHtml(analisar(root));
  assert.match(semReport, /Execução não fornecida/);
  assert.match(semReport, /<!doctype html>/);

  const comReport = gerarHtml(analisar(root, { reportPath }));
  assert.match(comReport, /<style/);
  assert.match(comReport, /POST \/service-requests/);
  assert.doesNotMatch(comReport, /https?:\/\//, "relatorio deve ser self-contained");
});

test("gerarHtml traz glossario das categorias, chips na matriz e status de falha", (context) => {
  const { root, reportPath } = fixture(context);

  const html = gerarHtml(analisar(root, { reportPath }));

  // Glossario "O que e cada categoria" com nome legivel da CAT.
  assert.match(html, /O que é cada categoria/);
  assert.match(html, /Fluxo principal e resposta/);
  // Matriz de cobertura: célula com teste = "coberta" (chip cob); célula que falhou = chip fa.
  assert.match(html, /class="chip cob"/);
  assert.match(html, /class="chip fa"/);
  // A matriz não usa mais os chips de execução aprovada/declarada.
  assert.doesNotMatch(html, /class="chip ap"/);
  assert.doesNotMatch(html, /class="chip de"/);
  // Um it que falhou no report aparece como "falhou" na lista de testes declarados.
  assert.match(html, /class="st fa">falhou/);
  // Nota de honestidade sempre presente.
  assert.match(html, /mapa de cobertura, não de aprovação/);
});

test("gerarHtml v2: proveniência, justificativas, coluna-resumo e âncoras", (context) => {
  const { root, reportPath } = fixture(context);

  const html = gerarHtml(analisar(root, { reportPath }));

  // Proveniência: de onde vieram os dados.
  assert.match(html, /Gerado por/);
  // Seção de justificativas de naoAplica (fixture exclui CAT-12).
  assert.match(html, /Não se aplica — justificativas/);
  assert.match(html, /nao recebe arquivo/);
  // Coluna-resumo por linha (aprovadas/esperadas).
  assert.match(html, /class="rowsum/);
  // Âncoras ligando célula da matriz ao card do endpoint.
  assert.match(html, /id="ep-/);
  assert.match(html, /href="#ep-/);
});

test("sem manifesto o relatorio ainda sai e avisa no topo", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(
    root,
    "criacao.cy.js",
    `// @endpoint POST /orphans @cat CAT-01
it("deve criar orphan", () => {
  cy.wrap(201).should("equal", 201);
});
`,
  );

  const model = analisar(root);

  assert.equal(model.resumo.temManifesto, false);
  assert.equal(model.resumo.esperadas, 0);
  assert.equal(model.resumo.lacunas, 0);
  assert.equal(model.resumo.declaradas, 1);
  assert.match(gerarHtml(model), /Sem manifesto/);
});

test("CLI --json retorna os contadores corretos, sem e com --report", (context) => {
  const { root, reportPath } = fixture(context);

  const semReport = spawnSync(process.execPath, [script, root, "--json"], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(semReport.status, 0, semReport.stderr);
  assert.deepEqual(JSON.parse(semReport.stdout), {
    endpoints: 2,
    esperadas: 5,
    declaradas: 3,
    aprovadas: 0,
    lacunas: 2,
    falhas: 0,
    semTag: 1,
    tagsForaDoManifesto: 0,
    integridade: 0,
  });

  const outFile = join(root, "cobertura.html");
  const comReport = spawnSync(
    process.execPath,
    [script, root, "--report", reportPath, "--out", outFile, "--json"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(comReport.status, 0, comReport.stderr);
  const resumo = JSON.parse(comReport.stdout);
  assert.equal(resumo.aprovadas, 1);
  assert.equal(resumo.declaradas, 3);
  assert.equal(resumo.lacunas, 2);

  const html = readFileSync(outFile, "utf8");
  assert.match(html, /<!doctype html>/);
  assert.match(html, /POST \/service-requests/);
});
