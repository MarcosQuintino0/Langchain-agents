#!/usr/bin/env node
/* global console, process */

import path from "node:path";
import {
  parseArgs,
  parseEnvHeaders,
  parseHeaderArgs,
  toPosix,
  writeJson,
  writeText,
} from "./lib/common.mjs";
import { loadProfile, stateRelativePath } from "./lib/profile-contract.mjs";
import { inspectProfile } from "./lib/preflight.mjs";

function usage() {
  return `
Uso:
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-lint.mjs --api users
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-lint.mjs --api users --mode full --strict

Opcoes:
  --api <nome>       Usa o profile canonico versionado.
  --profile <file>   Caminho alternativo.
  --mode <modo>      smoke ou full. deep/stateful sao legados. Padrao: smoke.
  --header "K: V"   Header apenas para validar pre-requisitos. Pode repetir.
  --out <dir>        Pasta de saida.
  --strict           Exit code 1 tambem para warnings.
  --help             Exibe ajuda.
`.trim();
}

function markdownReport(report) {
  const lines = [
    `# QA API Fuzz Profile Lint - ${report.api}`,
    "",
    `Profile: ${report.profile}`,
    `Mode: ${report.mode}`,
    `Errors: ${report.summary.errors}`,
    `Warnings: ${report.summary.warnings}`,
    "",
    "## Findings",
    "",
  ];
  if (!report.findings.length) lines.push("Nenhum problema encontrado.", "");
  for (const item of report.findings) {
    lines.push(
      `- ${item.severity.toUpperCase()} ${item.code}: ${item.message}${item.target ? ` (${item.target})` : ""}`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "strict"],
    arrays: ["header"],
    positionals: ["api"],
  });
  if (args.help) {
    console.log(usage());
    return;
  }
  const projectRoot = process.cwd();
  const loaded = await loadProfile({ projectRoot, api: args.api, profilePath: args.profile });
  const mode = args.mode || "smoke";
  const headers = { ...parseEnvHeaders(), ...parseHeaderArgs(args.header || []) };
  const inspected = await inspectProfile(loaded.profile, {
    projectRoot,
    mode,
    headers,
    network: false,
  });
  const outDir = args.out
    ? path.resolve(projectRoot, args.out)
    : path.resolve(projectRoot, stateRelativePath("profile-lint", loaded.profile.api));
  const report = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    api: loaded.profile.api,
    profile: loaded.relativePath,
    migratedInMemory: loaded.migrated,
    mode,
    summary: {
      errors: inspected.errors.length,
      warnings: inspected.warnings.length,
      findings: inspected.findings.length,
    },
    findings: inspected.findings,
  };
  await writeJson(path.join(outDir, "profile-lint.json"), report);
  await writeText(path.join(outDir, "profile-lint.md"), markdownReport(report));
  console.log(`Profile lint concluido para ${report.api}.`);
  console.log(`Erros: ${report.summary.errors}`);
  console.log(`Warnings: ${report.summary.warnings}`);
  console.log(
    `Relatorio: ${toPosix(path.relative(projectRoot, path.join(outDir, "profile-lint.md")))}`,
  );
  if (report.summary.errors || (args.strict && report.summary.warnings)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Erro no profile lint: ${error.message}`);
  process.exitCode = 1;
});
