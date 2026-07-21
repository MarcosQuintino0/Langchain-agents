import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { analyzeSuite } from "../../../skills/qa-api/scripts/qa-core.mjs";
import { run as runCheck } from "../../../skills/qa-api/scripts/qa-check.mjs";
import {
  renameWithRetry,
  run as runReport,
  writeReportAtomically,
} from "../../../skills/qa-api/scripts/qa-report.mjs";
import {
  extractVersion,
  parseArgs as parseReindexArgs,
  run as runReindex,
} from "../../../skills/qa-api/scripts/qa-reindex.mjs";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const CHECK_CLI = path.resolve(TEST_DIR, "..", "..", "..", "skills", "qa-api", "scripts", "qa-check.mjs");

async function writeFile(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, "utf8");
}

async function createProject({ invalid = false } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-api-scripts-"));
  const catalogPath = path.join(root, "catalogo-testes.json");
  await fs.writeFile(
    catalogPath,
    `${JSON.stringify(
      {
        version: 1,
        items: [
          { label: "Fluxo principal", tag: "@fluxo-principal", constant: "FLUXO_PRINCIPAL" },
          { label: "Obrigatoriedade", tag: "@obrigatoriedade", constant: "OBRIGATORIEDADE" },
        ],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  const suiteDir = path.join(root, "cypress", "e2e", "apis", "users");
  if (!invalid) {
    await writeFile(
      root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
import { criar } from "./_support/api.js";
import { validarBase } from "./_support/asserts.base";

/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  it(
    "cria um usuário válido",
    { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:nome-obrigatorio"] },
    () => { criar(); validarBase(); },
  );
  it(
    "valida obrigatoriedade do nome",
    {
      note: CatalogoTags.DESCONHECIDA,
      ruleNote: "@regra:fantasma",
      bugNote: "@bug",
      tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"],
    },
    () => criar(),
  );
});
`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/catalogo.js",
      `export const CatalogoTags = {
  FLUXO_PRINCIPAL: "@fluxo-principal",
  OBRIGATORIEDADE: "@obrigatoriedade",
};\n`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/rotas.js",
      `export const ROTAS = { users: (baseUrl) => new URL("users", baseUrl).toString() };\n`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/asserts.base.js",
      `export function validarBase() {}\n`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/api.js",
      `import { ROTAS } from "./rotas.js";
import { cliente } from "./cliente.js";
export function criar() { return cliente.post(ROTAS.users(Cypress.config("baseUrl"))); }
`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/cliente.js",
      `export const cliente = { post: (url) => ({ url }) };\n`,
    );
  } else {
    await writeFile(
      root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { cliente } from "./nao-existe.js";
import { listar } from "./_support/api.js";

const rotaPendente = "__CONFIRMAR_ROTA__";
const rotaRepetida = "__CONFIRMAR_ROTA__";
const campoPendente = "__CONFIRMAR_CAMPO__";

describe.only("Users", () => {
  it.only(
    "usa tags e regra inválidas",
    { tags: [CatalogoTags.DESCONHECIDA, CatalogoTags.OBRIGATORIEDADE, "@regra:REGRA_invalida"] },
    () => cy.request("/users"),
  );
  it("não possui tag primária", () => cliente());
  const casosExternos = carregarCasosExternos();
  casosExternos.forEach((caso) => {
    it("usa metadados dinâmicos", { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => listar());
  });
});
`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/_support/api.js",
      `import { ROTAS } from "../../../../support/api/rotas";
const PATH = "/users";
export const listar = () => cliente.get("/users");
`,
    );
    await writeFile(
      root,
      "cypress/support/api/rotas.js",
      `export const ROTAS = { users: "/__CONFIRMAR_ROTA_GLOBAL__" };\n`,
    );
    await writeFile(
      root,
      "cypress/e2e/apis/users/schemas/users.schema.json",
      `${JSON.stringify({ type: "object", title: "__CONFIRMAR_SCHEMA__", description: "__CONFIRMAR_SCHEMA__" }, null, 2)}\n`,
    );
  }
  return { root, suiteDir, catalogPath };
}

test("qa-core aceita uma suíte consistente e usa o catálogo canônico", async () => {
  const fixture = await createProject();
  try {
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, true);
    assert.equal(result.summary.tests, 2);
    assert.equal(result.summary.contracts, 1);
    assert.equal(result.catalog.version, 1);
    assert.equal(result.catalog.counts.FLUXO_PRINCIPAL, 1);
    assert.deepEqual(result.violations, []);
    assert.deepEqual(result.warnings, []);
    const stdout = [];
    assert.equal(
      await runCheck(
        ["--dir", path.relative(fixture.root, fixture.suiteDir), "--catalog", fixture.catalogPath, "--json"],
        { cwd: fixture.root, stdout: (value) => stdout.push(value) },
      ),
      0,
    );
    assert.equal(JSON.parse(stdout.join("\n")).valid, true);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core expande arrays literais data-driven e preserva a rastreabilidade de cada caso", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";

/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 * @regra email-obrigatorio operation=POST field=email condition=missing status=400
 * @regra telefone-obrigatorio operation=POST field=telefone condition=missing status=400
 * @regra documento-obrigatorio operation=POST field=documento condition=missing status=400
 */
describe("Users", () => {
  it("cria um usuário válido", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  [
    { /* caso conhecido */ titulo: "nome estiver ausente", campo: "nome", regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE, bug: true, padrao: /[/*]/ },
    { titulo: "email estiver ausente", campo: "email", regra: "email-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE, bug: false },
  ].forEach(({ titulo: nome, regra, tag, /* auxiliar opcional */ bug = false }) => {
    it(\`rejeita quando \${nome}\`, { tags: [tag, /* vínculo canônico */ \`@regra:\${regra}\`, ...(bug ? ["@bug"] : [])] }, () => {});
  });
  [
    { titulo: "telefone estiver ausente", regra: "telefone-obrigatorio", bug: true },
    { titulo: "documento estiver ausente", regra: "documento-obrigatorio" },
  ].forEach(({ titulo, regra, opcoes = {}, bug = false }) => {
    it(\`rejeita quando \${titulo}\${bug ? " com bug" : ""}\`, { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${regra}\`, ...(bug ? ["@bug"] : [])] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, true);
    assert.equal(result.summary.tests, 3);
    assert.equal(result.summary.testDeclarations, 3);
    assert.equal(result.summary.runtimeTests, 5);
    assert.equal(result.coverage.totals.logicalCases, 4);
    assert.equal(result.coverage.totals.runtimeTests, 5);
    assert.deepEqual(
      result.tests.flatMap((item) => item.logicalCases.map((logicalCase) => logicalCase.title)),
      [
        "rejeita quando nome estiver ausente",
        "rejeita quando email estiver ausente",
        "rejeita quando telefone estiver ausente com bug",
        "rejeita quando documento estiver ausente",
      ],
    );
    const source = await fs.readFile(path.join(fixture.root, "cypress/e2e/apis/users/crud.cy.js"), "utf8");
    const expectedCaseLines = [
      'titulo: "nome estiver ausente"',
      'titulo: "email estiver ausente"',
      'titulo: "telefone estiver ausente"',
      'titulo: "documento estiver ausente"',
    ].map((marker) => source.slice(0, source.indexOf(marker)).split(/\r?\n/).length);
    assert.deepEqual(
      result.tests.flatMap((item) => item.logicalCases.map((logicalCase) => logicalCase.line)),
      expectedCaseLines,
    );
    assert.equal(result.coverage.byTag["@fluxo-principal"], 1);
    assert.equal(result.coverage.byTag["@obrigatoriedade"], 2);
    assert.equal(result.coverage.byDirectTestTag["@fluxo-principal"], 1);
    assert.equal(result.coverage.byDirectTestTag["@obrigatoriedade"] ?? 0, 0);
    assert.equal(result.coverage.byLogicalCaseTag["@obrigatoriedade"], 4);
    assert.deepEqual(
      result.coverage.rulesCovered.map((item) => item.id),
      ["nome-obrigatorio", "email-obrigatorio", "telefone-obrigatorio", "documento-obrigatorio"],
    );
    const declarationsById = new Map(result.tests.map((item) => [item.id, item]));
    const endpointRefs = result.coverage.coverageByEndpoint.flatMap((item) => item.testRefs);
    assert.ok(endpointRefs.length >= 5);
    for (const reference of endpointRefs) {
      const declaration = declarationsById.get(reference.id);
      assert.ok(declaration, `referência aponta para declaração inexistente: ${reference.id}`);
      if (reference.logicalCaseId) {
        const logicalCase = declaration.logicalCases.find((item) => item.id === reference.logicalCaseId);
        assert.ok(logicalCase, `caso lógico inexistente: ${reference.id}/${reference.logicalCaseId}`);
        assert.equal(reference.line, logicalCase.line);
      }
    }
    assert.equal(endpointRefs.filter((reference) => reference.logicalCaseId).length, 4);
    assert.equal(
      new Set(endpointRefs.map((reference) => `${reference.id}/${reference.logicalCaseId ?? "direct"}`)).size,
      endpointRefs.length,
    );
    assert.equal(result.catalog.counts.OBRIGATORIEDADE, 4);
    assert.equal(result.violations.some((item) => item.code.endsWith("_DYNAMIC")), false);
    assert.equal(
      result.tests.flatMap((item) => item.logicalCases).filter((item) => item.tags.includes("@bug")).length,
      2,
    );
    assert.equal(result.warnings.filter((item) => item.code === "BUG_TAG_PRESENT").length, 2);
    assert.deepEqual(
      result.coverage.aiNextActions
        .filter((item) => item.type === "bug-follow-up")
        .map((item) => Number(item.evidence.split(":").at(-1))),
      [expectedCaseLines[0], expectedCaseLines[2]],
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core expande const local literal quando ela só é declarada e iterada", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra origem-aceita operation=POST field=origem condition=allowed status=201
 */
describe("Users", () => {
  it("cria com origem padrão", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  const origensAceitas = [
    { titulo: "portal" },
    { titulo: "aplicativo" },
  ];
  origensAceitas.forEach((caso) => {
    it(\`aceita \${caso.titulo}\`, { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:origem-aceita"] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, true);
    assert.equal(result.summary.tests, 2);
    assert.equal(result.summary.runtimeTests, 3);
    assert.equal(result.coverage.totals.logicalCases, 2);
    assert.equal(result.tests[1].source, "data-driven-local-const-array");
    assert.deepEqual(result.tests[1].logicalCases.map((item) => item.title), ["aceita portal", "aceita aplicativo"]);
    assert.deepEqual(result.coverage.rulesCovered.map((item) => item.id), ["origem-aceita"]);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core mantém metadados dinâmicos quando a prova literal não é segura", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  const casosConst = [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }];
  casosConst.push({ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE });
  casosConst.forEach(({ regra, tag }) => {
    it("const mutável", { tags: [tag, \`@regra:\${regra}\`] }, () => {});
  });
  [
    { regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE, ...sobrescritas },
  ].forEach(({ regra, tag }) => {
    it("spread pode sobrescrever metadados", { tags: [tag, \`@regra:\${regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach((caso) => {
    it("binding diferente", { tags: [outro.tag, \`@regra:\${outro.regra}\`] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    const dynamicCodes = result.violations
      .filter((item) => item.code.endsWith("_DYNAMIC"))
      .map((item) => item.code);
    assert.equal(dynamicCodes.filter((code) => code === "CATALOG_TAG_DYNAMIC").length, 3);
    assert.equal(dynamicCodes.filter((code) => code === "RULE_TAG_DYNAMIC").length, 3);
    assert.equal(result.summary.tests, 3);
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.coverage.totals.logicalCases, 0);
    assert.equal(result.violations.filter((item) => item.code === "DATA_DRIVEN_UNRESOLVED").length, 3);
    assert.deepEqual(result.coverage.rulesCovered, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core não atribui cobertura a um gerador data-driven vazio", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  [].forEach(() => {
    it("nunca é registrado pelo Cypress", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.tests, 1);
    assert.equal(result.summary.testDeclarations, 1);
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.coverage.totals.runtimeTests, 0);
    assert.equal(result.catalog.counts.OBRIGATORIEDADE, 0);
    assert.deepEqual(result.coverage.rulesCovered, []);
    assert.deepEqual(result.coverage.rulesMissing.map((item) => item.id), ["nome-obrigatorio"]);
    assert.equal(result.violations.some((item) => item.code === "NO_ACTIVE_TESTS"), true);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core bloqueia geradores cuja cardinalidade não pode ser provada", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  const casos = [];
  preparar(casos);
  casos.forEach(() => {
    it("array externo potencialmente vazio", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  [/* sem objetos comprováveis */].forEach(() => {
    it("array inline sem caso comprovável", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  [].map(() => {
    it("map vazio não registra caso", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  [].forEach?.(() => {
    it("forEach opcional vazio não registra caso", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  [].forEach.call([], () => {
    it("forEach.call vazio não registra caso", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  []["forEach"](() => {
    it("forEach por colchetes vazio não registra caso", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  });
  for (const caso of []) {
    it(\`for-of vazio não registra \${caso}\`, { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  }
  for (const semBloco of [])
    it(\`for-of sem bloco não registra \${semBloco}\`, { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  while (false)
    it("while sem bloco não registra caso", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
  const casosFiltrados = [
    { enabled: true, regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE },
    { enabled: false, regra: "regra-inexistente", tag: CatalogoTags.FLUXO_PRINCIPAL },
  ].filter((caso) => caso.enabled);
  casosFiltrados.forEach((caso) => {
    it("inicializador transformado", { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.tests, 10);
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.violations.filter((item) => item.code === "DATA_DRIVEN_UNRESOLVED").length, 10);
    assert.deepEqual(
      result.tests.slice(2).map((item) => item.source),
      [
        "data-driven-unsupported-iterator",
        "data-driven-unsupported-iterator",
        "data-driven-unsupported-iterator",
        "data-driven-unsupported-iterator",
        "data-driven-unsupported-loop",
        "data-driven-unsupported-loop",
        "data-driven-unsupported-loop",
        "data-driven-nonliteral-unresolved",
      ],
    );
    assert.equal(result.violations.some((item) => item.code === "NO_ACTIVE_TESTS"), true);
    assert.equal(result.catalog.counts.OBRIGATORIEDADE, 0);
    assert.deepEqual(result.coverage.rulesCovered, []);
    assert.deepEqual(result.coverage.coverageByEndpoint[0].testRefs, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core bloqueia callbacks com preâmbulo e invocações condicionais", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  function registrarSuitePorFactory() {
    describe("Suite não chamada", () => {
      [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach((caso) => {
        it("suite dentro de factory", { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => {});
      });
    });
  }
  function registrarPorFactory() {
    [
      { regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE },
      { regra: "regra-inexistente", tag: CatalogoTags.FLUXO_PRINCIPAL },
    ].forEach((caso) => {
      it("factory não comprovada", { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => {});
    });
  }
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach(({ regra, tag }) => {
    tag = CatalogoTags.FLUXO_PRINCIPAL;
    regra = "regra-inexistente";
    it("bindings reatribuídos", { tags: [tag, \`@regra:\${regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach((caso) => {
    const alias = caso;
    alias.tag = CatalogoTags.FLUXO_PRINCIPAL;
    it("binding escapa por alias", { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach(({ regra, tag }) => {
    {
      const tag = CatalogoTags.FLUXO_PRINCIPAL;
      const regra = "regra-inexistente";
      it("bindings sombreados", { tags: [tag, \`@regra:\${regra}\`] }, () => {});
    }
  });
  if (false) {
    [{ regra: "nome-obrigatorio" }].forEach(({ regra }) => {
      it("gerador dentro de if", { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${regra}\`] }, () => {});
    });
  }
  false && [{ regra: "nome-obrigatorio" }].forEach(({ regra }) => {
    it("gerador em expressão condicional", { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", ativo: false }].forEach(({ regra, ativo }) => {
    if (ativo) it("registro condicional", { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach((caso) => {
    it((caso.tag = CatalogoTags.FLUXO_PRINCIPAL, caso.regra = "regra-inexistente", "título com efeito"),
      { tags: [caso.tag, \`@regra:\${caso.regra}\`] }, () => {});
  });
  [{ regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE }].forEach((caso) => {
    it("config com efeito", {
      before: (caso.tag = CatalogoTags.FLUXO_PRINCIPAL, caso.regra = "regra-inexistente", true),
      tags: [caso.tag, \`@regra:\${caso.regra}\`],
    }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.tests, 10);
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.coverage.totals.logicalCases, 0);
    assert.equal(result.violations.filter((item) => item.code === "DATA_DRIVEN_UNRESOLVED").length, 10);
    assert.deepEqual(result.coverage.rulesCovered, []);
    assert.equal(result.catalog.counts.OBRIGATORIEDADE, 0);
    assert.equal(result.violations.some((item) => item.code === "NO_ACTIVE_TESTS"), true);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core aceita somente o template dinâmico @regra exato", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  [{ regra: "nome-obrigatorio" }].forEach(({ regra }) => {
    it("interpolação dentro de string comum", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:\${regra}"] }, () => {});
    it("template com sufixo", { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${regra}-extra\`] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.runtimeTests, 1);
    assert.equal(result.violations.some((item) => item.code === "RULE_TAG_INVALID"), true);
    assert.equal(result.violations.some((item) => item.code === "RULE_TAG_DYNAMIC"), true);
    assert.deepEqual(result.coverage.rulesCovered, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core não ignora expressão de tag auxiliar não comprovada", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 */
describe("Users", () => {
  it("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  it("usa auxiliar condicional", { tags: [CatalogoTags.OBRIGATORIEDADE, falha ? "@bug" : "@seguranca"] }, () => {});
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.violations.some((item) => item.code === "AUXILIARY_TAG_DYNAMIC"), true);
    assert.equal(result.tests[1].hasBug, false);
    assert.equal(result.tests[1].hasSecurity, false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core não resolve parcialmente múltiplas regras dinâmicas", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 * @regra email-obrigatorio operation=POST field=email condition=missing status=400
 */
describe("Users", () => {
  [{ primeira: "nome-obrigatorio", segunda: "email-obrigatorio" }].forEach(({ primeira, segunda }) => {
    it("duas regras", { tags: [CatalogoTags.OBRIGATORIEDADE, \`@regra:\${primeira}\`, \`@regra:\${segunda}\`] }, () => {});
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.coverage.totals.logicalCases, 0);
    assert.equal(result.violations.some((item) => item.code === "RULE_TAG_DYNAMIC"), true);
    assert.equal(result.violations.some((item) => item.code === "RULE_TAG_MULTIPLE"), true);
    assert.deepEqual(result.coverage.rulesCovered, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core não transforma loops data-driven aninhados em uma contagem parcial", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  [{ grupo: "a" }, { grupo: "b" }].forEach(({ grupo }) => {
    [{ caso: 1 }, { caso: 2 }].forEach(({ caso }) => {
      it(\`combinação \${grupo}-\${caso}\`, { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
    });
  });
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.tests, 1);
    assert.equal(result.summary.runtimeTests, 0);
    assert.equal(result.coverage.totals.logicalCases, 0);
    assert.equal(result.catalog.counts.OBRIGATORIEDADE, 0);
    assert.equal(result.violations.some((item) => item.code === "DATA_DRIVEN_UNRESOLVED"), true);
    assert.equal(result.violations.some((item) => item.code === "NO_ACTIVE_TESTS"), true);
    assert.deepEqual(result.coverage.rulesCovered, []);
    assert.deepEqual(result.coverage.coverageByEndpoint[0].testRefs, []);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core mantém IDs distintos para declarações na mesma linha", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api POST /users
 * @regra nome-obrigatorio operation=POST field=nome condition=missing status=400
 */
describe("Users", () => {
  it("primeiro", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:nome-obrigatorio"] }, () => {}); it("segundo", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:nome-obrigatorio"] }, () => {});
});
`,
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.summary.tests, 2);
    assert.equal(result.summary.testDeclarations, 2);
    assert.equal(new Set(result.tests.map((item) => item.declarationId)).size, 2);
    assert.deepEqual(result.tests.map((item) => item.id), ["T001", "T002"]);
    assert.deepEqual(result.coverage.coverageByEndpoint[0].testRefs.map((item) => item.id), ["T001", "T002"]);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-check detecta violações estruturais, focos, requests, rotas e imports", async () => {
  const fixture = await createProject({ invalid: true });
  try {
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    const codes = new Set(result.violations.map((item) => item.code));
    for (const expected of [
      "CONTRACT_JSDOC_MISSING",
      "FOCUSED_TEST",
      "DIRECT_CY_REQUEST",
      "CATALOG_IMPORT_MISSING",
      "IMPORT_TARGET_MISSING",
      "CATALOG_TAG_MISSING",
      "CATALOG_TAG_MULTIPLE",
      "CATALOG_TAG_UNKNOWN",
      "RULE_TAG_INVALID",
      "API_LOCAL_PATH",
      "API_LITERAL_ROUTE",
      "UNRESOLVED_TEMPLATE_PLACEHOLDER",
      "CATALOG_TAG_DYNAMIC",
      "RULE_TAG_DYNAMIC",
      "CATALOG_CATEGORY_NOT_EVALUATED",
    ]) {
      assert.equal(codes.has(expected), true, `esperava ${expected}`);
    }
    const placeholders = result.violations.filter((item) => item.code === "UNRESOLVED_TEMPLATE_PLACEHOLDER");
    assert.equal(placeholders.length, 3);
    assert.deepEqual(
      placeholders.find((item) => item.file.endsWith("crud.cy.js")).placeholders,
      ["__CONFIRMAR_CAMPO__", "__CONFIRMAR_ROTA__"],
    );
    assert.deepEqual(
      placeholders.find((item) => item.file.endsWith("users.schema.json")).placeholders,
      ["__CONFIRMAR_SCHEMA__"],
    );
    assert.deepEqual(
      placeholders.find((item) => item.file.endsWith("cypress/support/api/rotas.js")).placeholders,
      ["__CONFIRMAR_ROTA_GLOBAL__"],
    );
    assert.equal(
      await runCheck(
        ["--dir", path.relative(fixture.root, fixture.suiteDir), "--catalog", fixture.catalogPath],
        { cwd: fixture.root },
      ),
      1,
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-check --json é parseável, não interativo e retorna código 1", async () => {
  const fixture = await createProject({ invalid: true });
  try {
    const result = spawnSync(
      process.execPath,
      [CHECK_CLI, "--dir", path.relative(fixture.root, fixture.suiteDir), "--catalog", fixture.catalogPath, "--json"],
      { cwd: fixture.root, encoding: "utf8", windowsHide: true },
    );
    assert.equal(result.status, 1);
    assert.equal(result.stderr, "");
    const output = JSON.parse(result.stdout);
    assert.equal(output.valid, false);
    assert.ok(output.summary.violations > 0);
    assert.equal(Object.hasOwn(output, "generatedAt"), false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-report preserva relatório JSON e HTML sem agir como gate", async () => {
  const fixture = await createProject({ invalid: true });
  try {
    const out = ".agents/state/qa-api/reports/resultado";
    const execution = await runReport(
      ["--dir", path.relative(fixture.root, fixture.suiteDir), "--catalog", fixture.catalogPath, "--out", out],
      { cwd: fixture.root },
    );
    assert.equal(execution.exitCode, 0);
    assert.equal(execution.report.valid, false);
    assert.equal(execution.report.consumable, false);
    const json = JSON.parse(await fs.readFile(path.join(fixture.root, out, "coverage.json"), "utf8"));
    const html = await fs.readFile(path.join(fixture.root, out, "coverage.html"), "utf8");
    assert.equal(json.summary.violations, execution.report.summary.violations);
    assert.equal(json.contract.rules.length, 0);
    assert.ok(Array.isArray(json.coverage.coverageByEndpoint));
    assert.ok(Array.isArray(json.coverage.endpointMatrix));
    assert.match(html, /Cobertura do catálogo/);
    assert.match(html, /Declarações it/);
    assert.match(html, /Casos registrados/);
    assert.match(html, /Casos ativos/);
    assert.match(html, /Casos data-driven/);
    assert.match(html, /DIRECT_CY_REQUEST/);
    assert.match(html, /UNRESOLVED_TEMPLATE_PLACEHOLDER/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-report bloqueia credenciais hardcoded e redige o valor antes de JSON e HTML", async () => {
  const fixture = await createProject();
  const canary = "qaApiSecretCanary_7F3b9K2m";
  const jsdocPasswordCanary = "jsdocPasswordOnly_9Xk31";
  const jsdocFieldCanary = "jsdocFieldOnly_4Lm82";
  const titleOnlyCanary = "titleOnlySecret_6Qp47";
  const supportOnlyCanary = "supportOnlySecret_2Vr58";
  const authHelperCanary = "authHelperSecret_8Ns63";
  const shortCanary = "abcde";
  const jwtCanary = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJxYUFwaUp3dENhbmFyeSJ9.signatureCanary98";
  const privateKeyCanary = "privateKeyCanary_3Ty91";
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
import { authHeader } from "../../../support/api/auth.js";
/**
 * @contrato users
 * @api GET /reset/${jwtCanary}
 * @resumo Credencial curta ${shortCanary}
 * @campo senha example=${jsdocFieldCanary}
 * @regra segredo-jsdoc operation=GET endpoint=/users status=401 password=${jsdocPasswordCanary}
 * @permissao Authorization=Bearer ${canary}
 * @cobertura @obrigatoriedade nao-aplicavel -- A consulta não recebe campos obrigatórios no corpo.
 */
describe("Users", () => {
  it("password=${titleOnlyCanary}; jwt=${jwtCanary}", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {
    const password = "${canary}";
    const senha = "${canary}";
    const headers = { Authorization: "Bearer ${canary}", "x-api-key": "${canary}" };
    expect(password && senha && headers && authHeader).to.exist;
  });
});
`,
    );
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/_support/secret-helper.js",
      `export const apiKey = "${supportOnlyCanary}";
export const password = "${shortCanary}";
`,
    );
    await writeFile(
      fixture.root,
      "cypress/support/api/auth.js",
      `export const clientSecret = "${authHelperCanary}";
export const sessionMaterial = "${jwtCanary}";
export const signingMaterial = "-----BEGIN PRIVATE KEY-----\\n${privateKeyCanary}\\n-----END PRIVATE KEY-----";
export const authHeader = { Authorization: clientSecret };
`,
    );

    const analysis = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    const secretViolations = analysis.violations.filter((item) => item.code === "HARDCODED_SECRET");
    assert.ok(secretViolations.length >= 8);
    assert.equal(analysis.valid, false);
    for (const secret of [
      canary,
      jsdocPasswordCanary,
      jsdocFieldCanary,
      titleOnlyCanary,
      supportOnlyCanary,
      authHelperCanary,
      jwtCanary,
      privateKeyCanary,
      shortCanary,
    ]) {
      assert.equal(JSON.stringify(analysis).includes(secret), false);
      assert.equal(JSON.stringify(analysis.contract).includes(secret), false);
      assert.equal(JSON.stringify(analysis.tests).includes(secret), false);
      assert.ok(secretViolations.every((item) => !JSON.stringify(item).includes(secret)));
    }
    assert.ok(secretViolations.some((item) => item.secretKind === "password"));
    assert.ok(secretViolations.some((item) => item.secretKind === "senha"));
    assert.ok(secretViolations.some((item) => item.secretKind === "jwt"));
    assert.ok(secretViolations.some((item) => item.secretKind === "privatekey"));
    assert.ok(secretViolations.some((item) => item.file.endsWith("cypress/support/api/auth.js")));

    const checkOutput = [];
    assert.equal(
      await runCheck(
        ["--api", "users", "--catalog", fixture.catalogPath, "--json"],
        { cwd: fixture.root, stdout: (value) => checkOutput.push(value) },
      ),
      1,
    );
    const checkText = checkOutput.join("\n");
    assert.match(checkText, /HARDCODED_SECRET/);
    for (const secret of [authHelperCanary, jwtCanary, privateKeyCanary]) assert.equal(checkText.includes(secret), false);

    const out = ".agents/state/qa-api/reports/secret-report";
    const execution = await runReport(
      ["--api", "users", "--catalog", fixture.catalogPath, "--out", out],
      { cwd: fixture.root },
    );
    const jsonText = await fs.readFile(path.join(fixture.root, out, "coverage.json"), "utf8");
    const html = await fs.readFile(path.join(fixture.root, out, "coverage.html"), "utf8");
    assert.equal(execution.report.consumable, false);
    for (const secret of [
      canary,
      jsdocPasswordCanary,
      jsdocFieldCanary,
      titleOnlyCanary,
      supportOnlyCanary,
      authHelperCanary,
      jwtCanary,
      privateKeyCanary,
      shortCanary,
    ]) {
      assert.equal(jsonText.includes(secret), false);
      assert.equal(html.includes(secret), false);
    }
    assert.match(jsonText, /HARDCODED_SECRET/);
    assert.match(jsonText, /\[REDACTED\]/);
    assert.match(html, /HARDCODED_SECRET/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core não trata nomes de env e placeholders explícitos como credenciais", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/_support/env-safe.js",
      [
        '/** @campo api_token type=string required=true secret=true */',
        'export const token = "API_TOKEN";',
        'export const password = "{{API_PASSWORD}}";',
        'export const clientSecret = "<CLIENT_SECRET>";',
        'export const senha = "%API_PASSWORD%";',
        'export const jwt = "${TOKEN}";',
        'export const apiKey = "__API_KEY__";',
        'export const authorization = `Bearer ${process.env.API_TOKEN}`;',
        'export const invalidHeaders = { Authorization: "Bearer __INVALID_TEST_TOKEN__" };',
        'export const PROPERTY_LEVEL_AUTHORIZATION = "@property-level-authorization";',
        'export const passwordEnvName = "QA_API_PASSWORD";',
      ].join("\n"),
    );
    const analysis = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.deepEqual(
      analysis.violations.filter((item) => item.code === "HARDCODED_SECRET"),
      [],
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-core preserva secret=true como classificação e protege valores do campo marcado", async () => {
  const fixture = await createProject();
  const canary = "opaqueFieldSecret_8Jm42";
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @campo identificador_opaco type=string required=true secret=true example=${canary}
 * @campo senha type=string required=true secret=true example=a
 * @permissao token a
 */
describe("Users", () => {
  it("Token expirado", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  it("Credencial inválida", { tags: [CatalogoTags.OBRIGATORIEDADE] }, () => {});
});
`,
    );
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/_support/boolean-lookalikes.js",
      [
        'export const password = "true";',
        'export const apiKey = "false";',
        'export const token = "null";',
        'export const clientSecret = "undefined";',
        'export const senha = "a";',
      ].join("\n"),
    );

    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    const serialized = JSON.stringify(result);
    const secretViolations = result.violations.filter((item) => item.code === "HARDCODED_SECRET");
    const source = await fs.readFile(path.join(fixture.root, "cypress/e2e/apis/users/crud.cy.js"), "utf8");
    const narrativeLines = ["Token expirado", "Credencial inválida"].map(
      (marker) => source.slice(0, source.indexOf(marker)).split(/\r?\n/).length,
    );
    assert.ok(secretViolations.length >= 5);
    assert.equal(secretViolations.some((item) => narrativeLines.includes(item.line)), false);
    assert.equal(serialized.includes(canary), false);
    assert.equal(result.contract.fields[0].secret, true);
    assert.equal(result.contract.fields[0].attributes.secret, true);
    assert.match(result.contract.fields[0].details, /secret=true/);
    assert.equal(result.sourceDir, "cypress/e2e/apis/users");
    assert.equal(result.contract.fields[1].secret, true);
    assert.doesNotMatch(result.contract.fields[1].details, /example=a(?:\s|$)/);
    assert.notEqual(result.contract.fields[1].attributes.example, "a");
    assert.equal(serialized.includes("token a"), false);
    assert.equal(result.contract.permissions[0].description, "token [REDACTED]");
    assert.equal(serialized.includes("Token expirado"), true);
    assert.equal(serialized.includes("Credencial inválida"), true);
    for (const value of ['password = "true"', 'apiKey = "false"', 'token = "null"', 'clientSecret = "undefined"']) {
      assert.equal(serialized.includes(value), false);
    }
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-report confina --out e restaura o destino anterior quando a publicação atômica falha", async (t) => {
  const fixture = await createProject();
  const reportsRoot = path.join(fixture.root, ".agents", "state", "qa-api", "reports");
  try {
    for (const invalidOut of [
      ".agents/state/qa-api/reports",
      ".agents/state/qa-api/fora",
      "resultado-arbitrario",
    ]) {
      await assert.rejects(
        runReport(["--api", "users", "--catalog", fixture.catalogPath, "--out", invalidOut], {
          cwd: fixture.root,
          stdout: () => {},
        }),
        /subdiretório de \.agents\/state\/qa-api\/reports/,
      );
    }

    await fs.mkdir(reportsRoot, { recursive: true });
    const escapeTarget = path.join(fixture.root, "fora-de-reports");
    const symlink = path.join(reportsRoot, "atalho");
    await fs.mkdir(escapeTarget, { recursive: true });
    try {
      await fs.symlink(escapeTarget, symlink, process.platform === "win32" ? "junction" : "dir");
      await assert.rejects(
        runReport(
          [
            "--api",
            "users",
            "--catalog",
            fixture.catalogPath,
            "--out",
            ".agents/state/qa-api/reports/atalho/relatorio",
          ],
          { cwd: fixture.root, stdout: () => {} },
        ),
        /symlink\/junction/,
      );
    } catch (error) {
      if (!["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) throw error;
      t.diagnostic("Ambiente não permitiu criar symlink/junction; demais limites continuam validados.");
    }

    const fileOut = path.join(reportsRoot, "arquivo-em-vez-de-diretorio");
    await fs.writeFile(fileOut, "preservar-arquivo", "utf8");
    await assert.rejects(
      runReport(
        [
          "--api",
          "users",
          "--catalog",
          fixture.catalogPath,
          "--out",
          ".agents/state/qa-api/reports/arquivo-em-vez-de-diretorio",
        ],
        { cwd: fixture.root, stdout: () => {} },
      ),
      /deve ser um diretório dedicado/,
    );
    assert.equal(await fs.readFile(fileOut, "utf8"), "preservar-arquivo");

    const out = ".agents/state/qa-api/reports/atomico";
    await runReport(["--api", "users", "--catalog", fixture.catalogPath, "--out", out], {
      cwd: fixture.root,
      stdout: () => {},
    });
    const jsonPath = path.join(fixture.root, out, "coverage.json");
    const htmlPath = path.join(fixture.root, out, "coverage.html");
    await fs.writeFile(jsonPath, "conteudo-json-anterior", "utf8");
    await fs.writeFile(htmlPath, "conteudo-html-anterior", "utf8");

    await assert.rejects(
      runReport(["--api", "users", "--catalog", fixture.catalogPath, "--out", out], {
        cwd: fixture.root,
        stdout: () => {},
        writeHooks: { afterBackup: async () => { throw new Error("falha-canario-publicacao"); } },
      }),
      /falha-canario-publicacao/,
    );
    assert.equal(await fs.readFile(jsonPath, "utf8"), "conteudo-json-anterior");
    assert.equal(await fs.readFile(htmlPath, "utf8"), "conteudo-html-anterior");
    assert.deepEqual(
      (await fs.readdir(reportsRoot)).filter((name) => name.startsWith(".qa-report-")),
      [],
    );

    let rollbackFailure;
    try {
      await runReport(["--api", "users", "--catalog", fixture.catalogPath, "--out", out], {
        cwd: fixture.root,
        stdout: () => {},
        writeHooks: {
          afterBackup: async () => { throw new Error("falha-antes-de-publicar"); },
          beforeRollback: async ({ outputDir }) => {
            await fs.mkdir(outputDir, { recursive: true });
            await fs.writeFile(path.join(outputDir, "bloqueio"), "não substituir", "utf8");
          },
        },
      });
    } catch (error) {
      rollbackFailure = error;
    }
    assert.ok(rollbackFailure instanceof AggregateError);
    assert.match(rollbackFailure.message, /cópia preservada em .+\.qa-report-backup-/);
    const backups = (await fs.readdir(reportsRoot)).filter((name) => name.startsWith(".qa-report-backup-"));
    assert.equal(backups.length, 1);
    assert.equal(
      await fs.readFile(path.join(reportsRoot, backups[0], "coverage.json"), "utf8"),
      "conteudo-json-anterior",
    );
    assert.equal(
      (await fs.readdir(reportsRoot)).some((name) => name.startsWith(".qa-report-staging-")),
      false,
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-report repete apenas renames transitórios na publicação, backup e rollback", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-report-rename-retry-"));
  const reportsRoot = path.join(root, ".agents", "state", "qa-api", "reports");
  const outputDir = path.join(reportsRoot, "resultado");
  const delays = [];
  try {
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(path.join(outputDir, "coverage.json"), "json-anterior", "utf8");
    await fs.writeFile(path.join(outputDir, "coverage.html"), "html-anterior", "utf8");

    const attempts = { backup: 0, publish: 0 };
    const transientFileSystem = {
      rename: async (source, destination) => {
        const phase = source === outputDir ? "backup" : "publish";
        attempts[phase] += 1;
        if (attempts[phase] === 1) {
          throw Object.assign(new Error(`EPERM transitório em ${phase}`), { code: "EPERM" });
        }
        await fs.rename(source, destination);
      },
    };
    await writeReportAtomically({
      reportsRoot,
      outputDir,
      json: "json-novo",
      html: "html-novo",
      renameOptions: {
        fileSystem: transientFileSystem,
        maxRetries: 2,
        retryDelayMs: 1,
        sleep: async (milliseconds) => delays.push(milliseconds),
      },
    });
    assert.deepEqual(attempts, { backup: 2, publish: 2 });
    assert.deepEqual(delays, [1, 1]);
    assert.equal(await fs.readFile(path.join(outputDir, "coverage.json"), "utf8"), "json-novo");

    let rollbackAttempts = 0;
    await assert.rejects(
      writeReportAtomically({
        reportsRoot,
        outputDir,
        json: "json-descartado",
        html: "html-descartado",
        hooks: { afterBackup: async () => { throw new Error("falha-forçada-após-backup"); } },
        renameOptions: {
          fileSystem: {
            rename: async (source, destination) => {
              if (path.basename(source).startsWith(".qa-report-backup-")) {
                rollbackAttempts += 1;
                if (rollbackAttempts === 1) {
                  throw Object.assign(new Error("EPERM transitório no rollback"), { code: "EPERM" });
                }
              }
              await fs.rename(source, destination);
            },
          },
          maxRetries: 2,
          retryDelayMs: 1,
          sleep: async () => {},
        },
      }),
      /falha-forçada-após-backup/,
    );
    assert.equal(rollbackAttempts, 2);
    assert.equal(await fs.readFile(path.join(outputDir, "coverage.json"), "utf8"), "json-novo");

    const permanentError = Object.assign(new Error("erro permanente"), { code: "ENOTEMPTY" });
    let permanentAttempts = 0;
    await assert.rejects(
      renameWithRetry("origem", "destino", {
        fileSystem: { rename: async () => { permanentAttempts += 1; throw permanentError; } },
        sleep: async () => { throw new Error("não deveria aguardar"); },
      }),
      (error) => error === permanentError,
    );
    assert.equal(permanentAttempts, 1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("qa-report mantém contrato e cobertura por endpoint compatíveis com qa-api-fuzz", async () => {
  const fixture = await createProject();
  try {
    const execution = await runReport(
      ["--api", "users", "--catalog", fixture.catalogPath],
      { cwd: fixture.root },
    );
    const report = execution.report;
    assert.equal(report.schemaVersion, "2.0.0");
    assert.equal(report.consumable, true);
    assert.equal(report.catalog.path, "catalogo-testes.json");
    assert.equal(report.tool.file, "qa-api/scripts/qa-report.mjs");
    assert.equal(path.isAbsolute(report.catalog.path), false);
    assert.equal(report.catalog.path.startsWith(".."), false);
    assert.equal(Object.hasOwn(report.coverage, "tests"), false);
    assert.deepEqual(report.aiNextActions, report.coverage.aiNextActions);
    assert.equal(report.compatibility.aliases.aiNextActions, "coverage.aiNextActions");
    assert.equal(report.contract.id, "users");
    assert.equal(report.contract.rules[0].operation, "POST");
    assert.equal(report.contract.rules[0].status, 400);
    assert.deepEqual(
      report.coverage.coverageByEndpoint.map(({ method, path }) => ({ method, path })),
      [{ method: "POST", path: "/users" }],
    );
    assert.deepEqual(report.coverage.coverageByEndpoint[0].rulesCovered.map((rule) => rule.id), ["nome-obrigatorio"]);
    assert.equal(report.coverage.endpointMatrix[0].endpoint, "POST /users");
    assert.ok(report.coverage.catalogAssessment.every((item) => Object.hasOwn(item, "nextAction")));
    assert.ok(report.tests.every((item) => Array.isArray(item.logicalCases)));
    assert.ok(report.coverage.coverageByEndpoint[0].testRefs.every((item) => Array.isArray(item.references)));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("skip, @bug, regra sem teste e notas @cobertura geram alertas sem bloquear", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";

/**
 * @contrato users
 * @api GET /users
 * @regra email-obrigatorio operation=GET field=email condition=missing status=400
 * @cobertura @fluxo-principal aplicavel -- Existe fluxo confirmado, mas falta cenário ativo dedicado
 * @cobertura @obrigatoriedade nao-confirmado -- n/a
 */
describe("Users", () => {
  it.skip("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@bug"] }, () => {});
  it("registra contexto de obrigatoriedade", { tags: [CatalogoTags.OBRIGATORIEDADE] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, true);
    const codes = new Set(result.warnings.map((item) => item.code));
    for (const expected of [
      "SKIPPED_TEST",
      "BUG_TAG_PRESENT",
      "DECLARED_RULE_WITHOUT_TEST",
      "APPLICABLE_COVERAGE_WITHOUT_TEST",
      "UNCONFIRMED_COVERAGE",
      "WEAK_COVERAGE_REASON",
    ]) {
      assert.equal(codes.has(expected), true, `esperava alerta ${expected}`);
    }
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("suítes skipped e focadas não contam como cobertura ativa", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @regra somente-skipped operation=GET endpoint=/users status=200
 * @regra regra-ativa operation=GET endpoint=/users status=200
 * @cobertura @fluxo-principal nao-aplicavel -- Esta categoria não se aplica ao único teste ativo desta suíte.
 */
describe.skip("skip por describe", () => {
  it("não cobre por describe.skip", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:somente-skipped"] }, () => {});
});
context.skip("skip por context", () => {
  it("não cobre por context.skip", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:somente-skipped"] }, () => {});
});
xdescribe("skip por xdescribe", () => {
  it("não cobre por xdescribe", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:somente-skipped"] }, () => {});
});
describe("ativo", () => {
  it("lista usuários ativamente", { tags: [CatalogoTags.OBRIGATORIEDADE, "@regra:regra-ativa"] }, () => {});
});
fit("foco por fit", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
fdescribe("foco por fdescribe", () => {
  it("não cobre por fdescribe", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    assert.equal(result.violations.filter((item) => item.code === "SKIPPED_SUITE").length, 3);
    assert.equal(result.violations.filter((item) => item.code === "FOCUSED_TEST").length, 2);
    assert.deepEqual(result.tests.map((item) => item.mode), ["skip", "skip", "skip", "active", "only", "only"]);
    assert.equal(result.coverage.byTag["@fluxo-principal"] ?? 0, 0);
    assert.equal(result.coverage.byTag["@obrigatoriedade"], 1);
    assert.deepEqual(result.coverage.rulesCovered.map((rule) => rule.id), ["regra-ativa"]);
    assert.deepEqual(result.coverage.rulesMissing.map((rule) => rule.id), ["somente-skipped"]);
    assert.deepEqual(result.coverage.coverageByEndpoint[0].testRefs.map((item) => item.title), ["lista usuários ativamente"]);
    assert.equal(result.coverage.totals.activeTests, 1);
    assert.equal(result.coverage.totals.skippedTests, 3);
    assert.equal(result.coverage.totals.focusedTests, 2);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("uma suíte somente com it.skip não é consumível nem cobre catálogo", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @cobertura @fluxo-principal nao-aplicavel -- Não há cenário ativo aprovado para esta categoria.
 * @cobertura @obrigatoriedade nao-aplicavel -- Não há cenário ativo aprovado para esta categoria.
 */
describe("Users", () => {
  it.skip("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    assert.ok(result.violations.some((item) => item.code === "NO_ACTIVE_TESTS"));
    assert.equal(result.coverage.byTag["@fluxo-principal"] ?? 0, 0);
    assert.equal(result.coverage.totals.activeTests, 0);
    assert.equal(result.coverage.totals.skippedTests, 1);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("múltiplos endpoints do mesmo método exigem endpoint na regra e normalizam :id", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @api GET /users/:id
 * @regra ambigua operation=GET status=404
 * @regra detalhe operation=GET endpoint=/users/:id status=200
 * @cobertura @obrigatoriedade nao-aplicavel -- A consulta não recebe um corpo com campos obrigatórios.
 */
describe("Users", () => {
  it("busca usuário por id", { tags: [CatalogoTags.FLUXO_PRINCIPAL, "@regra:detalhe"] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    assert.ok(
      result.violations.some(
        (item) => item.code === "RULE_DECLARATION_INVALID" && /múltiplos @api GET/.test(item.message),
      ),
    );
    assert.deepEqual(
      result.coverage.coverageByEndpoint.map(({ method, path: apiPath }) => ({ method, path: apiPath })),
      [
        { method: "GET", path: "/users" },
        { method: "GET", path: "/users/{id}" },
      ],
    );
    assert.deepEqual(result.coverage.coverageByEndpoint[1].rulesCovered.map((rule) => rule.id), ["detalhe"]);
    assert.ok(result.warnings.some((item) => item.code === "LEGACY_PATH_PARAMETER"));
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("scanner ignora parênteses em regex literals sem confundir divisão", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @cobertura @obrigatoriedade nao-aplicavel -- A consulta não recebe campos obrigatórios no corpo.
 */
describe("Users", () => {
  it("lista com regex", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {
    const abreParenteses = /\\(/g;
    const classe = /[(]/u;
    const metade = 10 / 2;
    expect(abreParenteses.test("(") && classe.test("(") && metade).to.exist;
  });
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, true);
    assert.equal(result.summary.tests, 1);
    assert.equal(result.coverage.totals.activeTests, 1);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-check humano detalha alertas mesmo quando a suíte é válida", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @cobertura @obrigatoriedade nao-aplicavel -- A fonte aprovada confirma que o endpoint não recebe campos obrigatórios.
 */
describe("Users", () => {
  it.skip("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  it("mantém metadados auxiliares", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
});
`,
    );
    const stdout = [];
    const exitCode = await runCheck(
      ["--dir", path.relative(fixture.root, fixture.suiteDir), "--catalog", fixture.catalogPath],
      { cwd: fixture.root, stdout: (value) => stdout.push(value) },
    );
    const output = stdout.join("\n");
    assert.equal(exitCode, 0);
    assert.match(output, /QA API check: OK/);
    assert.match(output, /\[medium\]\[SKIPPED_TEST\] .+crud\.cy\.js:\d+ - /);
    assert.match(output, /\[high\]\[ENDPOINT_WITHOUT_TEST\] .+crud\.cy\.js:\d+ - /);
    const reportStdout = [];
    const report = await runReport(
      [
        "--dir",
        path.relative(fixture.root, fixture.suiteDir),
        "--catalog",
        fixture.catalogPath,
        "--out",
        ".agents/state/qa-api/reports/warning-only",
      ],
      { cwd: fixture.root, stdout: (value) => reportStdout.push(value) },
    );
    assert.equal(report.report.valid, true);
    assert.equal(report.report.consumable, false);
    const reportConsole = reportStdout.join("\n");
    const reportHtml = await fs.readFile(
      path.join(fixture.root, ".agents", "state", "qa-api", "reports", "warning-only", "coverage.html"),
      "utf8",
    );
    assert.match(reportConsole, /Consumível: NÃO/);
    assert.match(reportConsole, /Alertas de qualidade:/);
    assert.match(reportHtml, /NÃO CONSUMÍVEL/);
    assert.match(reportHtml, /Alertas de qualidade/);
    assert.doesNotMatch(reportHtml, /status ok[^>]*>NÃO CONSUMÍVEL/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-report exige .agents/state/qa-api ignorado antes de escrever em projeto Git", async (t) => {
  const gitAvailable = spawnSync("git", ["--version"], { encoding: "utf8", windowsHide: true });
  if (gitAvailable.status !== 0) {
    t.skip("Git não está disponível neste ambiente.");
    return;
  }
  const fixture = await createProject();
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: fixture.root, windowsHide: true }).status, 0);
    const emptyExcludes = path.join(fixture.root, "empty-global-excludes");
    await fs.writeFile(emptyExcludes, "", "utf8");
    assert.equal(
      spawnSync("git", ["config", "core.excludesFile", emptyExcludes], {
        cwd: fixture.root,
        windowsHide: true,
      }).status,
      0,
    );

    await assert.rejects(
      runReport(["--api", "users", "--catalog", fixture.catalogPath], { cwd: fixture.root }),
      /\.agents\/state\/qa-api não está ignorada pelo Git/,
    );
    await assert.rejects(fs.stat(path.join(fixture.root, ".agents", "state", "qa-api")), /ENOENT/);

    await fs.writeFile(path.join(fixture.root, ".gitignore"), ".agents/state/qa-api/\n", "utf8");
    const execution = await runReport(
      ["--api", "users", "--catalog", fixture.catalogPath],
      { cwd: fixture.root, stdout: () => {} },
    );
    assert.equal(execution.exitCode, 0);
    assert.equal(
      (await fs.stat(path.join(fixture.root, ".agents", "state", "qa-api", "reports", "users", "coverage.json"))).isFile(),
      true,
    );
    const coveragePath = path.join(fixture.root, ".agents", "state", "qa-api", "reports", "users", "coverage.json");
    const coverageBeforeTrackedGate = await fs.readFile(coveragePath, "utf8");
    await writeFile(fixture.root, ".agents/state/qa-api/tracked-canary.txt", "tracked\n");
    assert.equal(
      spawnSync("git", ["add", "-f", ".agents/state/qa-api/tracked-canary.txt"], {
        cwd: fixture.root,
        windowsHide: true,
      }).status,
      0,
    );
    await assert.rejects(
      runReport(["--api", "users", "--catalog", fixture.catalogPath], { cwd: fixture.root }),
      /contém arquivos rastreados pelo Git/,
    );
    assert.equal(await fs.readFile(coveragePath, "utf8"), coverageBeforeTrackedGate);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("contrato rejeita @api e @regra sem semântica mínima", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api FOO sem-barra
 * @api GET /users
 * @api GET /users
 * @regra sem-operacao
 * @regra status-invalido operation=GET status=abc
 * @regra endpoint-incoerente operation=POST endpoint=users
 * @cobertura @obrigatoriedade nao-aplicavel -- A API não recebe campos obrigatórios.
 */
describe("Users", () => {
  it("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    const apiIssues = result.violations.filter((item) => item.code === "CONTRACT_API_INVALID");
    const ruleIssues = result.violations.filter((item) => item.code === "RULE_DECLARATION_INVALID");
    assert.deepEqual(result.contract.rules.map((rule) => rule.id), [
      "sem-operacao",
      "status-invalido",
      "endpoint-incoerente",
    ]);
    assert.equal(apiIssues.length, 2);
    assert.equal(ruleIssues.length, 3);
    assert.equal(result.valid, false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("incorporado não substitui a classificação canônica do catálogo", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @cobertura @obrigatoriedade incorporado -- Coberto indiretamente pelo fluxo principal.
 */
describe("Users", () => {
  it("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    assert.ok(result.violations.some((item) => item.code === "CATALOG_CATEGORY_NOT_EVALUATED"));
    assert.ok(result.warnings.some((item) => item.code === "COVERAGE_STATUS_INVALID"));
    assert.equal(
      result.coverage.catalogAssessment.find((item) => item.tag === "@obrigatoriedade").status,
      "not-evaluated",
    );
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("status @cobertura fora do vocabulário canônico bloqueia mesmo com teste", async () => {
  const fixture = await createProject();
  try {
    await writeFile(
      fixture.root,
      "cypress/e2e/apis/users/crud.cy.js",
      `import { CatalogoTags } from "./_support/catalogo.js";
/**
 * @contrato users
 * @api GET /users
 * @cobertura @obrigatoriedade talvez -- A categoria possui teste, mas o estado não pertence ao contrato mecânico.
 */
describe("Users", () => {
  it("lista usuários", { tags: [CatalogoTags.FLUXO_PRINCIPAL] }, () => {});
  it("valida nome", { tags: [CatalogoTags.OBRIGATORIEDADE] }, () => {});
});
`,
    );
    const result = await analyzeSuite({
      projectRoot: fixture.root,
      sourceDir: fixture.suiteDir,
      catalogPath: fixture.catalogPath,
    });
    assert.equal(result.valid, false);
    assert.ok(result.violations.some((item) => item.code === "COVERAGE_STATUS_INVALID"));
    assert.equal(result.violations.some((item) => item.code === "CATALOG_CATEGORY_NOT_EVALUATED"), false);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("CLIs expõem ajuda e qa-reindex valida argumentos sem executar Graphify", async () => {
  assert.deepEqual(parseReindexArgs(["--check"]), {
    backend: null,
    out: path.join(".agents", "state", "qa-api", "graphify-out"),
    check: true,
    help: false,
  });
  assert.equal(extractVersion("graphify version 0.9.8"), "0.9.8");
  assert.throws(() => parseReindexArgs(["--backend"]), /Informe um valor/);
  assert.throws(() => parseReindexArgs(["--check", "--backend", "../api"]), /não aceita --backend/);
  const output = [];
  assert.equal(await runReindex(["--help"], { stdout: (value) => output.push(value) }), 0);
  assert.match(output.join("\n"), /--check/);
  assert.match(output.join("\n"), /não interativo/);
});
