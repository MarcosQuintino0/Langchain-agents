#!/usr/bin/env node
/* global console, process */

import fs from "node:fs/promises";
import path from "node:path";
import { exists, parseArgs, readJson, resolveInside, toPosix, writeJson } from "./lib/common.mjs";
import {
  canonicalProfileRelativePath,
  legacyProfileRelativePath,
  migrateProfile,
  validateProfileSchema,
} from "./lib/profile-contract.mjs";

async function migrateOne({ projectRoot, input, output, force }) {
  if (!(await exists(input)))
    throw new Error(
      `Profile de origem nao encontrado: ${toPosix(path.relative(projectRoot, input))}.`,
    );
  if ((await exists(output)) && !force)
    throw new Error(
      `Destino ja existe: ${toPosix(path.relative(projectRoot, output))}. Use --force.`,
    );
  const migrated = migrateProfile(await readJson(input), { forWrite: true });
  const validation = await validateProfileSchema(migrated, projectRoot);
  if (!validation.valid) {
    throw new Error(
      `Migracao produziu profile invalido: ${validation.errors.map((item) => `${item.path} ${item.message}`).join("; ")}`,
    );
  }
  await writeJson(output, migrated);
  console.log(
    `Migrado: ${toPosix(path.relative(projectRoot, input))} -> ${toPosix(path.relative(projectRoot, output))}`,
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "all", "force"],
    positionals: ["api"],
  });
  if (args.help) {
    console.log(
      "node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-migrate.mjs --api <api>\nnode .agents/skills/qa-api-fuzz/scripts/qa-fuzz-migrate.mjs --all --force",
    );
    return;
  }
  const projectRoot = process.cwd();
  if (args.all) {
    const legacyDir = resolveInside(
      projectRoot,
      path.dirname(legacyProfileRelativePath("placeholder")),
    );
    const entries = (await exists(legacyDir)) ? await fs.readdir(legacyDir) : [];
    const profiles = entries.filter((name) => name.endsWith(".profile.json"));
    if (!profiles.length) throw new Error("Nenhum profile 0.1 encontrado para migrar.");
    for (const name of profiles) {
      const api = name.replace(/\.profile\.json$/, "");
      await migrateOne({
        projectRoot,
        input: path.join(legacyDir, name),
        output: resolveInside(projectRoot, canonicalProfileRelativePath(api)),
        force: args.force,
      });
    }
    return;
  }
  if (!args.api && !args.profile) throw new Error("Informe --api, --profile ou --all.");
  const input = args.profile
    ? resolveInside(projectRoot, args.profile)
    : resolveInside(projectRoot, legacyProfileRelativePath(args.api));
  const raw = await readJson(input);
  const output = args.out
    ? resolveInside(projectRoot, args.out)
    : resolveInside(projectRoot, canonicalProfileRelativePath(args.api || raw.api));
  await migrateOne({ projectRoot, input, output, force: args.force });
}

main().catch((error) => {
  console.error(`Erro na migracao de profile: ${error.message}`);
  process.exitCode = 1;
});
