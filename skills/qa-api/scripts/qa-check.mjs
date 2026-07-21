#!/usr/bin/env node

import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { analyzeSuite, resolveInside } from "./qa-core.mjs";

export function usage() {
  return `Uso:
  node .agents/skills/qa-api/scripts/qa-check.mjs --api users
  node .agents/skills/qa-api/scripts/qa-check.mjs --dir cypress/e2e/apis/users
  node .agents/skills/qa-api/scripts/qa-check.mjs --dir cypress/e2e/apis/users --json

Opções:
  --api <nome>       Verifica cypress/e2e/apis/<nome>.
  --dir <pasta>      Verifica uma pasta específica de specs.
  --root <pasta>     Raiz do projeto consumidor. Padrão: diretório atual.
  --catalog <arquivo> Catálogo alternativo para validação/testes.
  --json             Emite somente JSON determinístico em stdout.
  --help, -h         Exibe esta ajuda.

Saída:
  0  nenhuma violação
  1  uma ou mais violações de qualidade
  2  erro de uso, configuração ou leitura`;
}

export function parseArgs(argv) {
  const args = { json: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--help", "-h"].includes(arg)) {
      args.help = true;
    } else if (arg === "--json") {
      args.json = true;
    } else if (["--api", "--dir", "--root", "--catalog"].includes(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Informe um valor para ${arg}.`);
      args[arg.slice(2)] = value;
      index += 1;
    } else {
      throw new Error(`Opção desconhecida: ${arg}`);
    }
  }
  if (args.api && args.dir) throw new Error("Use apenas uma das opções --api ou --dir.");
  return args;
}

function printWarnings(warnings, stdout) {
  for (const item of warnings) {
    const location = item.file ? `${item.file}:${item.line}` : "configuração";
    stdout(`[${item.severity}][${item.code}] ${location} - ${item.message}`);
  }
}

export function printHuman(result, stdout = console.log) {
  if (result.valid) {
    stdout(
      `QA API check: OK (${result.summary.specs} specs, ${result.summary.tests} testes, ${result.summary.contracts} contratos, ${result.summary.warnings} alertas informativos).`,
    );
    printWarnings(result.warnings, stdout);
    return;
  }
  stdout(`QA API check: ${result.summary.violations} violação(ões).`);
  for (const item of result.violations) {
    const location = item.file ? `${item.file}:${item.line}` : "configuração";
    stdout(`[${item.code}] ${location} — ${item.message}`);
  }
  printWarnings(result.warnings, stdout);
}

export async function run(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    (options.stdout ?? console.log)(usage());
    return 0;
  }
  if (!args.api && !args.dir) throw new Error("Informe --api <nome> ou --dir <pasta>.");
  const projectRoot = path.resolve(options.cwd ?? process.cwd(), args.root ?? ".");
  const sourceDir = args.dir
    ? resolveInside(projectRoot, args.dir, "Pasta de specs")
    : resolveInside(projectRoot, path.join("cypress", "e2e", "apis", args.api), "Pasta de specs");
  const result = await analyzeSuite({ projectRoot, sourceDir, catalogPath: args.catalog });
  if (args.json) (options.stdout ?? console.log)(JSON.stringify(result, null, 2));
  else printHuman(result, options.stdout ?? console.log);
  return result.valid ? 0 : 1;
}

export const main = run;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  run()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch((error) => {
      console.error(`Erro no qa-check: ${error.message}`);
      process.exitCode = 2;
    });
}
