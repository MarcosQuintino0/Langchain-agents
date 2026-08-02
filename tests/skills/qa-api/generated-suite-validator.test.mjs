import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import {
  parseArguments,
  validateSuite,
} from "../../../skills/qa-api/scripts/validar-suite-gerada.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const validator = join(repoRoot, "skills", "qa-api", "scripts", "validar-suite-gerada.mjs");

function createTemporarySuite() {
  return mkdtempSync(join(tmpdir(), "qa-api-suite-"));
}

function write(root, path, content) {
  const destination = join(root, path);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, content, "utf8");
}

function validSpec(description, body = 'expect(200, "status confirmado").to.equal(200);') {
  return `/** ${description} */
describe("${description}", () => {
  // @endpoint GET /recurso  @cat CAT-01
  it("deve validar o comportamento", () => {
    ${body}
  });
});
`;
}

function createValidSuite(root) {
  write(
    root,
    "crud.cy.js",
    `/** Fluxos CRUD do recurso. */
import { statusConfirmado } from "./_support/asserts.js";
import { preparar } from "./_support/helpers.js";
import { payloadValido } from "./_support/payload.js";

describe("CRUD", () => {
  // @endpoint GET /recurso  @cat CAT-01
  it("deve validar o comportamento", () => {
    const resposta = preparar(() => ({ status: 200, body: payloadValido() }));
    statusConfirmado(resposta);
  });
});\n`,
  );
  write(root, "validacoes.cy.js", validSpec("Validacoes de entrada do recurso."));
  write(root, "seguranca.cy.js", validSpec("Autenticacao e autorizacao do recurso."));
  write(
    root,
    "workflow.cy.js",
    `/** Transicoes de estado do recurso. */
import { respostaEsperada } from "./_support/contrato.js";

context("Workflow", () => {
  // @endpoint POST /recursos/:id/acao  @cat CAT-07
  it("deve observar a transicao", () => {
    expect({ status: 200 }, \`workflow deve retornar \${respostaEsperada.status}\`)
      .to.deep.equal(respostaEsperada);
  });
});
`,
  );
  write(
    root,
    "_support/api.js",
    `import { rota } from "./contrato.js";
export const buscar = (apiRequest) => apiRequest({ method: "GET", path: rota });
`,
  );
  write(
    root,
    "_support/payload.js",
    `export const payloadValido = () => ({ nome: "Recurso" });\n`,
  );
  write(
    root,
    "_support/helpers.js",
    `import { buscar } from "./api.js";
export const preparar = (apiRequest) => buscar(apiRequest);
`,
  );
  write(
    root,
    "_support/asserts.js",
    `export const statusConfirmado = (response) => {
  expect(response.status, "resposta deve retornar o status confirmado").to.equal(200);
};\n`,
  );
  write(
    root,
    "_support/contrato.js",
    `export const rota = "/recursos";
export const respostaEsperada = Object.freeze({ status: 200 });\n`,
  );
}

function createSubdomainSuite(root) {
  // _support unico na raiz do recurso, compartilhado por todos os sub-dominios
  write(
    root,
    "_support/api.js",
    `import { rota } from "./endpoints.js";
export const buscar = (apiRequest) => apiRequest({ method: "GET", path: rota });
`,
  );
  write(root, "_support/factories.js", `export const payloadValido = () => ({ nome: "Recurso" });\n`);
  write(
    root,
    "_support/helpers.js",
    `import { buscar } from "./api.js";
export const preparar = (apiRequest) => buscar(apiRequest);
`,
  );
  write(
    root,
    "_support/asserts.js",
    `export const statusConfirmado = (response) => {
  expect(response.status, "resposta deve retornar o status confirmado").to.equal(200);
};\n`,
  );
  write(
    root,
    "_support/endpoints.js",
    `export const rota = "/recursos";
export const endpoints = Object.freeze([
  Object.freeze({ titulo: "GET /recursos" }),
]);\n`,
  );

  // Sub-dominio "nucleo": specs-base importando o _support um nivel acima
  write(
    root,
    "nucleo/crud.cy.js",
    `/** Fluxos CRUD do nucleo do recurso. */
import { statusConfirmado } from "../_support/asserts.js";
import { preparar } from "../_support/helpers.js";
import { payloadValido } from "../_support/factories.js";

describe("CRUD", () => {
  // @endpoint GET /recurso  @cat CAT-01
  it("deve validar o comportamento", () => {
    const resposta = preparar(() => ({ status: 200, body: payloadValido() }));
    statusConfirmado(resposta);
  });
});\n`,
  );
  write(root, "nucleo/validacoes.cy.js", validSpec("Validacoes de entrada do nucleo."));
  write(root, "nucleo/seguranca.cy.js", validSpec("Autenticacao e autorizacao do nucleo."));

  // Sub-dominio "ciclo-de-vida": outro conjunto de specs-base
  write(root, "ciclo-de-vida/crud.cy.js", validSpec("Fluxo do ciclo de vida do recurso."));
  write(root, "ciclo-de-vida/validacoes.cy.js", validSpec("Validacoes do ciclo de vida."));
  write(root, "ciclo-de-vida/seguranca.cy.js", validSpec("Seguranca do ciclo de vida."));

  // Transversais na raiz, data-driven sobre o catalogo de endpoints
  write(
    root,
    "transversais.cy.js",
    `/** Invariantes identicas a todos os endpoints do recurso. */
import { endpoints } from "./_support/endpoints.js";

describe("Contrato comum", () => {
  endpoints.forEach(({ titulo }) => {
    // @endpoint GET /recurso  @cat CAT-08
    it(\`deve rejeitar \${titulo} sem credencial\`, () => {
      expect(401, "endpoint protegido deve exigir credencial").to.equal(401);
    });
  });
});\n`,
  );
}

test("aceita suite por sub-dominio com _support compartilhado na raiz", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createSubdomainSuite(root);

  const result = validateSuite(root);

  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
  assert.deepEqual(result.errors, []);
});

test("detecta spec-base ausente dentro de um sub-dominio", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createSubdomainSuite(root);
  rmSync(join(root, "nucleo", "seguranca.cy.js"));

  const result = validateSuite(root);

  assert.equal(result.valid, false);
  const ausente = result.errors.find((error) => error.code === "QAAPI-002");
  assert.ok(ausente, "esperava QAAPI-002 para spec-base ausente no sub-dominio");
  assert.match(ausente.message, /sub-dominio nucleo/);
});

test("rejeita spec por operacao mesmo dentro de um sub-dominio", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createSubdomainSuite(root);
  write(root, "nucleo/criacao.cy.js", validSpec("Criacao isolada por operacao."));

  const result = validateSuite(root);

  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((error) => error.code === "QAAPI-007"),
    "esperava QAAPI-007 barrando spec por operacao dentro do sub-dominio",
  );
});

test("parseArguments reconhece a flag --sub-dominios", () => {
  const options = parseArguments(["cypress/e2e/apis/pedidos", "--sub-dominios"]);
  assert.equal(options.subdomains, true);
  assert.equal(options.directory, "cypress/e2e/apis/pedidos");
});

test("rejeita parametro de callback de uma letra em .then (QAAPI-019)", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `/** Fluxo com parametro opaco. */
describe("CRUD", () => {
  it("deve nomear a resposta", () => {
    cy.wrap({ status: 200 }).then((r) => {
      expect(r.status, "status confirmado").to.equal(200);
    });
  });
});\n`,
  );

  const result = validateSuite(root);

  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((error) => error.code === "QAAPI-019"),
    "esperava QAAPI-019 para parametro .then de uma letra",
  );
});

test("aceita nome de dominio no callback de .then", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `/** Fluxo com nome de dominio. */
describe("CRUD", () => {
  it("deve nomear a resposta", () => {
    cy.wrap({ status: 200 }).then((resposta) => {
      expect(resposta.status, "status confirmado").to.equal(200);
    });
  });
});\n`,
  );

  const result = validateSuite(root);

  assert.ok(
    !result.errors.some((error) => error.code === "QAAPI-019"),
    "nome de dominio nao deve disparar QAAPI-019",
  );
});

test("rejeita it sem tag @endpoint/@cat (QAAPI-020)", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `/** Fluxo sem tag. */
describe("CRUD", () => {
  it("deve validar o comportamento", () => {
    expect(200, "status confirmado").to.equal(200);
  });
});\n`,
  );

  const result = validateSuite(root);

  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((error) => error.code === "QAAPI-020"),
    "esperava QAAPI-020 para it sem tag",
  );
});

test("rejeita @cat invalido na tag (QAAPI-020)", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `/** Fluxo com cat invalido. */
describe("CRUD", () => {
  // @endpoint GET /recurso  @cat CAT-99
  it("deve validar o comportamento", () => {
    expect(200, "status confirmado").to.equal(200);
  });
});\n`,
  );

  const result = validateSuite(root);

  assert.equal(result.valid, false);
  assert.ok(
    result.errors.some((error) => error.code === "QAAPI-020" && /CAT-99/.test(error.message)),
    "esperava QAAPI-020 para @cat invalido",
  );
});

test("aceita suite modular valida e imports relativos resolvidos", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);

  const result = validateSuite(root);

  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
  assert.equal(result.specs, 4);
  assert.deepEqual(result.errors, []);
});

test("CLI retorna zero para suite valida e oferece saida JSON", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);

  const execution = spawnSync(process.execPath, [validator, root, "--json"], {
    encoding: "utf8",
    windowsHide: true,
  });

  assert.equal(execution.status, 0, execution.stderr);
  const result = JSON.parse(execution.stdout);
  assert.equal(result.valid, true);
  assert.equal(result.errors.length, 0);
});

test("rejeita estrutura incompleta, spec por operacao e artefatos falsos", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, "_support/api.js", "export const api = {};\n");
  write(root, "criacao.cy.js", validSpec("Criacao isolada."));
  write(root, "doubles/service-requests.fake.js", "export const fake = {};\n");
  write(root, "_support/router-harness.js", "export const harness = {};\n");
  write(root, "_support/services.js", "export const services = {};\n");

  const result = validateSuite(root);
  const codes = new Set(result.errors.map(({ code }) => code));

  assert.equal(result.valid, false);
  assert.ok(codes.has("QAAPI-002"), "deve exigir specs-base");
  assert.ok(codes.has("QAAPI-007"), "deve rejeitar spec por operacao");
  assert.ok(codes.has("QAAPI-011"), "deve rejeitar doubles, harness e services");
});

test("rejeita imports quebrados, request local, cabecalho ausente e atalhos de teste", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `import { ausente } from "./_support/ausente.js";
describe.only("CRUD", () => {
  it.skip("deve criar", () => {
    cy.wait(1000);
    cy.request("/recursos");
    expect(ausente).to.equal(true);
  });
});\n`,
  );

  const result = validateSuite(root);
  const errorsByCode = new Map(result.errors.map((error) => [error.code, error]));

  for (const code of ["QAAPI-004", "QAAPI-005", "QAAPI-006", "QAAPI-008", "QAAPI-009", "QAAPI-010"]) {
    assert.ok(errorsByCode.has(code), `erro esperado ausente: ${code}`);
  }
  assert.match(errorsByCode.get("QAAPI-004").message, /import relativo nao resolvido/);
  assert.equal(errorsByCode.get("QAAPI-008").line, 6);
});

test("rejeita expect fora de asserts/spec e requests dentro de asserts", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  for (const file of ["api.js", "factories.js", "payload.js", "helpers.js", "contrato.js"]) {
    write(
      root,
      `_support/${file}`,
      `export const invalido = (valor) =>
  expect(valor, "${file} nao deveria conter assertion").to.equal(true);\n`,
    );
  }
  write(
    root,
    "_support/asserts.js",
    `import { buscar } from "./api.js";
export const invalido = () => buscar();\n`,
  );

  const result = validateSuite(root);
  const responsibilityErrors = result.errors.filter(({ code }) => code === "QAAPI-012");

  assert.equal(responsibilityErrors.length, 5);
  assert.ok(
    result.errors.some(({ code }) => code === "QAAPI-013"),
    "asserts.js deve rejeitar import de api.js",
  );
});

test("rejeita exports e aliases sem consumidor sem penalizar imports ou reexports", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "_support/export-direto.js",
    `export const usadoDiretamente = 1;
export const abandonado = 2;\n`,
  );
  write(
    root,
    "_support/export-reexportado.js",
    `export const reexportado = 3;\n`,
  );
  write(
    root,
    "_support/export-wildcard.js",
    `export const viaWildcard = 4;\n`,
  );
  write(
    root,
    "_support/barrel.js",
    `export { reexportado } from "./export-reexportado.js";
export * from "./export-wildcard.js";\n`,
  );
  write(
    root,
    "workflow.cy.js",
    `/** Consumo de exports e aliases da suite. */
import { usadoDiretamente } from "./_support/export-direto.js";
import { reexportado, viaWildcard } from "./_support/barrel.js";
import { respostaEsperada } from "./_support/contrato.js";

describe("Consumo explicito", () => {
  it("deve consumir os simbolos e um alias", () => {
    cy.wrap(usadoDiretamente + reexportado + viaWildcard + respostaEsperada.status).as("soma");
    cy.wrap(true).as("aliasAbandonado");
    cy.get("@soma").should("equal", 208);
  });
});\n`,
  );

  const result = validateSuite(root);
  const unusedExports = result.errors.filter(({ code }) => code === "QAAPI-014");
  const unusedAliases = result.errors.filter(({ code }) => code === "QAAPI-015");

  assert.deepEqual(
    unusedExports.map(({ message }) => message),
    ["export sem consumidor no recurso: abandonado"],
  );
  assert.deepEqual(
    unusedAliases.map(({ message }) => message),
    ["alias Cypress sem consumidor: @aliasAbandonado"],
  );
  assert.equal(
    result.errors.some(({ message }) => /reexportado|viaWildcard|usadoDiretamente/.test(message)),
    false,
    "exports importados ou reexportados devem contar como consumidos",
  );
});

test("opcoes permitem excecao explicita ao padrao-base sem enfraquecer outras regras", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  write(root, "_support/api.js", "export const api = {};\n");
  write(
    root,
    "criacao.cy.js",
    `/** Padrao preexistente do consumidor. */
import { api } from "./_support/api.js";
// @endpoint GET /recurso  @cat CAT-01
it("deve usar o client", () => {
  expect(api, "client do recurso deve estar disponivel").to.deep.equal({});
});\n`,
  );

  const options = parseArguments([
    root,
    "--sem-specs-base",
    "--permitir-specs-por-operacao",
  ]);
  const result = validateSuite(root, options);

  assert.equal(result.valid, true, JSON.stringify(result.errors, null, 2));
  assert.deepEqual(
    parseArguments([root, "--specs-base=fluxos,seguranca"]).baseSpecs,
    ["fluxos.cy.js", "seguranca.cy.js"],
  );
  assert.throws(
    () => parseArguments([root, "--permitir-specs-por-operacao"]),
    /exige --sem-specs-base/,
  );
});

test("rejeita nomes adicionais de specs por operacao e permite capacidades", (context) => {
  const operationNames = [
    "registro.cy.js",
    "leitura.cy.js",
    "edicao.cy.js",
    "remocao.cy.js",
  ];

  for (const operationName of operationNames) {
    const root = createTemporarySuite();
    context.after(() => rmSync(root, { recursive: true, force: true }));
    createValidSuite(root);
    write(root, operationName, validSpec(`Operacao isolada ${operationName}.`));

    const result = validateSuite(root);
    assert.ok(
      result.errors.some(
        ({ code, file }) => code === "QAAPI-007" && file === operationName,
      ),
      `${operationName} deveria ser rejeitado`,
    );
    assert.equal(
      result.errors.some(
        ({ code, file }) =>
          code === "QAAPI-007" && ["workflow.cy.js", "anexos.cy.js"].includes(file),
      ),
      false,
      "specs de capacidade devem permanecer permitidos",
    );
  }
});

test("rejeita caixa nao canonica e suites sem nenhum spec", (context) => {
  const uppercaseRoot = createTemporarySuite();
  const emptyRoot = createTemporarySuite();
  context.after(() => rmSync(uppercaseRoot, { recursive: true, force: true }));
  context.after(() => rmSync(emptyRoot, { recursive: true, force: true }));

  for (const file of ["CRUD.CY.JS", "VALIDACOES.CY.JS", "SEGURANCA.CY.JS"]) {
    write(uppercaseRoot, file, "conteudo invalido\n");
  }
  write(uppercaseRoot, "_support/API.JS", "conteudo invalido\n");
  write(emptyRoot, "_support/api.js", "");

  const uppercase = validateSuite(uppercaseRoot);
  const empty = validateSuite(emptyRoot, { baseSpecs: [] });
  const uppercaseCodes = new Set(uppercase.errors.map(({ code }) => code));

  for (const code of ["QAAPI-002", "QAAPI-003", "QAAPI-016", "QAAPI-017"]) {
    assert.ok(uppercaseCodes.has(code), `erro esperado ausente: ${code}`);
  }
  assert.ok(empty.errors.some(({ code }) => code === "QAAPI-016"));
  assert.equal(uppercase.specs, 0);
});

test("valida bindings ESM e usa o grafo real para exports sem consumidor", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "_support/modulo.js",
    `export const presente = 1;
export const abandonado = 2;
export default 3;\n`,
  );
  write(
    root,
    "workflow.cy.js",
    `/** Imports e exports do recurso. */
import padrao, { presente, ausente } from "./_support/modulo.js";
import { respostaEsperada } from "./_support/contrato.js";
it("deve usar os bindings existentes", () => {
  const abandonado = respostaEsperada.status;
  expect(padrao + presente + abandonado, "bindings existentes devem ser consumidos").to.equal(204);
  void ausente;
});\n`,
  );

  const result = validateSuite(root);

  assert.ok(
    result.errors.some(
      ({ code, message }) => code === "QAAPI-004" && /ausente/.test(message),
    ),
  );
  assert.ok(
    result.errors.some(
      ({ code, message }) => code === "QAAPI-014" && /abandonado/.test(message),
    ),
    "homonimo local nao deve consumir export",
  );
  assert.equal(
    result.errors.some(
      ({ code, message }) =>
        code === "QAAPI-014" && /presente|default/.test(message),
    ),
    false,
  );
});

test("ignora comentarios e regex, mas rejeita assertions ocultas e alias sem consumidor", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "_support/helpers.js",
    `import { buscar } from "./api.js";
export const preparar = (apiRequest) =>
  cy.wrap(buscar(apiRequest)).should("exist");\n`,
  );
  write(
    root,
    "_support/asserts.js",
    `// Este modulo nao chama apiRequest( nem usa fake server.
export const statusConfirmado = (response) => {
  expect(response.status, "resposta deve retornar o status confirmado").to.equal(200);
};\n`,
  );
  write(
    root,
    "workflow.cy.js",
    `/** Parser estrutural do recurso. */
import { respostaEsperada } from "./_support/contrato.js";
it("deve distinguir regex e comentarios de codigo", () => {
  const pattern = /expect(valor)/;
  cy.wrap(respostaEsperada.status).as("abandonado", { type: "static" });
  // TODO: consumir @abandonado
  expect(pattern.test("valor"), "regex deve continuar sendo codigo valido").to.equal(false);
});\n`,
  );

  const result = validateSuite(root);

  assert.ok(result.errors.some(({ code }) => code === "QAAPI-012"));
  assert.ok(result.errors.some(({ code }) => code === "QAAPI-015"));
  assert.equal(
    result.errors.some(({ code }) => ["QAAPI-011", "QAAPI-013"].includes(code)),
    false,
  );
  assert.equal(
    result.errors.some(
      ({ code, file }) => code === "QAAPI-008" && file === "workflow.cy.js",
    ),
    false,
  );
});

test("rejeita request por colchetes, mensagem vazia, teste vazio e operacao em ingles", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));
  createValidSuite(root);
  write(
    root,
    "crud.cy.js",
    `/** Antipadroes do recurso. */
it("deve rejeitar atalhos", () => {
  cy["request"]("/recursos");
  expect(true, "   ").to.equal(true);
});\n`,
  );
  write(
    root,
    "validacoes.cy.js",
    `/** Validacoes do recurso. */
it("deve validar", () => {
  // teste ainda nao implementado
});\n`,
  );
  write(root, "create.cy.js", validSpec("Criacao em ingles."));

  const result = validateSuite(root);
  const codes = new Set(result.errors.map(({ code }) => code));

  for (const code of ["QAAPI-005", "QAAPI-007", "QAAPI-008", "QAAPI-018"]) {
    assert.ok(codes.has(code), `erro esperado ausente: ${code}`);
  }
});

test("CLI usa codigos de saida distintos para suite invalida e erro de uso", (context) => {
  const root = createTemporarySuite();
  context.after(() => rmSync(root, { recursive: true, force: true }));

  const invalid = spawnSync(process.execPath, [validator, root], {
    encoding: "utf8",
    windowsHide: true,
  });
  const usage = spawnSync(process.execPath, [validator, "--opcao-inexistente"], {
    encoding: "utf8",
    windowsHide: true,
  });

  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /SUITE INVALIDA/);
  assert.match(invalid.stderr, /\[QAAPI-002\]/);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /ERRO DE USO/);
});
