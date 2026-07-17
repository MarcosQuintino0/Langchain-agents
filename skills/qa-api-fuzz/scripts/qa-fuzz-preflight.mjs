#!/usr/bin/env node
/* global console, process */

import path from "node:path";
import { parseArgs, parseEnvHeaders, parseHeaderArgs, toPosix, writeJson } from "./lib/common.mjs";
import { loadProfile, resolveBaseUrl, stateRelativePath } from "./lib/profile-contract.mjs";
import { inspectProfile } from "./lib/preflight.mjs";

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "allowUnsafeEnvironment"],
    arrays: ["header"],
    positionals: ["api"],
  });
  if (args.help) {
    console.log("node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-preflight.mjs --api <api>");
    return;
  }
  const projectRoot = process.cwd();
  const loaded = await loadProfile({ projectRoot, api: args.api, profilePath: args.profile });
  const headers = { ...parseEnvHeaders(), ...parseHeaderArgs(args.header || []) };
  const baseUrl = resolveBaseUrl(loaded.profile, args.baseUrl || "");
  const result = await inspectProfile(loaded.profile, {
    projectRoot,
    mode: args.mode || "smoke",
    headers,
    network: true,
    allowUnsafeEnvironment: args.allowUnsafeEnvironment,
  });
  if (!baseUrl)
    result.findings.push({
      severity: "error",
      code: "missing-base-url",
      message: "Configure --base-url ou QA_FUZZ_BASE_URL.",
    });
  result.errors = result.findings.filter((item) => item.severity === "error");
  result.warnings = result.findings.filter((item) => item.severity === "warning");
  result.valid = result.errors.length === 0;
  const output = path.resolve(
    projectRoot,
    stateRelativePath("preflight", loaded.profile.api, "preflight.json"),
  );
  await writeJson(output, {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    api: loaded.profile.api,
    profile: loaded.relativePath,
    mode: args.mode || "smoke",
    environment: loaded.profile.target?.environment,
    summary: { errors: result.errors.length, warnings: result.warnings.length },
    findings: result.findings,
  });
  console.log(`Preflight ${result.valid ? "aprovado" : "reprovado"}: ${loaded.profile.api}.`);
  for (const item of result.findings)
    console.log(`${item.severity.toUpperCase()} ${item.code}: ${item.message}`);
  console.log(`Relatorio: ${toPosix(path.relative(projectRoot, output))}`);
  if (!result.valid) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Erro no preflight: ${error.message}`);
  process.exitCode = 1;
});
