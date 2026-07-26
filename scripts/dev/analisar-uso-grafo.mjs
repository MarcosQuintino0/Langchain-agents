#!/usr/bin/env node

// Mede se o agente REALMENTE consultou o grafo, ou se apenas validou o lock e foi de grep.
// Uso: node analisar-uso-grafo.mjs <dirSubagents> <rotulo>=<agentId> [...]

import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...pares] = process.argv.slice(2);
if (!dir || pares.length === 0) {
  process.stderr.write("Uso: node analisar-uso-grafo.mjs <dirSubagents> <rotulo>=<agentId> [...]\n");
  process.exit(2);
}

const linhasDe = (caminho) => readFileSync(caminho, "utf8").split(/\r?\n/).filter(Boolean);

const resultados = [];
for (const par of pares) {
  const [rotulo, id] = par.split("=");
  const uso = { rotulo, query: 0, leuGraphJson: 0, rodouCheck: 0, grepBackend: 0, buscas: 0 };
  for (const linha of linhasDe(join(dir, `agent-${id}.jsonl`))) {
    let evento;
    try {
      evento = JSON.parse(linha);
    } catch {
      continue;
    }
    const mensagem = evento?.message ?? evento;
    if (mensagem?.role !== "assistant") continue;
    for (const parte of Array.isArray(mensagem.content) ? mensagem.content : []) {
      if (parte?.type !== "tool_use") continue;
      const entrada = parte.input ?? {};
      const comando = String(entrada.command ?? "");
      const alvo = String(entrada.file_path ?? entrada.path ?? "").replaceAll("\\", "/");

      if (/\bgraphify\s+(query|path|explain)\b/.test(comando)) uso.query += 1;
      if (/qa-?reindex|qa:reindex/.test(comando)) uso.rodouCheck += 1;
      if (/graph\.json/.test(alvo)) uso.leuGraphJson += 1;
      if (parte.name === "Grep" || parte.name === "Glob") uso.buscas += 1;
      else if (/\b(grep|rg|findstr|find |ls |dir )\b/i.test(comando)) {
        uso.buscas += 1;
        // Varredura no backend e o padrao caro que a consulta ao grafo deveria substituir.
        if (/automacao-crm[\\/]backend|\.\.[\\/]backend/i.test(comando)) uso.grepBackend += 1;
      }
    }
  }
  resultados.push(uso);
}

process.stdout.write("=== O grafo foi consultado? ===\n");
process.stdout.write(
  `${"rodada".padEnd(9)}${"graphify query".padStart(16)}${"leu graph.json".padStart(16)}${"rodou check".padStart(13)}${"buscas".padStart(9)}${"grep no backend".padStart(17)}\n`,
);
for (const r of resultados) {
  process.stdout.write(
    r.rotulo.padEnd(9) +
      String(r.query).padStart(16) +
      String(r.leuGraphJson).padStart(16) +
      String(r.rodouCheck).padStart(13) +
      String(r.buscas).padStart(9) +
      String(r.grepBackend).padStart(17) +
      "\n",
  );
}

const media = (lista, campo) => lista.reduce((total, item) => total + item[campo], 0) / lista.length;
const grupos = new Map();
for (const r of resultados) {
  const braco = r.rotulo[0];
  if (!grupos.has(braco)) grupos.set(braco, []);
  grupos.get(braco).push(r);
}
process.stdout.write("\n=== Média por braço ===\n");
for (const [braco, lista] of grupos) {
  process.stdout.write(
    `${braco}: query=${media(lista, "query").toFixed(1)}  buscas=${media(lista, "buscas").toFixed(1)}  grepBackend=${media(lista, "grepBackend").toFixed(1)}\n`,
  );
}
