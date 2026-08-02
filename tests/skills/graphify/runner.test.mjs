import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const RUNNER = path.join(REPOSITORY_ROOT, "skills", "graphify", "tools", "graphify-runner.mjs");
const FONTE_RUNNER = fs.readFileSync(RUNNER, "utf8");

function rodarRunner(args) {
  return spawnSync(process.execPath, [RUNNER, ...args], { encoding: "utf8", windowsHide: true });
}

test("o runner não executa mais o Graphify para gerar grafo", () => {
  // `graphify .` sem `extract`, sem `--out` e sem a lista de --exclude do qa-reindex
  // escrevia graphify-out/ dentro do backend e quebrava em repositório com README.
  assert.ok(
    !/run\(\s*manifest\.command\s*,\s*\[\s*"\."\s*\]/.test(FONTE_RUNNER),
    "O runner voltou a executar `graphify .`; gerar o grafo é responsabilidade do qa-reindex.",
  );
  assert.ok(
    !/"extract"/.test(FONTE_RUNNER),
    "O runner não deve reimplementar a extração: existe uma única implementação, em qa-reindex.mjs.",
  );
});

test("--backend redireciona para o qa-reindex em vez de gerar o grafo", () => {
  const resultado = rodarRunner(["--backend", "../backend"]);
  const saida = `${resultado.stdout ?? ""}${resultado.stderr ?? ""}`;

  assert.equal(resultado.status, 1, "passar --backend ao runner deve falhar");
  assert.match(saida, /qa-reindex\.mjs --backend/, "a mensagem deve apontar o comando correto");
  assert.match(saida, /\.\.\/backend/, "a mensagem deve preservar o caminho informado");
});

test("sem argumento o runner mostra o uso e falha", () => {
  const resultado = rodarRunner([]);
  const saida = `${resultado.stdout ?? ""}${resultado.stderr ?? ""}`;

  assert.equal(resultado.status, 1);
  assert.match(saida, /--check/);
});

test("a checagem de versão respeita commandArgs e oferece as três formas de instalação", () => {
  assert.match(
    FONTE_RUNNER,
    /manifest\.commandArgs \?\? \[\]/,
    "o runner deve honrar commandArgs, como o qa-reindex faz — um contrato, duas implementações divergentes já causaram defeito",
  );
  for (const gerenciador of ["uv", "pipx", "pip"]) {
    assert.match(
      FONTE_RUNNER,
      new RegExp(`install\\?\\.${gerenciador}`),
      `a instrução de instalação deve incluir install.${gerenciador}`,
    );
  }
});
