import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const SKILL_DIR = path.join(REPOSITORY_ROOT, "skills", "qa-api");
const ASSET_PACKAGE = path.join(SKILL_DIR, "assets", "cypress-api-base", "package.json");
const PREPARAR = path.join(SKILL_DIR, "references", "preparar-projeto.md");
const SKILL_MD = path.join(SKILL_DIR, "SKILL.md");

const PLACEHOLDER = "<CAMINHO-DO-BACKEND>";

function ler(arquivo) {
  return fs.readFileSync(arquivo, "utf8");
}

test("o asset declara os scripts de reindex", () => {
  const pacote = JSON.parse(ler(ASSET_PACKAGE));
  const scripts = pacote.scripts ?? {};

  assert.ok(scripts["qa:reindex:check"], "asset precisa de qa:reindex:check");
  assert.ok(scripts["qa:reindex"], "asset precisa de qa:reindex");

  assert.match(
    scripts["qa:reindex:check"],
    /qa-reindex\.mjs --check$/,
    "o check não leva caminho: qa-reindex recusa --backend junto de --check",
  );
});

test("o script de reindex usa placeholder explícito, nunca um caminho plausível", () => {
  const pacote = JSON.parse(ler(ASSET_PACKAGE));
  const comando = pacote.scripts["qa:reindex"];

  assert.ok(
    comando.includes(PLACEHOLDER),
    `qa:reindex deve trazer ${PLACEHOLDER}: um caminho plausível como ../backend pode existir e ` +
      "indexar o repositório errado, produzindo um grafo válido do projeto errado — falha silenciosa.",
  );
  assert.ok(
    !/--backend\s+\.\.[/\\]/.test(comando),
    "qa:reindex não deve chutar um caminho relativo para o backend",
  );
});

test("preparar-projeto manda preencher o placeholder e ignorar .agents/state", () => {
  const conteudo = ler(PREPARAR);

  assert.ok(conteudo.includes(PLACEHOLDER), "o bloco de scripts precisa mostrar o placeholder");
  assert.match(
    conteudo,
    /Substituir `<CAMINHO-DO-BACKEND>`/,
    "precisa instruir explicitamente a substituição antes do primeiro reindex",
  );
  assert.match(
    conteudo,
    /\.agents\/state\/[^\n]*\.gitignore|\.gitignore[^\n]*\.agents\/state\//,
    "assertStateStoragePolicy reprova se .agents/state/ não estiver ignorado, e o preparo precisa dizer isso",
  );
  assert.match(
    conteudo,
    /Não ignorar `\.agents\/config\/`/,
    "o registro de handlers é fonte de verdade e não pode ser ignorado junto com o estado",
  );
});

test("o SKILL.md usa a forma que funciona antes de existir script npm", () => {
  const conteudo = ler(SKILL_MD);

  assert.match(
    conteudo,
    /node <skill>\/scripts\/qa-reindex\.mjs --check/,
    "a forma direta funciona em qualquer projeto, inclusive antes do preparo",
  );

  const bareForms = conteudo.match(/`qa:reindex(:check)?( --check)?`/g) ?? [];
  assert.deepEqual(
    bareForms,
    [],
    `Forma nua encontrada (${bareForms.join(", ")}): não é npm nem node, e o agente improvisa. ` +
      "Use `npm run qa:reindex...` ou `node <skill>/scripts/qa-reindex.mjs ...`.",
  );
});
