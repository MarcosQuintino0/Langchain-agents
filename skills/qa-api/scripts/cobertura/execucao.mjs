// Leitura do report.json de execucao (reporter JSON do Mocha/Cypress, incl. mochawesome)
// e cruzamento de cada it com seu estado real (passou/falhou/pendente).
//
// A prova de execucao e o unico caminho para uma celula ficar "aprovada" (verde). Sem
// report, nada e verde. Falha tem prioridade sobre acerto para que uma regressao nunca
// fique escondida atras de um teste homonimo que passou.

import { readFileSync } from "node:fs";

// O reporter JSON de fabrica do Mocha/Cypress NAO carimba estado em cada teste: ele
// repete os mesmos objetos em listas separadas ("passes", "failures", "pending") e o
// objeto em si so tem titulo, duracao e err. Sem esta leitura, todo teste virava
// "unknown" e o relatorio saia com "aprovadas: 0" e "falhas: 0" — numa suite verde
// com defeito real dentro. Errado para os dois lados, e sem aviso nenhum: a unica
// pista era o zero teimoso. Mochawesome carimba, e por isso o furo passou tanto tempo.
//
// A pertinencia e por IDENTIDADE do objeto, nao por titulo: dois "it" homonimos em
// describes diferentes casariam por texto e um herdaria o estado do outro.
const LISTAS_DE_ESTADO = { passes: "passed", failures: "failed", pending: "pending" };

function mapearEstadoPorLista(node, estados, visitados) {
  if (!node || typeof node !== "object" || visitados.has(node)) return;
  visitados.add(node);

  if (!Array.isArray(node)) {
    for (const [lista, state] of Object.entries(LISTAS_DE_ESTADO)) {
      if (!Array.isArray(node[lista])) continue;
      for (const teste of node[lista]) {
        // Falha vence: um teste que aparece em "failures" e tambem em outra lista
        // (retry, por exemplo) nao pode ficar verde.
        if (teste && typeof teste === "object" && estados.get(teste) !== "failed") {
          estados.set(teste, state);
        }
      }
    }
  }

  for (const valor of Object.values(node)) mapearEstadoPorLista(valor, estados, visitados);
}

// Percorre recursivamente qualquer estrutura de report e coleta nós que sejam testes.
function coletarTestes(node, acumulador, estados) {
  if (Array.isArray(node)) {
    for (const item of node) coletarTestes(item, acumulador, estados);
    return;
  }
  if (!node || typeof node !== "object") return;

  const temTitulo = typeof node.title === "string";
  const ehContainer = Array.isArray(node.tests) || Array.isArray(node.suites);
  const porLista = estados.get(node);
  const temEstado =
    "state" in node ||
    "pass" in node ||
    "fail" in node ||
    "pending" in node ||
    "fullTitle" in node ||
    porLista !== undefined;

  if (temTitulo && temEstado && !ehContainer) {
    const state =
      typeof node.state === "string"
        ? node.state
        : node.pass === true
          ? "passed"
          : node.fail === true
            ? "failed"
            : node.pending === true
              ? "pending"
              : (porLista ?? "unknown");
    acumulador.push({
      title: node.title,
      fullTitle: typeof node.fullTitle === "string" ? node.fullTitle : node.title,
      state,
      passed: state === "passed",
    });
  }

  for (const valor of Object.values(node)) {
    if (valor && typeof valor === "object") coletarTestes(valor, acumulador, estados);
  }
}

// Le e deduplica os testes do report, priorizando falha > acerto > pendente por titulo.
export function lerReport(reportPath) {
  let dados;
  try {
    dados = JSON.parse(readFileSync(reportPath, "utf8"));
  } catch {
    return { testes: [] };
  }
  const estados = new Map();
  mapearEstadoPorLista(dados, estados, new Set());
  const bruto = [];
  coletarTestes(dados, bruto, estados);

  const rank = (state) =>
    state === "failed" ? 3 : state === "passed" ? 2 : state === "pending" ? 1 : 0;
  const porChave = new Map();
  for (const teste of bruto) {
    const chave = `${teste.fullTitle} ${teste.title}`;
    const existente = porChave.get(chave);
    if (!existente || rank(teste.state) > rank(existente.state)) porChave.set(chave, teste);
  }
  return { testes: [...porChave.values()] };
}

// Estado de execucao de um it cruzando o titulo com o report.
// Devolve "passed" | "failed" | "pending" | null (sem execucao / sem correspondencia).
export function estadoDoIt(it, report) {
  if (!report) return null;
  const titulo = it.titulo;
  if (!titulo) return null;
  const rank = { failed: 3, passed: 2, pending: 1 };
  let melhor = null;
  for (const teste of report.testes) {
    // Casamento EXATO: titulo igual, ou fullTitle terminando exatamente no titulo do it
    // (formato "describe it" do Mocha). Sem substring, para nao aprovar um teste pelo
    // resultado de outro cujo titulo o contem (ex.: "criar usuario" x "criar usuario admin").
    const casa =
      teste.title === titulo ||
      teste.fullTitle === titulo ||
      teste.fullTitle.endsWith(` ${titulo}`);
    if (casa && (melhor === null || (rank[teste.state] ?? 0) > (rank[melhor] ?? 0))) {
      melhor = teste.state;
    }
  }
  return melhor;
}
