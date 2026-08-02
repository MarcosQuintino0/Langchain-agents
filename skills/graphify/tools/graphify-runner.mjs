#!/usr/bin/env node

import { spawnSync } from "child_process";
import fs from "fs";
import path from "path";
import process from "process";
import { fileURLToPath } from "url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const manifestPath = path.resolve(scriptDir, "..", "manifest.json");

function fail(message, details = "") {
  console.error(message);
  if (details) {
    console.error(details);
  }
  process.exit(1);
}

function readManifest() {
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

function run(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
}

function commandText(result) {
  const stdout = String(result.stdout || "").trim();
  const stderr = String(result.stderr || "").trim();
  return [stdout, stderr].filter(Boolean).join("\n");
}

function extractVersion(output) {
  const match = String(output || "").match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
  return match ? match[0] : null;
}

const REINDEX_CLI = "node .agents/skills/qa-api/scripts/qa-reindex.mjs";

function printHelp() {
  console.log(`Uso:
  node .agents/skills/graphify/tools/graphify-runner.mjs --check

Valida que o Graphify instalado é a versão travada em graphify/manifest.json.

Gerar o grafo é responsabilidade do qa-reindex, não deste runner:

  ${REINDEX_CLI} --backend <CAMINHO-DO-BACKEND>
  ${REINDEX_CLI} --check`);
}

function instrucoesDeInstalacao(manifest) {
  return [manifest.install?.uv, manifest.install?.pipx, manifest.install?.pip].filter(Boolean).join("\nou\n");
}

function checkGraphify(manifest) {
  const result = run(manifest.command, [...(manifest.commandArgs ?? []), "--version"], process.cwd());

  if (result.error || result.status !== 0) {
    fail(`Graphify não encontrado.

Instale a versão travada:

${instrucoesDeInstalacao(manifest)}

Depois valide:

${manifest.command} --version`);
  }

  const rawVersion = commandText(result);
  const actualVersion = extractVersion(rawVersion);

  if (actualVersion !== manifest.version) {
    fail(`Versão do Graphify incompatível.

Versão esperada: ${manifest.version}
Versão encontrada: ${actualVersion || rawVersion}

Instale a versão travada:

${instrucoesDeInstalacao(manifest)}`);
  }

  return rawVersion;
}

function parseArgs(argv) {
  const args = { check: false, help: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    // O runner já executou `graphify .` aqui: sem o subcomando extract, sem --out
    // e sem a lista de exclusões do qa-reindex. Isso escrevia graphify-out/ dentro
    // do backend (sujando a árvore que o reindex exige limpa) e quebrava em
    // qualquer repositório com README, por exigir extração semântica.
    if (arg === "--backend") {
      fail(`O runner não gera mais o grafo; ele só valida a versão instalada.

Use o qa-reindex, que exclui documentação da extração e escreve fora do backend:

  ${REINDEX_CLI} --backend ${argv[index + 1] || "<CAMINHO-DO-BACKEND>"}`);
    }

    if (arg === "--check") {
      args.check = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }

    fail(`Argumento desconhecido: ${arg}`);
  }

  return args;
}

const manifest = readManifest();
const args = parseArgs(process.argv.slice(2));

if (args.help) {
  printHelp();
  process.exit(0);
}

if (!args.check) {
  printHelp();
  process.exit(1);
}

const version = checkGraphify(manifest);
console.log(`Graphify OK: ${version}`);
