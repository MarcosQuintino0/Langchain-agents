#!/usr/bin/env node

// Comparador determinista de gabaritos (_support/cobertura.json) — camada 1 do julgamento
// do experimento A/B. Nao opina sobre qualidade: conta o que da para contar sem interpretar.
//
// A pergunta que ele responde e uma so: o gabarito X cobre tudo que o gabarito Y cobre?
// O criterio de aceite do experimento e superconjunto — um alvo aplicavel a menos reprova.

import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

const CATS = Array.from({ length: 12 }, (_, i) => `CAT-${String(i + 1).padStart(2, "0")}`);

function carregar(caminho) {
  const dados = JSON.parse(readFileSync(caminho, "utf8"));
  const endpoints = new Map();
  let excecoes = 0;
  let pendentes = 0;
  let bloqueadas = 0;
  let comSchema = 0;
  const campos = new Set();

  for (const item of Array.isArray(dados.endpoints) ? dados.endpoints : []) {
    if (!item || typeof item.endpoint !== "string") continue;
    const chave = item.endpoint.trim().replace(/\s+/g, " ");
    const cats = new Set((item.cats ?? []).filter((c) => CATS.includes(c)));
    const naoAplica = new Map(Object.entries(item.naoAplica ?? {}));
    endpoints.set(chave, { cats, naoAplica });
    if (typeof item.schemaEntrada === "string" && item.schemaEntrada.trim() !== "") comSchema += 1;
    for (const [campo, valor] of Object.entries(item.campos ?? {})) {
      campos.add(`${chave}::${campo}`);
      const textos = typeof valor === "string" ? [valor] : Object.values(valor ?? {});
      for (const texto of textos) {
        excecoes += 1;
        if (/^\s*pendente/i.test(String(texto))) pendentes += 1;
        if (/^\s*bloqueada/i.test(String(texto))) bloqueadas += 1;
      }
    }
  }
  return {
    caminho,
    recurso: dados.recurso,
    profundidade: dados.profundidade ?? "completa",
    endpoints,
    campos,
    metricas: {
      endpoints: endpoints.size,
      catsDeclaradas: [...endpoints.values()].reduce((total, e) => total + e.cats.size, 0),
      naoAplica: [...endpoints.values()].reduce((total, e) => total + e.naoAplica.size, 0),
      camposComExcecao: campos.size,
      excecoes,
      pendentes,
      bloqueadas,
      endpointsComSchemaEntrada: comSchema,
    },
  };
}

// Alvos que `base` tem e `outro` nao tem. E a unica pergunta que decide o experimento.
function faltantes(base, outro) {
  const endpointsFaltando = [...base.endpoints.keys()].filter((e) => !outro.endpoints.has(e));
  const catsFaltando = [];
  for (const [endpoint, dados] of base.endpoints) {
    const par = outro.endpoints.get(endpoint);
    if (!par) continue;
    for (const cat of dados.cats) {
      // Uma categoria "declarada como testada" na base que virou "nao se aplica" no outro
      // e reducao de cobertura, mesmo com a contabilidade das 12 fechada nos dois.
      if (!par.cats.has(cat)) catsFaltando.push(`${endpoint} ${cat}`);
    }
  }
  const camposFaltando = [...base.campos].filter((c) => !outro.campos.has(c));
  return { endpointsFaltando, catsFaltando, camposFaltando };
}

// Rotulo da rodada: "_A1.json" -> A1; senao o segmento logo apos "wt" no caminho do worktree.
function rotulo(caminho) {
  const nome = basename(caminho, ".json");
  if (/^_?[A-Z]\d+$/.test(nome)) return nome.replace(/^_/, "");
  const partes = caminho.replaceAll("\\", "/").split("/");
  const indice = partes.lastIndexOf("wt");
  if (indice >= 0 && partes[indice + 1]) return partes[indice + 1];
  return basename(dirname(dirname(dirname(caminho)))) || caminho;
}

const caminhos = process.argv.slice(2);
if (caminhos.length < 2) {
  process.stderr.write("Uso: node comparar-gabaritos.mjs <cobertura.json> <cobertura.json> [...]\n");
  process.exit(2);
}

const gabaritos = caminhos.map(carregar);

process.stdout.write("=== Métricas por gabarito ===\n");
const colunas = ["endpoints", "catsDeclaradas", "naoAplica", "camposComExcecao", "excecoes", "pendentes", "bloqueadas", "endpointsComSchemaEntrada"];
process.stdout.write(`${"rodada".padEnd(10)}${colunas.map((c) => c.slice(0, 13).padStart(15)).join("")}\n`);
for (const gabarito of gabaritos) {
  const linha = colunas.map((c) => String(gabarito.metricas[c]).padStart(15)).join("");
  process.stdout.write(`${rotulo(gabarito.caminho).padEnd(10)}${linha}\n`);
}

process.stdout.write("\n=== Cobertura faltante (linha tem o que coluna não tem) ===\n");
for (const base of gabaritos) {
  for (const outro of gabaritos) {
    if (base === outro) continue;
    const { endpointsFaltando, catsFaltando, camposFaltando } = faltantes(base, outro);
    const total = endpointsFaltando.length + catsFaltando.length + camposFaltando.length;
    if (total === 0) continue;
    process.stdout.write(`\n${rotulo(base.caminho)} → ${rotulo(outro.caminho)}: ${total} alvo(s) ausentes\n`);
    if (endpointsFaltando.length) process.stdout.write(`  endpoints: ${endpointsFaltando.join(", ")}\n`);
    if (catsFaltando.length) process.stdout.write(`  categorias: ${catsFaltando.slice(0, 12).join("; ")}${catsFaltando.length > 12 ? " …" : ""}\n`);
    if (camposFaltando.length) process.stdout.write(`  campos: ${camposFaltando.slice(0, 12).join("; ")}${camposFaltando.length > 12 ? " …" : ""}\n`);
  }
}
process.stdout.write("\n");
