#!/usr/bin/env node
/* global console, process */

import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import {
  exists,
  parseArgs,
  readJson,
  resolveInside,
  toPosix,
  writeJson,
  writeText,
} from "./lib/common.mjs";
import { canonicalProfileRelativePath, stateRelativePath } from "./lib/profile-contract.mjs";
import {
  attachKnownArtifacts,
  buildProfileFromQaApi,
  emptyProfile,
  normalizeOpenApiDocument,
} from "./lib/profile-utils.mjs";

function usage() {
  return `
Uso:
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api users --from qa-api
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api users --openapi openapi.yaml
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api users --from empty

Opcoes:
  --api <nome>          Nome da API. Obrigatorio.
  --from <auto|openapi|qa-api|empty>
  --openapi <arquivo>   OpenAPI JSON ou YAML.
  --swagger <arquivo>   Alias para contrato Swagger/OpenAPI.
  --base-url <url>      Usado no runtime; so localhost e versionado no profile.
  --environment <tipo> unknown|local|dev|qa|shared|production.
  --out <arquivo>       Sobrescreve o caminho canonico.
  --force               Permite substituir profile existente.
  --help                Exibe ajuda.
`.trim();
}

async function readContract(filePath) {
  if (/\.json$/i.test(filePath)) return readJson(filePath);
  if (/\.ya?ml$/i.test(filePath)) return YAML.parse(await fs.readFile(filePath, "utf8"));
  throw new Error("Contrato deve ser JSON, YAML ou YML.");
}

function markdownProfile(profile) {
  const lines = [
    `# QA API Fuzz Profile - ${profile.api}`,
    "",
    `Version: ${profile.profileVersion}`,
    `Review: ${profile.review?.status || "unknown"}`,
    `Source: ${profile.source?.type || "unknown"}`,
    `Environment: ${profile.target?.environment || "unknown"}`,
    `Operations: ${profile.operations.length}`,
    `Gaps: ${(profile.gaps || []).length}`,
    "",
    "## Operations",
    "",
  ];
  for (const operation of profile.operations) {
    lines.push(`### ${operation.id}`, "");
    lines.push(`- Endpoint: ${operation.method} ${operation.path}`);
    lines.push(`- Confidence: ${operation.confidence}`);
    lines.push(`- Effect: ${operation.effects?.kind || "unknown"}`);
    lines.push(`- Request schema: ${operation.request?.schema ? "yes" : "no"}`);
    lines.push(
      `- Cleanup: ${operation.effects?.cleanup?.operationId || operation.effects?.cleanup?.legacyRequest?.path || "not configured"}`,
    );
    lines.push("");
  }
  if (profile.gaps?.length) {
    lines.push("## AI gaps", "");
    for (const gap of profile.gaps) lines.push(`- ${gap.code}: ${gap.message}`);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "force"],
    positionals: ["api"],
  });
  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.api) throw new Error("Informe --api <nome>.");
  const projectRoot = process.cwd();
  const outputPath = args.out
    ? resolveInside(projectRoot, args.out)
    : resolveInside(projectRoot, canonicalProfileRelativePath(args.api));
  if ((await exists(outputPath)) && !args.force) {
    throw new Error(
      `Profile ja existe: ${toPosix(path.relative(projectRoot, outputPath))}. Use --force somente para substituicao intencional.`,
    );
  }

  const sourceMode = args.from || "auto";
  const contractInput = args.openapi || args.swagger;
  const environment = args.environment || "unknown";
  let profile;
  if (contractInput || sourceMode === "openapi") {
    if (!contractInput) throw new Error("--from openapi exige --openapi <arquivo>.");
    const contractPath = resolveInside(projectRoot, contractInput);
    profile = normalizeOpenApiDocument(await readContract(contractPath), {
      api: args.api,
      baseUrl: args.baseUrl || "",
      environment,
      sourcePath: toPosix(path.relative(projectRoot, contractPath)),
    });
  } else if (sourceMode === "empty") {
    profile = emptyProfile({
      api: args.api,
      baseUrl: args.baseUrl || "",
      environment,
      source: { type: "empty", inputs: [] },
    });
    profile.gaps = [
      {
        code: "ai-discovery-required",
        message: "IA deve descobrir contrato com qa-api, Graphify e backend real.",
      },
    ];
  } else if (["auto", "qa-api"].includes(sourceMode)) {
    profile = await buildProfileFromQaApi({
      projectRoot,
      api: args.api,
      baseUrl: args.baseUrl || "",
      environment,
    });
  } else {
    throw new Error(`--from invalido: ${sourceMode}.`);
  }

  await attachKnownArtifacts({ projectRoot, profile });
  await writeJson(outputPath, profile);
  const summaryPath = resolveInside(
    projectRoot,
    stateRelativePath("profiles", `${args.api}.profile.md`),
  );
  await writeText(summaryPath, markdownProfile(profile));
  console.log("QA fuzz profile 1.0 gerado.");
  console.log(`Profile canonico: ${toPosix(path.relative(projectRoot, outputPath))}`);
  console.log(`Resumo: ${toPosix(path.relative(projectRoot, summaryPath))}`);
  console.log(`Operacoes: ${profile.operations.length}`);
  if (args.baseUrl && !profile.target.baseUrl)
    console.log("Base URL externa nao foi versionada; configure QA_FUZZ_BASE_URL no runtime.");
}

main().catch((error) => {
  console.error(`Erro ao gerar profile: ${error.message}`);
  process.exitCode = 1;
});
