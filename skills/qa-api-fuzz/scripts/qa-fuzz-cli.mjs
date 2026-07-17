#!/usr/bin/env node
/* global console, process */

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

function usage() {
  return `
Uso diario:
  npm run qa:fuzz -- <api>
  npm run qa:fuzz -- <api> full
  npm run qa:fuzz -- <api> replay F001

Opcoes frequentes:
  plan                         Mostra o plano sem acessar a rede.
  full                         Executa casos diretos e workflows stateful.
  replay <finding>             Reproduz um finding do ultimo report da API.
  unsafe                       Autoriza explicitamente ambiente unknown/shared/production.

As opcoes avancadas de seed, timeout, headers e fail-on sao encaminhadas ao motor.
`.trim();
}

function valueAfter(args, name) {
  const index = args.indexOf(name);
  if (index >= 0) return args[index + 1];
  const inline = args.find((item) => item.startsWith(`${name}=`));
  return inline ? inline.slice(name.length + 1) : "";
}

function withoutOption(args, name) {
  const output = [];
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index];
    if (item === name) {
      index += 1;
      continue;
    }
    if (item.startsWith(`${name}=`)) continue;
    output.push(item);
  }
  return output;
}

function run(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

const args = process.argv.slice(2);
const positionals = args.filter((item) => !item.startsWith("-"));
if (args.includes("--help") || args.includes("-h") || positionals[0] === "help") {
  console.log(usage());
} else {
  const api = positionals[0];
  if (!api) throw new Error(`Informe o nome da API.\n\n${usage()}`);
  const scriptRoot = path.dirname(fileURLToPath(import.meta.url));
  const replayIndex = positionals.indexOf("replay");
  const wantsFull = positionals.includes("full");
  const wantsPlan = positionals.includes("plan");
  const replay = replayIndex >= 0 ? positionals[replayIndex + 1] : valueAfter(args, "--replay");
  if (replay) {
    const report =
      valueAfter(args, "--report") ||
      path.join(".agents", "state", "qa-api-fuzz", "reports", api, "fuzz-report.json");
    let forwarded = withoutOption(args, "--replay");
    forwarded = withoutOption(forwarded, "--report").filter(
      (item) => ![api, "replay", replay, "full", "plan"].includes(item),
    );
    forwarded = forwarded.map((item) => (item === "unsafe" ? "--allow-unsafe-environment" : item));
    run(path.join(scriptRoot, "qa-fuzz-replay.mjs"), [report, replay, ...forwarded]);
  } else {
    const forwarded = args
      .filter((item) => !["full", "plan"].includes(item))
      .map((item) => {
        if (item === "unsafe") return "--allow-unsafe-environment";
        if (item === "--plan") return "--dry-run";
        return item;
      });
    if (wantsFull) forwarded.push("--full");
    if (wantsPlan) forwarded.push("--dry-run");
    run(path.join(scriptRoot, "qa-fuzz.mjs"), forwarded);
  }
}
