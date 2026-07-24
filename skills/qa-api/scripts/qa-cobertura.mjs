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

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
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
  "  --out <arquivo>     caminho do HTML gerado (padrao: .agents/state/qa-api/cobertura/apis/<recurso>/cobertura.html)",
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

// Estado de execucao de um it, cruzando o titulo com o report.json.
// Devolve "passed" | "failed" | "pending" | null (sem execucao / sem correspondencia).
// Falha tem prioridade sobre acerto para que uma regressao nunca fique escondida.
function estadoDoIt(it, report) {
  if (!report) return null;
  const titulo = it.titulo;
  if (!titulo) return null;
  const rank = { failed: 3, passed: 2, pending: 1 };
  let melhor = null;
  for (const teste of report.testes) {
    if (
      teste.fullTitle === titulo ||
      teste.title === titulo ||
      teste.fullTitle.includes(titulo)
    ) {
      if (melhor === null || (rank[teste.state] ?? 0) > (rank[melhor] ?? 0)) {
        melhor = teste.state;
      }
    }
  }
  return melhor;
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
  let falhas = 0; // its distintos que falharam na ultima execucao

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
    const estado = estadoDoIt(it, report);
    if (estado === "failed") falhas += 1;
    for (const cat of cats) {
      if (!cobertura.has(endpoint)) cobertura.set(endpoint, new Map());
      const porCat = cobertura.get(endpoint);
      if (!porCat.has(cat)) porCat.set(cat, []);
      porCat.get(cat).push({
        arquivo: it.arquivo,
        linha: it.linha,
        titulo: it.titulo,
        alvo: it.alvo,
        estado,
        passou: estado === "passed",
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
    falhas,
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

// Nome e descricao curta de cada categoria (fonte: references/catalogo-de-testes.md).
// Alimenta o glossario "O que e cada categoria" e o title das colunas da matriz.
const CAT_INFO = Object.freeze({
  "CAT-01": ["Fluxo principal e resposta", "O caminho válido de cada endpoint: status, corpo, tipos, valores e estado esperados."],
  "CAT-02": ["Ausência, nulidade e campos opcionais", "Remover campo obrigatório, enviar null, omitir opcional e confirmar o default."],
  "CAT-03": ["Tipo, formato e valores permitidos", "Tipo incompatível, formato inválido (UUID, data), valor fora de enum ou padrão."],
  "CAT-04": ["Limites", "Fronteiras de mínimo, máximo, comprimento e tamanho — dentro e fora."],
  "CAT-05": ["Entrada e transporte inválidos", "Body malformado, escalar, array, Content-Type/método incorreto, campo desconhecido."],
  "CAT-06": ["Recurso ou relacionamento inexistente", "Identificador ausente do recurso alvo ou de uma entidade referenciada."],
  "CAT-07": ["Regras de negócio e transições", "Transições permitidas e proibidas, unicidade, cálculos e tabelas de decisão."],
  "CAT-08": ["Autenticação, autorização e isolamento", "Sem ou com credencial, permissões, ownership, tenant e não vazamento."],
  "CAT-09": ["Campos controlados pelo servidor", "Tentar sobrescrever id, status, papel, dono, auditoria ou valor calculado."],
  "CAT-10": ["Listagem, filtros, ordenação e paginação", "Coleção, filtros, ordem, página ou cursor, metadados e isolamento."],
  "CAT-11": ["Repetição, idempotência e concorrência", "Repetir a operação ou a chave e confirmar que não surgiu efeito duplicado."],
  "CAT-12": ["Upload e download", "Arquivo válido ou inválido, tamanho na fronteira, bytes e headers do download."],
});

// Cada estado da matriz: simbolo do chip, classe CSS e rotulo acessivel (nunca so cor).
const ESTADOS = {
  aprovada: { sym: "✓", classe: "ap", rotulo: "aprovada" },
  declarada: { sym: "◑", classe: "de", rotulo: "declarada" },
  lacuna: { sym: "✕", classe: "la", rotulo: "lacuna" },
  na: { sym: "–", classe: "na", rotulo: "não se aplica" },
  vazio: { sym: "·", classe: "none", rotulo: "não esperada" },
};

function escaparHtml(valor) {
  return String(valor ?? "").replace(
    /[&<>"']/g,
    (caractere) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
  );
}

function marcaEstado(estado) {
  if (estado === "passed") return "passou";
  if (estado === "failed") return "FALHOU";
  if (estado === "pending") return "pendente";
  return "declarado";
}

function detalheCelula(celula) {
  if (celula.estado === "na") {
    return `n/a - ${celula.justificativa ?? "nao se aplica"}`;
  }
  if (celula.its.length > 0) {
    return celula.its
      .map(
        (ref) =>
          `${ref.arquivo}:${ref.linha} - ${ref.titulo}${ref.alvo ? ` [@alvo ${ref.alvo}]` : ""} (${marcaEstado(ref.estado)})`,
      )
      .join(" | ");
  }
  if (celula.estado === "lacuna") return "esperada pelo manifesto, sem it que a cubra";
  return "";
}

function tile(valor, rotulo, classe = "") {
  return `<div class="tile ${classe}"><div class="n">${valor}</div><div class="l">${rotulo}</div></div>`;
}

export function gerarHtml(model) {
  const { cats, linhas, resumo, alertas } = model;
  const pct = (x) => (resumo.esperadas > 0 ? ((100 * x) / resumo.esperadas).toFixed(1) : "0") + "%";
  const declaradasSemVerde = Math.max(0, resumo.declaradas - resumo.aprovadas);

  const recursos = [...new Set(linhas.map((l) => l.recurso).filter(Boolean))];
  const recursoTitulo = recursos.length === 1 ? ` — <code>${escaparHtml(recursos[0])}</code>` : "";

  // Avisos condicionais, alem da nota fixa de honestidade.
  const avisos = [];
  if (!resumo.temReport) {
    avisos.push(
      '<div class="aviso exec">Execução não fornecida — nada aparece como <b>aprovada</b>. Use <code>--report report.json</code> para comprovar execução.</div>',
    );
  }
  if (!resumo.temManifesto) {
    avisos.push(
      '<div class="aviso manifesto">Sem manifesto (<code>_support/cobertura.json</code>) — sem coluna de esperado/lacuna; o relatório mostra apenas o que as tags declararam.</div>',
    );
  }

  const tiles = [
    tile(resumo.endpoints, "endpoints"),
    tile(resumo.esperadas, "categorias esperadas"),
    tile(resumo.declaradas, "declaradas (por tag)", "warn"),
    tile(resumo.aprovadas, "aprovadas (execução)", "ok"),
    tile(resumo.lacunas, "lacunas", "crit"),
    tile(resumo.falhas, "falharam", "crit"),
  ].join("\n    ");

  const barra =
    `<i class="ap" style="width:${pct(resumo.aprovadas)}"></i>` +
    `<i class="de" style="width:${pct(declaradasSemVerde)}"></i>` +
    `<i class="la" style="width:${pct(resumo.lacunas)}"></i>`;
  const barleg =
    `<span><b>${resumo.aprovadas}</b> aprovadas</span>` +
    `<span><b>${declaradasSemVerde}</b> declaradas sem verde</span>` +
    `<span><b>${resumo.lacunas}</b> lacunas</span>` +
    `<span>de <b>${resumo.esperadas}</b> esperadas</span>`;

  const cabecalhoCats = cats
    .map((cat) => {
      const nome = CAT_INFO[cat] ? CAT_INFO[cat][0] : cat;
      return `<th class="catcol" title="${escaparHtml(`${cat} — ${nome}`)}">${cat.replace("CAT-", "")}</th>`;
    })
    .join("");

  const corpo = linhas
    .map((linha) => {
      const recurso = linha.recurso
        ? `<span class="recurso">${escaparHtml(linha.recurso)}</span>`
        : linha.noManifesto
          ? ""
          : '<span class="recurso fora">fora do manifesto</span>';
      const celulas = linha.celulas
        .map((celula) => {
          const estado = ESTADOS[celula.estado] ?? ESTADOS.vazio;
          const detalhe = detalheCelula(celula) || `${celula.cat} — ${estado.rotulo}`;
          return `<td><div class="cell"><span class="chip ${estado.classe}" title="${escaparHtml(detalhe)}">${estado.sym}</span></div></td>`;
        })
        .join("");
      return `<tr><td class="ep">${escaparHtml(linha.endpoint)}${recurso}</td>${celulas}</tr>`;
    })
    .join("\n");

  const glossario = cats
    .map((cat) => {
      const [nome, desc] = CAT_INFO[cat] ?? [cat, ""];
      return `<div class="catcard"><div class="id">${cat}</div><div class="nm">${escaparHtml(nome)}</div><div class="ds">${escaparHtml(desc)}</div></div>`;
    })
    .join("");

  const grupos = linhas
    .map((linha) => ({
      endpoint: linha.endpoint,
      itens: linha.celulas.flatMap((celula) => celula.its.map((ref) => ({ cat: celula.cat, ...ref }))),
    }))
    .filter((grupo) => grupo.itens.length > 0);

  const testesSecao =
    grupos.length === 0
      ? '<p class="ok">Nenhum it com tag declarada.</p>'
      : grupos
          .map((grupo) => {
            const passaram = grupo.itens.filter((i) => i.estado === "passed").length;
            const falharam = grupo.itens.filter((i) => i.estado === "failed").length;
            const soDeclaradas = grupo.itens.length - passaram - falharam;
            const mini =
              `<span class="mini">` +
              (passaram ? `<span class="m ap">${passaram}✓</span>` : "") +
              (soDeclaradas ? `<span class="m de">${soDeclaradas}◑</span>` : "") +
              (falharam ? `<span class="m la">${falharam}✕</span>` : "") +
              `</span>`;
            const itens = grupo.itens
              .map((i) => {
                const classe = i.estado === "passed" ? "ap" : i.estado === "failed" ? "fa" : "de";
                const rotulo = i.estado === "passed" ? "aprovada" : i.estado === "failed" ? "falhou" : "declarada";
                const nomeCat = CAT_INFO[i.cat] ? CAT_INFO[i.cat][0] : i.cat;
                const alvo = i.alvo ? `<span class="alvo">@${escaparHtml(i.alvo)}</span>` : "";
                return `<div class="test"><span class="badge cat" title="${escaparHtml(nomeCat)}">${i.cat}</span>${alvo}<span class="ttitle">${escaparHtml(i.titulo)}</span><span class="st ${classe}">${rotulo}</span><span class="loc">${escaparHtml(i.arquivo)}:${i.linha}</span></div>`;
              })
              .join("");
            return `<details class="group"${falharam ? " open" : ""}><summary><span class="caret">▸</span><span class="ep-nome">${escaparHtml(grupo.endpoint)}</span>${mini}</summary><div class="tests">${itens}</div></details>`;
          })
          .join("\n");

  // Alertas em caixas (resumo acionavel) + tabelas de detalhe abaixo.
  const caixas = [];
  if (resumo.falhas > 0) {
    caixas.push([
      "crit",
      "✕",
      `<b>${resumo.falhas} teste(s) falharam</b> na última execução — possível defeito do produto. Investigar; não enfraquecer a assertion para ficar verde.`,
    ]);
  }
  if (resumo.lacunas > 0) {
    caixas.push([
      "crit",
      "▲",
      `<b>${resumo.lacunas} lacuna(s)</b>: categoria esperada pelo manifesto sem nenhum teste. Ver as células vermelhas na matriz.`,
    ]);
  }
  if (resumo.semTag > 0) {
    caixas.push([
      "warn",
      "⚠",
      `<b>${resumo.semTag} it(s) sem tag</b> — rastreabilidade incompleta (o gate QAAPI-020 barra isso).`,
    ]);
  }
  if (resumo.tagsForaDoManifesto > 0) {
    caixas.push([
      "warn",
      "⚠",
      `<b>${resumo.tagsForaDoManifesto} tag(s) fora do manifesto</b> — possível tag errada ou manifesto desatualizado.`,
    ]);
  }
  if (resumo.semTag === 0 && resumo.tagsForaDoManifesto === 0 && resumo.temManifesto) {
    caixas.push([
      "good",
      "✓",
      `<b>0 its sem tag</b> e <b>0 tags fora do manifesto</b> — rastreabilidade íntegra.`,
    ]);
  }
  const caixasHtml = caixas
    .map(([k, ic, txt]) => `<div class="alert ${k}"><span class="ic">${ic}</span><div>${txt}</div></div>`)
    .join("");

  const tabelaLista = (linhasHtml) => `<table class="lista"><tbody>${linhasHtml}</tbody></table>`;
  const detalheSemTag =
    alertas.semTag.length === 0
      ? ""
      : `<h3>Its sem tag (${alertas.semTag.length})</h3>${tabelaLista(
          alertas.semTag
            .map(
              (item) =>
                `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(item.titulo)}</td></tr>`,
            )
            .join(""),
        )}`;
  const detalheFora =
    !resumo.temManifesto || alertas.foraDoManifesto.length === 0
      ? ""
      : `<h3>Tags fora do manifesto (${alertas.foraDoManifesto.length})</h3>${tabelaLista(
          alertas.foraDoManifesto
            .map(
              (item) =>
                `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td class="mono">${escaparHtml(item.endpoint)}</td><td>${item.cat}</td><td>${escaparHtml(item.titulo)}</td></tr>`,
            )
            .join(""),
        )}`;
  const detalheIncompletas =
    alertas.tagsIncompletas.length === 0
      ? ""
      : `<h3>Tags incompletas — sem @endpoint ou sem @cat (${alertas.tagsIncompletas.length})</h3>${tabelaLista(
          alertas.tagsIncompletas
            .map(
              (item) =>
                `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(item.titulo)}</td></tr>`,
            )
            .join(""),
        )}`;

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Cobertura de API${recursos.length === 1 ? ` — ${escaparHtml(recursos[0])}` : ""}</title>
<style>
  :root {
    --bg:#f6f7f9; --surface:#fff; --surface-2:#f0f2f5; --ink:#12141a; --ink-2:#4a5160;
    --muted:#79808f; --border:#e3e6ec; --accent:#4f46e5;
    --ok:#15803d; --ok-bg:#dcfce7; --ok-br:#86efac;
    --warn:#b45309; --warn-bg:#fef3c7; --warn-br:#fcd34d;
    --crit:#b91c1c; --crit-bg:#fee2e2; --crit-br:#fca5a5;
    --na:#64748b; --na-bg:#eef1f5; --na-br:#cbd5e1;
    --mono:ui-monospace,"SF Mono","Cascadia Code",Menlo,Consolas,monospace;
    --sans:ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  }
  @media (prefers-color-scheme:dark){:root{
    --bg:#0e1014; --surface:#171a21; --surface-2:#1f232c; --ink:#eceef2; --ink-2:#b7bdc9;
    --muted:#808896; --border:#2a2f3a; --accent:#818cf8;
    --ok:#4ade80; --ok-bg:#10241a; --ok-br:#1f5136;
    --warn:#fbbf24; --warn-bg:#2a2010; --warn-br:#5a441a;
    --crit:#f87171; --crit-bg:#2a1414; --crit-br:#5a2424;
    --na:#94a3b8; --na-bg:#1c222b; --na-br:#33404f;
  }}
  :root[data-theme="light"]{
    --bg:#f6f7f9; --surface:#fff; --surface-2:#f0f2f5; --ink:#12141a; --ink-2:#4a5160;
    --muted:#79808f; --border:#e3e6ec; --accent:#4f46e5;
    --ok:#15803d; --ok-bg:#dcfce7; --ok-br:#86efac;
    --warn:#b45309; --warn-bg:#fef3c7; --warn-br:#fcd34d;
    --crit:#b91c1c; --crit-bg:#fee2e2; --crit-br:#fca5a5;
    --na:#64748b; --na-bg:#eef1f5; --na-br:#cbd5e1;
  }
  :root[data-theme="dark"]{
    --bg:#0e1014; --surface:#171a21; --surface-2:#1f232c; --ink:#eceef2; --ink-2:#b7bdc9;
    --muted:#808896; --border:#2a2f3a; --accent:#818cf8;
    --ok:#4ade80; --ok-bg:#10241a; --ok-br:#1f5136;
    --warn:#fbbf24; --warn-bg:#2a2010; --warn-br:#5a441a;
    --crit:#f87171; --crit-bg:#2a1414; --crit-br:#5a2424;
    --na:#94a3b8; --na-bg:#1c222b; --na-br:#33404f;
  }
  *{box-sizing:border-box;}
  body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);font-size:14px;line-height:1.5;-webkit-font-smoothing:antialiased;}
  .wrap{max-width:1140px;margin:0 auto;padding:28px 20px 64px;}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;flex-wrap:wrap;}
  h1{font-size:20px;margin:0 0 2px;letter-spacing:-.01em;}
  h2{font-size:15px;margin:34px 0 6px;letter-spacing:-.01em;}
  h3{font-size:12.5px;margin:18px 0 6px;color:var(--muted);font-weight:600;}
  .h2sub{color:var(--muted);font-size:12.5px;margin:0 0 12px;}
  .sub{color:var(--muted);font-size:13px;margin:0;}
  .toggle{border:1px solid var(--border);background:var(--surface);color:var(--ink);border-radius:999px;padding:.35rem .8rem;cursor:pointer;font-size:.8rem;}
  .note{display:flex;gap:10px;align-items:flex-start;background:var(--warn-bg);border:1px solid var(--warn-br);color:var(--ink);border-radius:10px;padding:11px 14px;margin:18px 0 4px;font-size:13px;}
  .note b{color:var(--warn);}
  .avisos{margin:12px 0 0;display:grid;gap:8px;}
  .aviso{padding:.6rem .85rem;border-radius:8px;border:1px solid var(--border);background:var(--surface);font-size:13px;}
  .aviso.exec{border-left:4px solid var(--warn);}
  .aviso.manifesto{border-left:4px solid var(--na);}
  .tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:12px;margin-top:20px;}
  .tile{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:14px 16px;}
  .tile .n{font-size:26px;font-weight:700;letter-spacing:-.02em;line-height:1.1;}
  .tile .l{font-size:12px;color:var(--muted);margin-top:2px;}
  .tile.ok .n{color:var(--ok);} .tile.warn .n{color:var(--warn);} .tile.crit .n{color:var(--crit);}
  .bar{height:8px;border-radius:999px;background:var(--surface-2);overflow:hidden;display:flex;margin:16px 0 2px;border:1px solid var(--border);}
  .bar>i{display:block;height:100%;}
  .bar .ap{background:var(--ok);} .bar .de{background:var(--warn);} .bar .la{background:var(--crit);}
  .barleg{display:flex;gap:16px;font-size:12px;color:var(--ink-2);flex-wrap:wrap;}
  .barleg b{font-variant-numeric:tabular-nums;}
  .scroll{overflow-x:auto;border:1px solid var(--border);border-radius:12px;background:var(--surface);}
  table.matrix{border-collapse:collapse;width:100%;font-size:13px;}
  table.matrix th,table.matrix td{border-bottom:1px solid var(--border);padding:0;}
  table.matrix thead th{position:sticky;top:0;background:var(--surface-2);color:var(--ink-2);font-weight:600;font-size:11px;text-align:center;padding:9px 4px;}
  table.matrix th.ep{text-align:left;padding:9px 14px;min-width:210px;font-family:var(--mono);font-size:12px;color:var(--ink);}
  table.matrix td.ep{text-align:left;padding:9px 14px;font-family:var(--mono);font-size:12.5px;color:var(--ink);white-space:nowrap;border-right:1px solid var(--border);}
  table.matrix td.ep .recurso{display:block;font-family:var(--sans);font-size:10.5px;color:var(--muted);}
  table.matrix td.ep .recurso.fora{color:var(--crit);}
  table.matrix tbody tr:hover td{background:color-mix(in srgb,var(--accent) 5%,transparent);}
  .catcol{cursor:help;}
  .cell{display:flex;align-items:center;justify-content:center;height:34px;}
  .chip{width:24px;height:24px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;border:1px solid transparent;cursor:help;}
  .chip.ap{background:var(--ok-bg);color:var(--ok);border-color:var(--ok-br);}
  .chip.de{background:var(--warn-bg);color:var(--warn);border-color:var(--warn-br);}
  .chip.la{background:var(--crit-bg);color:var(--crit);border-color:var(--crit-br);}
  .chip.na{background:var(--na-bg);color:var(--na);border-color:var(--na-br);}
  .chip.none{color:var(--border);}
  .legend{display:flex;flex-wrap:wrap;gap:16px;margin-top:12px;font-size:12.5px;color:var(--ink-2);}
  .legend .it{display:flex;align-items:center;gap:7px;}
  .cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:10px;}
  .catcard{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px 14px;}
  .catcard .id{font-family:var(--mono);font-size:12px;font-weight:700;color:var(--accent);}
  .catcard .nm{font-weight:600;font-size:13px;margin:1px 0 3px;}
  .catcard .ds{color:var(--muted);font-size:12.5px;}
  .group{background:var(--surface);border:1px solid var(--border);border-radius:12px;margin-bottom:10px;overflow:hidden;}
  .group>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:12px;padding:12px 16px;font-size:13px;color:var(--ink);}
  .group>summary::-webkit-details-marker{display:none;}
  .group>summary .ep-nome{font-family:var(--mono);}
  .group>summary .caret{color:var(--muted);transition:transform .15s;}
  .group[open]>summary .caret{transform:rotate(90deg);}
  .group>summary .mini{margin-left:auto;display:flex;gap:5px;align-items:center;}
  .mini .m{font-size:11px;font-weight:600;padding:1px 7px;border-radius:999px;font-variant-numeric:tabular-nums;}
  .mini .m.ap{background:var(--ok-bg);color:var(--ok);} .mini .m.de{background:var(--warn-bg);color:var(--warn);} .mini .m.la{background:var(--crit-bg);color:var(--crit);}
  .tests{padding:2px 8px 10px;}
  .test{display:flex;align-items:center;gap:10px;padding:9px 8px;border-top:1px solid var(--border);}
  .test:first-child{border-top:0;}
  .badge{font-family:var(--mono);font-size:11px;font-weight:600;padding:2px 7px;border-radius:6px;border:1px solid var(--border);background:var(--surface-2);color:var(--ink-2);flex:none;}
  .badge.cat{color:var(--accent);border-color:color-mix(in srgb,var(--accent) 35%,var(--border));}
  .alvo{font-family:var(--mono);font-size:11px;color:var(--muted);flex:none;}
  .ttitle{font-size:13px;color:var(--ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
  .loc{margin-left:auto;font-family:var(--mono);font-size:11px;color:var(--muted);flex:none;}
  .st{font-size:11px;font-weight:600;padding:1px 9px;border-radius:999px;flex:none;border:1px solid transparent;}
  .st.ap{background:var(--ok-bg);color:var(--ok);border-color:var(--ok-br);}
  .st.de{background:var(--warn-bg);color:var(--warn);border-color:var(--warn-br);}
  .st.fa{background:var(--crit-bg);color:var(--crit);border-color:var(--crit-br);}
  .alert{display:flex;gap:10px;align-items:center;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:11px 14px;font-size:13px;margin-bottom:8px;}
  .alert.good{border-color:var(--ok-br);} .alert.warn{border-color:var(--warn-br);} .alert.crit{border-color:var(--crit-br);}
  .alert .ic{font-size:15px;}
  table.lista{border-collapse:collapse;width:100%;margin-top:4px;}
  table.lista td{border-bottom:1px solid var(--border);padding:.4rem .55rem;text-align:left;font-size:.85rem;vertical-align:top;}
  .mono{font-family:var(--mono);font-size:.8rem;white-space:nowrap;}
  .ok{color:var(--muted);}
  code{font-family:var(--mono);}
  footer{color:var(--muted);font-size:12px;margin-top:36px;border-top:1px solid var(--border);padding-top:14px;}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Cobertura de API${recursoTitulo}</h1>
      <p class="sub">Gerado por <code>qa-cobertura.mjs</code> · tags nos specs × manifesto${
        resumo.temReport ? " × execução real" : ""
      } · ${resumo.endpoints} endpoints</p>
    </div>
    <button class="toggle" id="tema" type="button">Tema claro/escuro</button>
  </header>

  <div class="note"><span>⚠️</span><div>
    <b>Declarada não é aprovada.</b> A tag declara o que o teste pretende cobrir; uma célula só fica
    <b style="color:var(--ok)">verde</b> com execução real que passou. Este relatório mostra presença e execução —
    não julga a força do oráculo. Um teste que <b style="color:var(--crit)">falhou</b> pode revelar um defeito do produto: investigar, não mascarar.
  </div></div>

  ${avisos.length ? `<div class="avisos">${avisos.join("")}</div>` : ""}

  <div class="tiles">
    ${tiles}
  </div>
  <div class="bar">${barra}</div>
  <div class="barleg">${barleg}</div>

  <h2>Matriz endpoint × categoria</h2>
  <p class="h2sub">Passe o mouse numa célula para ver o status; nas colunas, o nome da categoria.</p>
  <div class="scroll"><table class="matrix"><thead><tr><th class="ep">Endpoint</th>${cabecalhoCats}</tr></thead><tbody>${corpo}</tbody></table></div>
  <div class="legend">
    <span class="it"><span class="chip ap">✓</span> aprovada</span>
    <span class="it"><span class="chip de">◑</span> declarada</span>
    <span class="it"><span class="chip la">✕</span> lacuna</span>
    <span class="it"><span class="chip na">–</span> não se aplica</span>
    <span class="it"><span class="chip none">·</span> não esperada</span>
  </div>

  <h2>O que é cada categoria</h2>
  <p class="h2sub">O catálogo aplicado a cada endpoint. A coluna da matriz usa o número; aqui está o significado.</p>
  <div class="cats">${glossario}</div>

  <h2>Testes declarados</h2>
  <p class="h2sub">Agrupados por endpoint. Cada linha liga a tag ao <code>arquivo:linha</code> e ao status da última execução.</p>
  <div>${testesSecao}</div>

  <h2>Alertas</h2>
  <div>${caixasHtml}</div>
  ${detalheSemTag}
  ${detalheFora}
  ${detalheIncompletas}

  <footer>
    <p>"declarada" significa que o teste <strong>afirma</strong> cobrir a categoria; apenas "aprovada" comprova execução real que passou. O relatório não julga a força do oráculo — só registra o que foi declarado e o que foi executado.</p>
  </footer>
</div>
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

// Caminho padrao (nao versionado) quando --out nao e informado:
//   .agents/state/qa-api/cobertura/apis/<recurso>/cobertura.html
// <recurso> vem do manifesto quando ha um unico; senao usa "todas" ou o nome do dir.
export function caminhoPadraoSaida(model, dir) {
  const recursos = [...new Set(model.linhas.map((linha) => linha.recurso).filter(Boolean))];
  const bruto =
    recursos.length === 1 ? recursos[0] : recursos.length > 1 ? "todas" : basename(resolve(dir));
  const slug = String(bruto).replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "api";
  return join(".agents", "state", "qa-api", "cobertura", "apis", slug, "cobertura.html");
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
    const destino = resolve(opts.out ?? caminhoPadraoSaida(model, opts.directory));
    try {
      mkdirSync(dirname(destino), { recursive: true });
      writeFileSync(destino, gerarHtml(model), "utf8");
      if (!opts.json) process.stdout.write(`relatorio gerado: ${destino}\n`);
    } catch (error) {
      process.stderr.write(`falha ao escrever ${destino}: ${error.message}\n`);
    }
  }

  if (opts.json) {
    const {
      endpoints,
      esperadas,
      declaradas,
      aprovadas,
      lacunas,
      falhas,
      semTag,
      tagsForaDoManifesto,
    } = model.resumo;
    process.stdout.write(
      `${JSON.stringify(
        { endpoints, esperadas, declaradas, aprovadas, lacunas, falhas, semTag, tagsForaDoManifesto },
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
