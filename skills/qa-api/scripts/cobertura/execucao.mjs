// Leitura do report.json de execucao (reporter JSON do Mocha/Cypress, incl. mochawesome)
// e cruzamento de cada it com seu estado real (passou/falhou/pendente).
//
// A prova de execucao e o unico caminho para uma celula ficar "aprovada" (verde). Sem
// report, nada e verde. Falha tem prioridade sobre acerto para que uma regressao nunca
// fique escondida atras de um teste homonimo que passou.

import { readFileSync } from "node:fs";

// Percorre recursivamente qualquer estrutura de report e coleta nós que sejam testes.
function coletarTestes(node, acumulador) {
  if (Array.isArray(node)) {
    for (const item of node) coletarTestes(item, acumulador);
    return;
  }
  if (!node || typeof node !== "object") return;

  const temTitulo = typeof node.title === "string";
  const ehContainer = Array.isArray(node.tests) || Array.isArray(node.suites);
  const temEstado =
    "state" in node ||
    "pass" in node ||
    "fail" in node ||
    "pending" in node ||
    "fullTitle" in node;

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
              : "unknown";
    acumulador.push({
      title: node.title,
      fullTitle: typeof node.fullTitle === "string" ? node.fullTitle : node.title,
      state,
      passed: state === "passed",
    });
  }

  for (const valor of Object.values(node)) {
    if (valor && typeof valor === "object") coletarTestes(valor, acumulador);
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
  const bruto = [];
  coletarTestes(dados, bruto);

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
