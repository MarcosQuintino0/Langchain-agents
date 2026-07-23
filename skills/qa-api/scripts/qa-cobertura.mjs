#!/usr/bin/env node

// Gera um relatorio HTML de cobertura de testes Cypress de API cruzando:
//   (a) tags declaradas nos specs (@endpoint / @cat / @alvo, imediatamente acima do it);
//   (b) um manifesto do que era esperado (_support/cobertura.json);
//   (c) opcionalmente o report.json de execucao (reporter JSON do Mocha/Cypress).
//
// Rotulagem honesta: "declarada" = o teste AFIRMA cobrir; "aprovada" so vale com
// execucao real que passou. O relatorio nao julga a forca do oraculo.
//
// Sem dependencias externas. Sempre sai com codigo 0 (e relatorio, nao gate).

import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const CATS = Object.freeze(
  Array.from({ length: 12 }, (_, index) => `CAT-${String(index + 1).padStart(2, "0")}`),
);

const AJUDA = [
  "uso: node qa-cobertura.mjs <dirDeSpecs> [--report <report.json>] [--out <saida.html>] [--json]",
  "",
  "  <dirDeSpecs>        diretorio percorrido em busca de *.cy.js e de **/_support/cobertura.json",
  "  --report <arquivo>  reporter JSON do Mocha/Cypress para comprovar execucao (opcional)",
  "  --out <arquivo>     caminho do HTML gerado (padrao: cobertura.html)",
  "  --json              imprime no stdout um resumo JSON dos contadores",
].join("\n");

// ---------------------------------------------------------------------------
// Entrada 1 - tags declaradas nos specs
// ---------------------------------------------------------------------------

const IT_RE = /(?<![.\w$])it(?:\.(?:only|skip))?\s*\(\s*(["'`])/g;

function normalizarEndpoint(valor) {
  return String(valor).trim().replace(/\s+/g, " ");
}

// Le o titulo do it a partir da aspa/crase de abertura, mantendo o texto bruto
// (inclusive ${...} de template literals) ate a aspa de fechamento nao escapada.
function lerTitulo(linhas, linhaInicial, colunaAspa, aspa) {
  let texto = "";
  let linha = linhaInicial;
  let coluna = colunaAspa + 1;
  while (linha < linhas.length) {
    const conteudo = linhas[linha];
    while (coluna < conteudo.length) {
      const caractere = conteudo[coluna];
      if (caractere === "\\") {
        texto += caractere + (conteudo[coluna + 1] ?? "");
        coluna += 2;
        continue;
      }
      if (caractere === aspa) return texto;
      texto += caractere;
      coluna += 1;
    }
    // string/template continuou na proxima linha
    texto += "\n";
    linha += 1;
    coluna = 0;
    if (linha - linhaInicial > 50) break; // guarda contra runaway
  }
  return texto;
}

function parseTagString(texto) {
  const endpointMatch = /@endpoint\s+(.*?)(?=\s+@|\s*$)/.exec(texto);
  const alvoMatch = /@alvo\s+(\S+)/.exec(texto);
  const cats = [];
  const catRe = /@cat\s+(CAT-\d{2})/g;
  let match;
  while ((match = catRe.exec(texto)) !== null) {
    if (!cats.includes(match[1])) cats.push(match[1]);
  }
  const endpoint = endpointMatch ? endpointMatch[1].trim() : null;
  const alvo = alvoMatch ? alvoMatch[1] : null;
  return { endpoint, cats, alvo, temTag: endpoint !== null || cats.length > 0 };
}

// Procura, no bloco de comentarios // contiguo imediatamente acima do it, a
// primeira linha que carrega uma tag. Uma linha em branco ou de codigo encerra
// o bloco (respeitando "imediatamente acima").
function lerTagAcima(linhas, linhaDoIt) {
  for (let indice = linhaDoIt - 1; indice >= 0; indice -= 1) {
    const bruto = linhas[indice].trim();
    if (!bruto.startsWith("//")) break;
    const conteudo = bruto.replace(/^\/\/+\s?/, "");
    if (/@endpoint|@cat|@alvo/.test(conteudo)) return parseTagString(conteudo);
  }
  return { endpoint: null, cats: [], alvo: null, temTag: false };
}

export function extrairTags(source, arquivo = "") {
  const linhas = String(source).split(/\r?\n/);
  const entradas = [];
  for (let indice = 0; indice < linhas.length; indice += 1) {
    const linha = linhas[indice];
    IT_RE.lastIndex = 0;
    let match;
    while ((match = IT_RE.exec(linha)) !== null) {
      const aspa = match[1];
      const colunaAspa = match.index + match[0].length - 1;
      const titulo = lerTitulo(linhas, indice, colunaAspa, aspa);
      const tag = lerTagAcima(linhas, indice);
      entradas.push({
        arquivo,
        linha: indice + 1,
        titulo,
        endpoint: tag.endpoint,
        cats: tag.cats,
        alvo: tag.alvo,
        semTag: !tag.temTag,
      });
    }
  }
  return entradas;
}

export function percorrerSpecs(dir) {
  const its = [];
  const visitar = (diretorio) => {
    let entradas;
    try {
      entradas = readdirSync(diretorio, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entrada of entradas) {
      const caminho = join(diretorio, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name === ".git") continue;
        visitar(caminho);
      } else if (entrada.isFile() && entrada.name.endsWith(".cy.js")) {
        const source = readFileSync(caminho, "utf8");
        const relativo = relative(dir, caminho).replaceAll("\\", "/");
        for (const it of extrairTags(source, relativo)) its.push(it);
      }
    }
  };
  visitar(dir);
  return its;
}

// ---------------------------------------------------------------------------
// Entrada 2 - manifesto (o esperado)
// ---------------------------------------------------------------------------

export function lerManifesto(dir) {
  const arquivos = [];
  const visitar = (diretorio) => {
    let entradas;
    try {
      entradas = readdirSync(diretorio, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entrada of entradas) {
      const caminho = join(diretorio, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name === ".git") continue;
        visitar(caminho);
      } else if (
        entrada.isFile() &&
        entrada.name === "cobertura.json" &&
        basename(dirname(caminho)) === "_support"
      ) {
        arquivos.push(caminho);
      }
    }
  };
  visitar(dir);

  const endpoints = new Map();
  for (const arquivo of arquivos) {
    let dados;
    try {
      dados = JSON.parse(readFileSync(arquivo, "utf8"));
    } catch {
      continue;
    }
    const recurso = typeof dados.recurso === "string" ? dados.recurso : undefined;
    const lista = Array.isArray(dados.endpoints) ? dados.endpoints : [];
    for (const item of lista) {
      if (!item || typeof item.endpoint !== "string") continue;
      const chave = normalizarEndpoint(item.endpoint);
      if (!endpoints.has(chave)) {
        endpoints.set(chave, {
          endpoint: chave,
          cats: new Set(),
          naoAplica: new Map(),
          recurso,
        });
      }
      const alvo = endpoints.get(chave);
      if (recurso && !alvo.recurso) alvo.recurso = recurso;
      for (const cat of Array.isArray(item.cats) ? item.cats : []) {
        if (typeof cat === "string" && /^CAT-\d{2}$/.test(cat)) alvo.cats.add(cat);
      }
      const naoAplica =
        item.naoAplica && typeof item.naoAplica === "object" ? item.naoAplica : {};
      for (const [cat, justificativa] of Object.entries(naoAplica)) {
        if (/^CAT-\d{2}$/.test(cat)) alvo.naoAplica.set(cat, String(justificativa));
      }
    }
  }

  return {
    encontrados: arquivos.length,
    arquivos: arquivos.map((caminho) => relative(dir, caminho).replaceAll("\\", "/")),
    endpoints,
  };
}

// ---------------------------------------------------------------------------
// Entrada 3 - report.json (execucao real, opcional)
// ---------------------------------------------------------------------------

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
    const chave = `${teste.fullTitle} ${teste.title}`;
    const existente = porChave.get(chave);
    if (!existente || rank(teste.state) > rank(existente.state)) porChave.set(chave, teste);
  }
  return { testes: [...porChave.values()] };
}

function itPassou(it, report) {
  if (!report) return false;
  const titulo = it.titulo;
  if (!titulo) return false;
  for (const teste of report.testes) {
    if (
      teste.fullTitle === titulo ||
      teste.title === titulo ||
      teste.fullTitle.includes(titulo)
    ) {
      if (teste.passed) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// Matriz endpoint x categoria
// ---------------------------------------------------------------------------

export function construirMatriz({ its, manifesto, report }) {
  const temManifesto = manifesto.encontrados > 0;
  const temReport = Boolean(report);

  const cobertura = new Map(); // endpoint -> cat -> [itRef]
  const endpointsVistos = new Set();
  const alertas = { semTag: [], foraDoManifesto: [], tagsIncompletas: [] };

  for (const it of its) {
    if (it.semTag) {
      alertas.semTag.push({ arquivo: it.arquivo, linha: it.linha, titulo: it.titulo });
      continue;
    }
    const endpoint = it.endpoint ? normalizarEndpoint(it.endpoint) : null;
    const cats = it.cats ?? [];
    if (!endpoint || cats.length === 0) {
      alertas.tagsIncompletas.push({
        arquivo: it.arquivo,
        linha: it.linha,
        titulo: it.titulo,
        endpoint,
        cats,
      });
      if (endpoint) endpointsVistos.add(endpoint);
      continue;
    }
    endpointsVistos.add(endpoint);
    const passou = itPassou(it, report);
    for (const cat of cats) {
      if (!cobertura.has(endpoint)) cobertura.set(endpoint, new Map());
      const porCat = cobertura.get(endpoint);
      if (!porCat.has(cat)) porCat.set(cat, []);
      porCat.get(cat).push({
        arquivo: it.arquivo,
        linha: it.linha,
        titulo: it.titulo,
        alvo: it.alvo,
        passou,
      });
    }
  }

  const universo = new Set(endpointsVistos);
  for (const endpoint of manifesto.endpoints.keys()) universo.add(endpoint);
  const endpointsOrdenados = [...universo].sort();

  const linhas = [];
  let esperadas = 0;
  let declaradas = 0;
  let aprovadas = 0;
  let lacunas = 0;
  let naCount = 0;

  for (const endpoint of endpointsOrdenados) {
    const manifestEp = manifesto.endpoints.get(endpoint);
    const catsEsperadas = manifestEp ? manifestEp.cats : new Set();
    const naoAplica = manifestEp ? manifestEp.naoAplica : new Map();
    const cobEp = cobertura.get(endpoint) ?? new Map();
    const celulas = [];

    for (const cat of CATS) {
      const itsAqui = cobEp.get(cat) ?? [];
      const na = naoAplica.has(cat);
      const esperada = catsEsperadas.has(cat) && !na;
      let estado;

      if (itsAqui.length > 0) {
        const algumPassou = itsAqui.some((ref) => ref.passou);
        estado = algumPassou ? "aprovada" : "declarada";
        declaradas += 1;
        if (algumPassou) aprovadas += 1;
        if (temManifesto && !esperada && !na) {
          for (const ref of itsAqui) {
            alertas.foraDoManifesto.push({ ...ref, endpoint, cat });
          }
        }
      } else if (na) {
        estado = "na";
        naCount += 1;
      } else if (esperada) {
        estado = "lacuna";
        lacunas += 1;
      } else {
        estado = "vazio";
      }

      if (esperada) esperadas += 1;
      celulas.push({
        cat,
        estado,
        its: itsAqui,
        esperada,
        na,
        justificativa: na ? naoAplica.get(cat) : undefined,
      });
    }

    linhas.push({
      endpoint,
      recurso: manifestEp ? manifestEp.recurso : undefined,
      noManifesto: Boolean(manifestEp),
      celulas,
    });
  }

  const resumo = {
    endpoints: endpointsOrdenados.length,
    esperadas,
    declaradas,
    aprovadas,
    lacunas,
    semTag: alertas.semTag.length,
    tagsForaDoManifesto: alertas.foraDoManifesto.length,
    na: naCount,
    temManifesto,
    temReport,
    manifestosEncontrados: manifesto.encontrados,
  };

  return { cats: CATS, linhas, resumo, alertas };
}

export function analisar(dir, { reportPath } = {}) {
  const its = percorrerSpecs(dir);
  const manifesto = lerManifesto(dir);
  const report = reportPath ? lerReport(reportPath) : null;
  const matriz = construirMatriz({ its, manifesto, report });
  return { dir, its, manifesto, report, ...matriz };
}

// ---------------------------------------------------------------------------
// Saida HTML
// ---------------------------------------------------------------------------

const ESTADOS = {
  aprovada: { emoji: "\u{1F7E2}", rotulo: "aprovada" },
  declarada: { emoji: "\u{1F7E1}", rotulo: "declarada" },
  lacuna: { emoji: "\u{1F534}", rotulo: "lacuna" },
  na: { emoji: "⚪", rotulo: "n/a" },
  vazio: { emoji: "—", rotulo: "—" },
};

function escaparHtml(valor) {
  return String(valor ?? "").replace(
    /[&<>"']/g,
    (caractere) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
  );
}

function detalheCelula(celula) {
  if (celula.estado === "na") {
    return `n/a - ${celula.justificativa ?? "nao se aplica"}`;
  }
  if (celula.its.length > 0) {
    return celula.its
      .map(
        (ref) =>
          `${ref.arquivo}:${ref.linha} - ${ref.titulo}${ref.alvo ? ` [@alvo ${ref.alvo}]` : ""}${
            ref.passou ? " (passou)" : " (declarado)"
          }`,
      )
      .join(" | ");
  }
  if (celula.estado === "lacuna") return "esperada pelo manifesto, sem it que a cubra";
  return "";
}

function tile(valor, rotulo, classe = "") {
  return `<div class="tile ${classe}"><div class="num">${valor}</div><div class="lbl">${rotulo}</div></div>`;
}

export function gerarHtml(model) {
  const { cats, linhas, resumo, alertas } = model;

  const avisos = [];
  if (!resumo.temReport) {
    avisos.push(
      '<div class="aviso exec">Execução não fornecida — nada aparece como aprovada. Use <code>--report report.json</code> para comprovar execução.</div>',
    );
  }
  if (!resumo.temManifesto) {
    avisos.push(
      '<div class="aviso manifesto">Sem manifesto (<code>_support/cobertura.json</code>) — sem coluna de esperado/lacuna; o relatório mostra apenas o que as tags declararam.</div>',
    );
  }

  const cabecalhoCats = cats
    .map((cat) => `<th class="cat" title="${cat}">${cat.replace("CAT-", "")}</th>`)
    .join("");

  const corpo = linhas
    .map((linha) => {
      const rotuloEndpoint = escaparHtml(linha.endpoint);
      const recurso = linha.recurso
        ? `<span class="recurso">${escaparHtml(linha.recurso)}</span>`
        : linha.noManifesto
          ? ""
          : '<span class="recurso fora">fora do manifesto</span>';
      const celulas = linha.celulas
        .map((celula) => {
          const estado = ESTADOS[celula.estado] ?? ESTADOS.vazio;
          const detalhe = detalheCelula(celula);
          const titulo = detalhe ? ` title="${escaparHtml(detalhe)}"` : "";
          return `<td class="c ${celula.estado}"${titulo}>${estado.emoji}</td>`;
        })
        .join("");
      return `<tr><th class="ep">${rotuloEndpoint}${recurso}</th>${celulas}</tr>`;
    })
    .join("\n");

  const declaracoes = linhas
    .flatMap((linha) =>
      linha.celulas.flatMap((celula) =>
        celula.its.map((ref) => {
          const estado = ESTADOS[celula.estado] ?? ESTADOS.vazio;
          return `<tr>
            <td>${estado.emoji} ${estado.rotulo}</td>
            <td>${escaparHtml(linha.endpoint)}</td>
            <td>${celula.cat}</td>
            <td>${ref.alvo ? escaparHtml(ref.alvo) : "—"}</td>
            <td class="mono">${escaparHtml(ref.arquivo)}:${ref.linha}</td>
            <td>${escaparHtml(ref.titulo)}</td>
          </tr>`;
        }),
      ),
    )
    .join("\n");

  const semTag =
    alertas.semTag.length === 0
      ? '<p class="ok">Nenhum it sem tag.</p>'
      : `<table class="lista"><thead><tr><th>arquivo:linha</th><th>título do it</th></tr></thead><tbody>${alertas.semTag
          .map(
            (item) =>
              `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(
                item.titulo,
              )}</td></tr>`,
          )
          .join("")}</tbody></table>`;

  const foraTexto = !resumo.temManifesto
    ? '<p class="ok">Sem manifesto para comparar.</p>'
    : alertas.foraDoManifesto.length === 0
      ? '<p class="ok">Nenhuma tag fora do manifesto.</p>'
      : `<table class="lista"><thead><tr><th>arquivo:linha</th><th>@endpoint</th><th>@cat</th><th>título</th></tr></thead><tbody>${alertas.foraDoManifesto
          .map(
            (item) =>
              `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(
                item.endpoint,
              )}</td><td>${item.cat}</td><td>${escaparHtml(item.titulo)}</td></tr>`,
          )
          .join("")}</tbody></table>`;

  const incompletas =
    alertas.tagsIncompletas.length === 0
      ? ""
      : `<h3>Tags incompletas (sem @endpoint ou sem @cat)</h3><table class="lista"><thead><tr><th>arquivo:linha</th><th>título</th></tr></thead><tbody>${alertas.tagsIncompletas
          .map(
            (item) =>
              `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(
                item.titulo,
              )}</td></tr>`,
          )
          .join("")}</tbody></table>`;

  const declaracoesSecao =
    declaracoes.length === 0
      ? '<p class="ok">Nenhum it com tag declarada.</p>'
      : `<table class="lista"><thead><tr><th>estado</th><th>@endpoint</th><th>@cat</th><th>@alvo</th><th>arquivo:linha</th><th>título do it</th></tr></thead><tbody>${declaracoes}</tbody></table>`;

  return `<!doctype html>
<html lang="pt-br">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cobertura de testes de API</title>
<style>
  :root {
    --bg: #ffffff; --fg: #1a1d24; --muted: #5b6472; --line: #e2e6ec; --card: #f6f8fb;
    --aprovada: #1a7f37; --declarada: #b8860b; --lacuna: #c1121f; --na: #8a94a6;
    --accent: #2563eb; --shadow: 0 1px 3px rgba(0,0,0,.08);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #12141a; --fg: #e6e9ef; --muted: #98a2b3; --line: #262b36; --card: #1a1e27;
      --aprovada: #4ade80; --declarada: #fbbf24; --lacuna: #f87171; --na: #6b7280;
      --accent: #60a5fa; --shadow: none;
    }
  }
  :root[data-theme="light"] {
    --bg: #ffffff; --fg: #1a1d24; --muted: #5b6472; --line: #e2e6ec; --card: #f6f8fb;
    --aprovada: #1a7f37; --declarada: #b8860b; --lacuna: #c1121f; --na: #8a94a6;
    --accent: #2563eb; --shadow: 0 1px 3px rgba(0,0,0,.08);
  }
  :root[data-theme="dark"] {
    --bg: #12141a; --fg: #e6e9ef; --muted: #98a2b3; --line: #262b36; --card: #1a1e27;
    --aprovada: #4ade80; --declarada: #fbbf24; --lacuna: #f87171; --na: #6b7280;
    --accent: #60a5fa; --shadow: none;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 2rem 1.25rem 4rem; background: var(--bg); color: var(--fg);
    font: 15px/1.5 system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
  }
  main { max-width: 1080px; margin: 0 auto; }
  header { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
  h1 { font-size: 1.5rem; margin: 0 0 .25rem; }
  h2 { font-size: 1.15rem; margin: 2.25rem 0 .75rem; border-bottom: 1px solid var(--line); padding-bottom: .35rem; }
  h3 { font-size: 1rem; margin: 1.5rem 0 .5rem; color: var(--muted); }
  p.sub { color: var(--muted); margin: 0 0 1rem; }
  .toggle { border: 1px solid var(--line); background: var(--card); color: var(--fg);
    border-radius: 999px; padding: .35rem .8rem; cursor: pointer; font-size: .85rem; }
  .avisos { margin: 1rem 0; display: grid; gap: .5rem; }
  .aviso { padding: .6rem .85rem; border-radius: 8px; border: 1px solid var(--line); background: var(--card); }
  .aviso.exec { border-left: 4px solid var(--declarada); }
  .aviso.manifesto { border-left: 4px solid var(--na); }
  .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: .75rem; margin: 1rem 0 .5rem; }
  .tile { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: .85rem; box-shadow: var(--shadow); }
  .tile .num { font-size: 1.7rem; font-weight: 700; }
  .tile .lbl { color: var(--muted); font-size: .82rem; }
  .tile.aprovada .num { color: var(--aprovada); }
  .tile.lacuna .num { color: var(--lacuna); }
  .tile.declarada .num { color: var(--declarada); }
  .wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 10px; }
  table { border-collapse: collapse; width: 100%; }
  .matriz th, .matriz td { border-bottom: 1px solid var(--line); padding: .45rem .5rem; text-align: center; }
  .matriz thead th { position: sticky; top: 0; background: var(--card); font-size: .8rem; color: var(--muted); }
  .matriz th.ep { text-align: left; white-space: nowrap; font-weight: 600; }
  .matriz th.ep .recurso { display: block; font-weight: 400; font-size: .72rem; color: var(--muted); }
  .matriz th.ep .recurso.fora { color: var(--lacuna); }
  .matriz td.c { font-size: 1.05rem; cursor: default; }
  .matriz td.c.lacuna { background: color-mix(in srgb, var(--lacuna) 12%, transparent); }
  .matriz td.c.aprovada { background: color-mix(in srgb, var(--aprovada) 12%, transparent); }
  table.lista { width: 100%; }
  table.lista th, table.lista td { border-bottom: 1px solid var(--line); padding: .4rem .55rem; text-align: left; font-size: .88rem; vertical-align: top; }
  table.lista thead th { color: var(--muted); font-weight: 600; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .82rem; white-space: nowrap; }
  .legenda { display: flex; flex-wrap: wrap; gap: 1rem; margin: .75rem 0; color: var(--muted); font-size: .85rem; }
  .legenda span { white-space: nowrap; }
  .ok { color: var(--muted); }
  code { background: var(--card); padding: .1rem .35rem; border-radius: 5px; font-size: .85rem; }
  footer { margin-top: 2.5rem; color: var(--muted); font-size: .82rem; border-top: 1px solid var(--line); padding-top: 1rem; }
</style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>Cobertura de testes de API</h1>
      <p class="sub">tags nos specs × manifesto esperado${
        resumo.temReport ? " × execução real" : ""
      }</p>
    </div>
    <button class="toggle" id="tema" type="button">Tema claro/escuro</button>
  </header>

  <div class="avisos">${avisos.join("")}</div>

  <div class="tiles">
    ${tile(resumo.endpoints, "endpoints")}
    ${tile(resumo.esperadas, "categorias esperadas")}
    ${tile(resumo.declaradas, "declaradas (por tag)", "declarada")}
    ${tile(resumo.aprovadas, "aprovadas (execução)", "aprovada")}
    ${tile(resumo.lacunas, "LACUNAS", "lacuna")}
  </div>
  <div class="legenda">
    <span>${ESTADOS.aprovada.emoji} aprovada</span>
    <span>${ESTADOS.declarada.emoji} declarada</span>
    <span>${ESTADOS.lacuna.emoji} lacuna</span>
    <span>${ESTADOS.na.emoji} n/a</span>
    <span>${ESTADOS.vazio.emoji} não esperado</span>
    <span>sem tag: ${resumo.semTag}</span>
    <span>tags fora do manifesto: ${resumo.tagsForaDoManifesto}</span>
  </div>

  <h2>Matriz endpoint × categoria</h2>
  <div class="wrap">
    <table class="matriz">
      <thead><tr><th class="ep">endpoint</th>${cabecalhoCats}</tr></thead>
      <tbody>${corpo}</tbody>
    </table>
  </div>

  <h2>Testes declarados</h2>
  ${declaracoesSecao}

  <h2>Alertas</h2>
  <h3>Its sem tag</h3>
  ${semTag}
  <h3>Tags fora do manifesto (possível tag errada)</h3>
  ${foraTexto}
  ${incompletas}

  <footer>
    <p>"declarada" significa que o teste <strong>afirma</strong> cobrir a categoria; apenas "aprovada" comprova execução real que passou. O relatório não julga a força do oráculo — só registra o que foi declarado e o que foi executado.</p>
  </footer>
</main>
<script>
  (function () {
    var botao = document.getElementById("tema");
    if (!botao) return;
    botao.addEventListener("click", function () {
      var atual = document.documentElement.getAttribute("data-theme");
      var escuro = atual
        ? atual === "dark"
        : window.matchMedia("(prefers-color-scheme: dark)").matches;
      document.documentElement.setAttribute("data-theme", escuro ? "light" : "dark");
    });
  })();
</script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

export function parseArgs(argv) {
  const opts = { directory: undefined, reportPath: undefined, out: undefined, json: false, help: false };
  for (let indice = 0; indice < argv.length; indice += 1) {
    const arg = argv[indice];
    if (arg === "--report") opts.reportPath = argv[(indice += 1)];
    else if (arg.startsWith("--report=")) opts.reportPath = arg.slice("--report=".length);
    else if (arg === "--out") opts.out = argv[(indice += 1)];
    else if (arg.startsWith("--out=")) opts.out = arg.slice("--out=".length);
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (!arg.startsWith("-") && opts.directory === undefined) opts.directory = arg;
  }
  return opts;
}

export function main(argv) {
  const opts = parseArgs(argv);

  if (opts.help) {
    process.stdout.write(`${AJUDA}\n`);
    return 0;
  }
  if (!opts.directory) {
    process.stderr.write(`informe o diretorio de specs\n${AJUDA}\n`);
    return 0;
  }

  let model;
  try {
    model = analisar(opts.directory, { reportPath: opts.reportPath });
  } catch (error) {
    process.stderr.write(`falha ao gerar relatorio: ${error.message}\n`);
    return 0;
  }

  const escreverHtml = opts.out !== undefined || !opts.json;
  if (escreverHtml) {
    const destino = resolve(opts.out ?? "cobertura.html");
    try {
      writeFileSync(destino, gerarHtml(model), "utf8");
      if (!opts.json) process.stdout.write(`relatorio gerado: ${destino}\n`);
    } catch (error) {
      process.stderr.write(`falha ao escrever ${destino}: ${error.message}\n`);
    }
  }

  if (opts.json) {
    const { endpoints, esperadas, declaradas, aprovadas, lacunas, semTag, tagsForaDoManifesto } =
      model.resumo;
    process.stdout.write(
      `${JSON.stringify(
        { endpoints, esperadas, declaradas, aprovadas, lacunas, semTag, tagsForaDoManifesto },
        null,
        2,
      )}\n`,
    );
  }

  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
