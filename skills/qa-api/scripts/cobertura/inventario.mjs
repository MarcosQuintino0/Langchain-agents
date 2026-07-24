// Cruzamento entre o manifesto e o inventario real do backend (graph.json do Graphify),
// base do check QAAPI-023.
//
// IMPORTANTE: o schema do graph.json varia e pode vir vazio. Este modulo e deliberadamente
// tolerante e so emite AVISOS (nunca erros que barram a suite): se o mapa nao existir ou
// nao tiver rotas reconheciveis, o check e simplesmente pulado com uma nota clara. Assim
// nunca produz falso positivo por causa de um formato que nao pudemos validar.

import { existsSync, readFileSync } from "node:fs";

import { normalizarEndpoint } from "./comum.mjs";

const VERBOS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);

// Reduz um path a uma forma comparavel: parametros (:id, {id}) viram ":p".
function normalizarPath(path) {
  return String(path)
    .trim()
    .replace(/\{[^}]+\}/g, ":p")
    .replace(/:[A-Za-z0-9_]+/g, ":p")
    .replace(/\/+$/g, "")
    .replace(/\s+/g, "");
}

function chaveComparavel(method, path) {
  return `${String(method).toUpperCase()} ${normalizarPath(path)}`;
}

// Procura, num no do grafo, um par (method, path) em nomes de campo plausiveis.
function extrairRota(node) {
  if (!node || typeof node !== "object") return null;
  const fontes = [node, node.data, node.attributes, node.meta].filter(
    (fonte) => fonte && typeof fonte === "object",
  );
  let method;
  let path;
  for (const fonte of fontes) {
    method =
      method ?? fonte.method ?? fonte.verb ?? fonte.httpMethod ?? fonte.http_method;
    path = path ?? fonte.path ?? fonte.route ?? fonte.url ?? fonte.pattern;
  }
  if (typeof method !== "string" || typeof path !== "string") return null;
  const verbo = method.toUpperCase();
  if (!VERBOS.has(verbo)) return null;
  if (!path.startsWith("/")) return null;
  return { method: verbo, path };
}

// Le o graph.json e extrai as rotas reconheciveis.
// Devolve { existe, reconhecido, rotas: [{method, path}], motivo? }.
export function lerGraph(graphPath) {
  if (!graphPath || !existsSync(graphPath)) {
    return { existe: false, reconhecido: false, rotas: [], motivo: "graph.json ausente" };
  }
  let dados;
  try {
    dados = JSON.parse(readFileSync(graphPath, "utf8"));
  } catch {
    return { existe: true, reconhecido: false, rotas: [], motivo: "graph.json invalido" };
  }
  const candidatos = [];
  const colher = (valor) => {
    if (Array.isArray(valor)) valor.forEach(colher);
    else if (valor && typeof valor === "object") {
      const rota = extrairRota(valor);
      if (rota) candidatos.push(rota);
    }
  };
  colher(dados.nodes);
  colher(dados.endpoints);
  colher(dados.routes);
  if (candidatos.length === 0) colher(dados); // ultima tentativa: varredura ampla

  const unicas = new Map();
  for (const rota of candidatos) unicas.set(chaveComparavel(rota.method, rota.path), rota);
  const rotas = [...unicas.values()];

  return {
    existe: true,
    reconhecido: rotas.length > 0,
    rotas,
    ...(rotas.length === 0 ? { motivo: "graph.json sem rotas reconheciveis" } : {}),
  };
}

// Cruza rotas do backend com endpoints do manifesto. So gera AVISOS.
//   backend tem rota fora do manifesto  -> "endpoint fora do plano"
//   manifesto tem endpoint sem rota      -> "endpoint sem rota no mapa"
export function cruzarComManifesto(rotas, endpointsManifesto, { arquivo } = {}) {
  const warnings = [];
  const add = (message) => warnings.push({ code: "QAAPI-023", message, ...(arquivo ? { file: arquivo } : {}) });

  const chavesBackend = new Set(rotas.map((rota) => chaveComparavel(rota.method, rota.path)));
  const chavesManifesto = new Map();
  for (const endpoint of endpointsManifesto) {
    const [method, ...resto] = normalizarEndpoint(endpoint).split(" ");
    const path = resto.join(" ");
    chavesManifesto.set(chaveComparavel(method, path), endpoint);
  }

  for (const rota of rotas) {
    const chave = chaveComparavel(rota.method, rota.path);
    if (!chavesManifesto.has(chave)) {
      add(`rota do backend fora do manifesto: ${rota.method} ${rota.path} — planeje-a ou confirme que saiu de escopo`);
    }
  }
  for (const [chave, endpoint] of chavesManifesto) {
    if (!chavesBackend.has(chave)) {
      add(`endpoint do manifesto sem rota correspondente no mapa: ${endpoint} — rota removida ou path digitado diferente?`);
    }
  }

  return { warnings };
}
