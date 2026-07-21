import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import YAML from "yaml";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = resolve(repoRoot, "skills", "qa-api");
const read = (path) => readFileSync(join(skillRoot, path), "utf8");

function filesUnder(directory) {
  const root = join(skillRoot, directory);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory()
      ? filesUnder(relative(skillRoot, path))
      : [relative(skillRoot, path).replaceAll("\\", "/")];
  });
}

test("SKILL.md mantém metadata mínima e roteia todas as referências diretamente", () => {
  const content = read("SKILL.md");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  assert.ok(match, "frontmatter YAML ausente");
  const frontmatter = YAML.parse(match[1]);

  assert.deepEqual(Object.keys(frontmatter).sort(), ["description", "name"]);
  assert.equal(frontmatter.name, "qa-api");
  assert.match(frontmatter.description, /qa-api-fuzz/);
  assert.ok(content.split(/\r?\n/).length < 500, "SKILL.md excede 500 linhas");
  assert.match(content, /\.agents\/context\/qa-api\.md/);
  assert.match(content, /se não existir, continuar normalmente/i);
  assert.match(content, /não escolher silenciosamente/i);

  const referenceFiles = filesUnder("references").filter((path) => path.endsWith(".md"));
  assert.ok(referenceFiles.length > 0);
  for (const path of referenceFiles) {
    assert.match(content, new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `${path} não é ligado diretamente`);
    const lines = read(path).split(/\r?\n/);
    if (lines.length > 100) {
      assert.match(read(path), /## (Sumário|Conteúdo)/, `${path} precisa de sumário`);
    }
  }
});

test("estrutura da skill não reintroduz documentação, testes ou padrões legados", () => {
  for (const path of ["README.md", "mkdocs.yml", "docs", "pattern", "templates", "tests"]) {
    assert.equal(existsSync(join(skillRoot, path)), false, `${path} deve ficar fora da skill`);
  }

  const agentFiles = filesUnder("agents");
  assert.deepEqual(agentFiles, ["agents/openai.yaml"]);
  const metadata = YAML.parse(read("agents/openai.yaml"));
  assert.equal(metadata.interface.display_name, "QA API");
  assert.match(metadata.interface.default_prompt, /\$qa-api/);

  const compatibilityFiles = filesUnder("tools").sort();
  assert.deepEqual(compatibilityFiles, ["tools/qa-reindex.mjs", "tools/qa-report.mjs"]);
  assert.match(read("tools/qa-reindex.mjs"), /\.\.\/scripts\/qa-reindex\.mjs/);
  assert.match(read("tools/qa-report.mjs"), /\.\.\/scripts\/qa-report\.mjs/);
});

test("catálogo possui schema, itens únicos e vocabulário válido", () => {
  const catalog = JSON.parse(read("assets/catalogo-testes.json"));
  JSON.parse(read("assets/catalogo-testes.schema.json"));
  assert.equal(catalog.$schema, "./catalogo-testes.schema.json");
  assert.equal(catalog.version, 1);
  assert.equal(catalog.items.length, 18);
  assert.equal(catalog.incorporatedChecks.length, 6);
  assert.equal(catalog.topologies.length, 6);

  const tags = new Set();
  const constants = new Set();
  for (const item of catalog.items) {
    assert.match(item.tag, /^@[a-z0-9-]+$/);
    assert.match(item.constant, /^CatalogoTags\.[A-Z0-9_]+$/);
    assert.ok(item.label.trim().length > 0);
    assert.ok(item.appliesWhen.trim().length > 0);
    assert.ok(item.coverage.trim().length > 0);
    assert.ok(item.oracleTypes.length > 0);
    assert.equal(tags.has(item.tag), false, `tag duplicada: ${item.tag}`);
    assert.equal(constants.has(item.constant), false, `constante duplicada: ${item.constant}`);
    tags.add(item.tag);
    constants.add(item.constant);
  }
});

test("assets são arquivos reais com JSON e JavaScript sintaticamente válidos", () => {
  const assets = filesUnder("assets/cypress-base");
  assert.ok(assets.some((path) => path.endsWith("template-manifest.json")));
  assert.equal(assets.some((path) => path.endsWith(".md")), false, "assets copiáveis não devem ser Markdown");

  for (const path of assets) {
    if (path.endsWith(".json")) JSON.parse(read(path));
    if (path.endsWith(".js")) {
      const result = spawnSync(process.execPath, ["--check", join(skillRoot, path)], { encoding: "utf8" });
      assert.equal(result.status, 0, `${path}: ${result.stderr}`);
    }
  }
});
