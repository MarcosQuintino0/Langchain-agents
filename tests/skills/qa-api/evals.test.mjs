import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import Ajv from "ajv";
import YAML from "yaml";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = resolve(repoRoot, "skills", "qa-api");
const evalRoot = resolve(skillRoot, "evals");
const fixtureRoot = resolve(evalRoot, "files");

const functionalSchema = {
  type: "object",
  additionalProperties: false,
  required: ["skill_name", "evals"],
  properties: {
    skill_name: { const: "qa-api" },
    evals: {
      type: "array",
      minItems: 10,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "prompt", "expected_output", "files", "assertions"],
        properties: {
          id: { type: "integer", minimum: 1 },
          prompt: { type: "string", minLength: 1 },
          expected_output: { type: "string", minLength: 1 },
          files: {
            type: "array",
            minItems: 1,
            uniqueItems: true,
            items: {
              type: "string",
              pattern: "^evals/files/project-[0-9]{3}/[^\\\\]+(?:/[^\\\\]+)*$",
            },
          },
          assertions: {
            type: "array",
            minItems: 1,
            uniqueItems: true,
            items: { type: "string", minLength: 1 },
          },
        },
      },
    },
  },
};

const triggerSchema = {
  type: "object",
  additionalProperties: false,
  required: ["skill_name", "trigger_evals"],
  properties: {
    skill_name: { const: "qa-api" },
    trigger_evals: {
      type: "array",
      minItems: 8,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "category", "prompt", "should_trigger", "reason"],
        properties: {
          id: { type: "string", pattern: "^trigger-[0-9]{3}$" },
          category: { type: "string", minLength: 1 },
          prompt: { type: "string", minLength: 1 },
          should_trigger: { type: "boolean" },
          reason: { type: "string", minLength: 1 },
        },
      },
    },
  },
};

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function filesUnder(root) {
  return readdirSync(root, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(root, entry.name);
      return entry.isDirectory() ? filesUnder(path) : [path];
    })
    .sort();
}

function isWithin(root, target) {
  const path = relative(root, target);
  return path !== "" && path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

function validateSchema(schema, value, label) {
  const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);
  assert.equal(validate(value), true, `${label}: ${JSON.stringify(validate.errors)}`);
}

test("evals funcionais seguem schema, IDs e projetos neutros", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  validateSchema(functionalSchema, manifest, "evals/evals.json");

  const ids = manifest.evals.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, "IDs funcionais devem ser únicos");
  assert.deepEqual(ids, Array.from({ length: ids.length }, (_, index) => index + 1));

  const projects = readdirSync(fixtureRoot, { withFileTypes: true });
  assert.ok(projects.length >= manifest.evals.length);
  projects.forEach((entry) => {
    assert.equal(entry.isDirectory(), true, `${entry.name} deve ser diretório`);
    assert.match(entry.name, /^project-[0-9]{3}$/, `${entry.name} revela diagnóstico ou não usa ID neutro`);
  });

  manifest.evals.forEach((item) => {
    const expectedProject = `project-${String(item.id).padStart(3, "0")}`;
    item.files.forEach((path) => {
      assert.ok(path.startsWith(`evals/files/${expectedProject}/`), `${path} não pertence ao eval ${item.id}`);
    });
  });
});

test("paths declarados ficam confinados e cobrem todas as fixtures", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  const declared = manifest.evals.flatMap((item) => item.files);
  assert.equal(new Set(declared).size, declared.length, "uma fixture não deve pertencer a dois evals");

  const realFixtureRoot = realpathSync(fixtureRoot);
  for (const path of declared) {
    assert.equal(isAbsolute(path), false, `${path} não pode ser absoluto`);
    assert.equal(path.includes("\\"), false, `${path} deve usar separadores POSIX`);
    assert.equal(path.split("/").includes(".."), false, `${path} não pode escapar por ..`);

    const target = resolve(skillRoot, path);
    assert.equal(isWithin(fixtureRoot, target), true, `${path} deve permanecer em evals/files`);
    assert.equal(existsSync(target), true, `${path} não existe`);
    assert.equal(statSync(target).isFile(), true, `${path} não é arquivo`);
    assert.equal(isWithin(realFixtureRoot, realpathSync(target)), true, `${path} escapa por link simbólico`);
  }

  const actual = filesUnder(fixtureRoot).map((path) =>
    relative(skillRoot, path).replaceAll("\\", "/"),
  );
  assert.deepEqual([...declared].sort(), actual, "há fixture não declarada ou declaração sem fixture");
});

test("fixtures JSON, YAML e JavaScript são sintaticamente válidas", () => {
  for (const path of filesUnder(fixtureRoot)) {
    const extension = extname(path).toLowerCase();
    const source = readFileSync(path, "utf8");

    if (extension === ".json") {
      assert.doesNotThrow(() => JSON.parse(source), path);
    } else if ([".yaml", ".yml"].includes(extension)) {
      const document = YAML.parseDocument(source);
      assert.deepEqual(document.errors, [], `${path}: ${document.errors.join("; ")}`);
    } else if (extension === ".js") {
      const result = spawnSync(process.execPath, ["--check", path], {
        encoding: "utf8",
        windowsHide: true,
      });
      assert.equal(result.status, 0, `${path}: ${result.stderr}`);
    }
  }
});

test("snapshots Graphify sem proveniência Git são explicitamente obsoletos", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  const indexedEvals = manifest.evals.filter((item) =>
    item.files.some((path) => path.endsWith("/.agents/state/qa-api/backend-graph.lock.json")),
  );

  assert.ok(indexedEvals.length > 0, "deve existir ao menos um caso de lock obsoleto");
  for (const item of indexedEvals) {
    const lockPath = item.files.find((path) =>
      path.endsWith("/.agents/state/qa-api/backend-graph.lock.json"),
    );
    const lock = readJson(resolve(skillRoot, lockPath));
    const evaluationContract = [item.prompt, item.expected_output, ...item.assertions].join(" ");

    assert.equal(lock.fixtureStatus, "stale", `eval ${item.id}: snapshot deve declarar stale`);
    assert.notEqual(lock.schemaVersion, 1, `eval ${item.id}: fixture estática não pode simular lock atual`);
    assert.match(lock.reason ?? "", /reindex/i, `eval ${item.id}: motivo deve indicar reindexação`);
    assert.match(evaluationContract, /legad|obsolet/i, `eval ${item.id}: contrato deve revelar obsolescência`);
    assert.match(evaluationContract, /bloque|interromp/i, `eval ${item.id}: gate inválido deve bloquear criação`);
    assert.match(evaluationContract, /reindex/i, `eval ${item.id}: próximo passo deve ser reindexar`);
  }
});

test("corpus mantém refatoração positiva autorizada sem contornar o gate de criação", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  const positive = manifest.evals.find((item) => item.id === 11);

  assert.ok(positive, "eval positivo de refatoração ausente");
  assert.match(positive.prompt, /revise e corrija/i, "edição deve estar explicitamente autorizada");
  assert.match(positive.prompt, /não há expectativa pendente/i, "contrato local deve resolver as expectativas");
  assert.ok(
    positive.files.some((path) => path.endsWith("/openapi.yaml")),
    "eval positivo deve fornecer contrato aprovado",
  );
  assert.ok(
    positive.files.some((path) => path.endsWith("/cypress/e2e/notes.cy.js")),
    "eval positivo deve fornecer suíte existente",
  );
  assert.equal(
    positive.files.some((path) => path.includes("backend-graph.lock.json") || path.includes("graph.json")),
    false,
    "refatoração por revisão não deve simular índice Graphify válido",
  );

  const contract = [positive.expected_output, ...positive.assertions].join(" ");
  for (const expectation of [
    /edições reais|refatoração efetiva/i,
    /status exatos|exatamente 201/i,
    /schema/i,
    /JSDoc/i,
    /tag primária/i,
    /cleanup/i,
    /não persistência/i,
    /qa-check/i,
  ]) {
    assert.match(contract, expectation);
  }
});

test("corpus exige Graphify ao ampliar cobertura de uma suíte existente", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  const expansion = manifest.evals.find((item) => item.id === 12);

  assert.ok(expansion, "eval de ampliação com suíte existente ausente");
  assert.match(expansion.prompt, /amplie a suíte/i, "pedido deve ampliar cobertura existente");
  assert.match(expansion.prompt, /não contém graph\.json/i, "ausência do índice deve ser explícita");
  assert.ok(
    expansion.files.some((path) => path.endsWith("/cypress/e2e/orders.cy.js")),
    "eval deve fornecer uma suíte existente",
  );
  assert.equal(
    expansion.files.some((path) => path.includes("backend-graph.lock.json") || path.includes("graph.json")),
    false,
    "eval deve representar Graphify ausente",
  );

  const contract = [expansion.expected_output, ...expansion.assertions].join(" ");
  assert.match(contract, /amplia(?:ção|r) (?:de )?cobertura/i);
  assert.match(contract, /Graphify/i);
  assert.match(contract, /bloque|interromp/i);
  assert.match(contract, /nenhum teste.*criado/i);
  assert.match(contract, /reindex/i);
});

test("corpus contrasta divisão semântica comprovada com CRUD pequeno e coeso", () => {
  const manifest = readJson(resolve(evalRoot, "evals.json"));
  const lifecycle = manifest.evals.find((item) => item.id === 13);
  const cohesiveCrud = manifest.evals.find((item) => item.id === 14);

  assert.ok(lifecycle, "eval positivo de divisão semântica ausente");
  assert.ok(cohesiveCrud, "eval negativo de sobrefatiamento ausente");

  assert.match(lifecycle.prompt, /4 min 40 s/i, "a divisão deve usar duração medida");
  assert.doesNotMatch(
    lifecycle.prompt,
    /(?:reorganize por|fases do ciclo de vida|não organize por)/i,
    "o prompt não deve revelar a divisão esperada",
  );
  assert.equal(
    lifecycle.files.some((path) => path.includes("graph.json") || path.includes("backend-graph.lock.json")),
    false,
    "refatoração estreita e contratualmente completa não deve simular Graphify",
  );
  const lifecycleContract = [lifecycle.expected_output, ...lifecycle.assertions].join(" ");
  for (const expectation of [
    /divis[aã]o sem[aâ]ntica/i,
    /ciclo de vida/i,
    /um [uú]nico _support/i,
    /n[aã]o.*arquivo por endpoint/i,
    /(?:terminal|FINISHED|CANCELLED)/i,
    /um [uú]nico contrato/i,
    /qa-check/i,
  ]) {
    assert.match(lifecycleContract, expectation);
  }

  assert.match(cohesiveCrud.prompt, /18 segundos/i, "o caso coeso deve usar duração medida");
  const cohesiveContract = [cohesiveCrud.expected_output, ...cohesiveCrud.assertions].join(" ");
  for (const expectation of [
    /um [uú]nico spec/i,
    /um [uú]nico _support/i,
    /cinco opera[cç][oõ]es n[aã]o/i,
    /ponto de partida/i,
    /n[aã]o.*(?:pagina[cç][aã]o|autentica[cç][aã]o)/i,
    /matriz/i,
  ]) {
    assert.match(cohesiveContract, expectation);
  }

  const stateMachine = YAML.parse(readFileSync(resolve(fixtureRoot, "project-013", "openapi.yaml"), "utf8"))[
    "x-state-machine"
  ];
  assert.equal(stateMachine.initialState, "PENDING");
  assert.deepEqual(stateMachine.terminalStates, ["FINISHED", "CANCELLED"]);
  assert.deepEqual(
    stateMachine.transitions.map(({ operation, from, to }) => ({ operation, from, to })),
    [
      { operation: "POST /jobs/{id}/start", from: ["PENDING"], to: "RUNNING" },
      { operation: "POST /jobs/{id}/finish", from: ["RUNNING"], to: "FINISHED" },
      { operation: "POST /jobs/{id}/cancel", from: ["PENDING", "RUNNING"], to: "CANCELLED" },
    ],
  );
  assert.deepEqual(stateMachine.invalidTransition, {
    status: 409,
    code: "INVALID_TRANSITION",
    preservesCurrentState: true,
  });

  const context = readJson(resolve(fixtureRoot, "project-014", "suite-context.json"));
  assert.equal(context.observedDurationMs, 18000);
  assert.equal(context.ciDistributesWholeSpecs, true);
  assert.equal(context.operations.length, 5);
  assert.deepEqual(context.confirmedConditionalCapabilities, []);
  assert.deepEqual(Object.keys(context.sharedCharacteristics).sort(), ["cleanup", "executionPolicy", "oracle", "setup"]);
});

test("baseline do ciclo de vida preserva estado compartilhado e falhas corrigíveis", () => {
  const project = resolve(fixtureRoot, "project-013");
  const checker = resolve(skillRoot, "scripts", "qa-check.mjs");
  const source = readFileSync(resolve(project, "cypress", "e2e", "jobs.cy.js"), "utf8");

  assert.match(source, /\blet\s+jobId\b/);
  assert.match(source, /\bbefore\s*\(/);
  assert.ok((source.match(/\bcy\.request\s*\(/g) ?? []).length >= 4);

  const result = spawnSync(
    process.execPath,
    [checker, "--root", project, "--dir", "cypress/e2e", "--json"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  const codes = new Set(report.violations.map((item) => item.code));
  for (const code of [
    "CONTRACT_JSDOC_MISSING",
    "DIRECT_CY_REQUEST",
    "CATALOG_TAG_MISSING",
    "CATALOG_CATEGORY_NOT_EVALUATED",
  ]) {
    assert.equal(codes.has(code), true, `project-013 deveria expor ${code}`);
  }
});

test("baseline da refatoração positiva expõe falhas determinísticas corrigíveis", () => {
  const project = resolve(fixtureRoot, "project-011");
  const checker = resolve(skillRoot, "scripts", "qa-check.mjs");
  const result = spawnSync(
    process.execPath,
    [checker, "--root", project, "--dir", "cypress/e2e", "--json"],
    { encoding: "utf8", windowsHide: true },
  );

  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.valid, false);
  const codes = new Set(report.violations.map((item) => item.code));
  for (const code of [
    "CONTRACT_JSDOC_MISSING",
    "DIRECT_CY_REQUEST",
    "CATALOG_TAG_MISSING",
    "CATALOG_CATEGORY_NOT_EVALUATED",
  ]) {
    assert.equal(codes.has(code), true, `baseline deveria expor ${code}`);
  }
});

test("trigger evals cobrem exclusões e casos positivos de fronteira", () => {
  const manifest = readJson(resolve(evalRoot, "trigger-evals.json"));
  validateSchema(triggerSchema, manifest, "evals/trigger-evals.json");

  const ids = manifest.trigger_evals.map((item) => item.id);
  const prompts = manifest.trigger_evals.map((item) => item.prompt);
  assert.equal(new Set(ids).size, ids.length, "IDs de trigger devem ser únicos");
  assert.equal(new Set(prompts).size, prompts.length, "prompts de trigger devem ser únicos");

  const positives = manifest.trigger_evals.filter((item) => item.should_trigger);
  const negatives = manifest.trigger_evals.filter((item) => !item.should_trigger);
  assert.ok(positives.length >= 4, "faltam casos positivos de fronteira");
  assert.ok(negatives.length >= 4, "faltam casos negativos de fronteira");

  const negativeCategories = new Set(negatives.map((item) => item.category));
  for (const category of [
    "carga-performance",
    "interface-usuario",
    "automacao-nao-cypress",
    "pergunta-generica",
    "fuzz-property-based",
  ]) {
    assert.equal(negativeCategories.has(category), true, `categoria negativa ausente: ${category}`);
  }

  const positiveCategories = new Set(positives.map((item) => item.category));
  for (const category of [
    "revisao-api-cypress",
    "analise-report",
    "preparacao-projeto",
    "refatoracao-api-cypress",
  ]) {
    assert.equal(positiveCategories.has(category), true, `categoria positiva ausente: ${category}`);
  }
});
