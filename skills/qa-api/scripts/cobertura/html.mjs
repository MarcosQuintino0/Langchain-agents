// Geracao do HTML de cobertura (self-contained: CSS/JS embutidos, sem rede).
// Consome o modelo produzido por analisar() e nao toma nenhuma decisao de cobertura —
// apenas apresenta presenca, execucao, justificativas e alertas de integridade.

import { CAT_INFO, nomeCategoria } from "./catalogo.mjs";
import { escaparHtml } from "./comum.mjs";

// Cada estado da matriz: simbolo do chip, classe CSS e rotulo acessivel (nunca so cor).
const ESTADOS = {
  aprovada: { sym: "✓", classe: "ap", rotulo: "aprovada" },
  declarada: { sym: "◑", classe: "de", rotulo: "declarada" },
  falhou: { sym: "✗", classe: "fa", rotulo: "falhou" },
  lacuna: { sym: "✕", classe: "la", rotulo: "lacuna" },
  na: { sym: "–", classe: "na", rotulo: "não se aplica" },
  vazio: { sym: "·", classe: "none", rotulo: "não esperada" },
};

// Visao de COBERTURA da matriz: aprovada e declarada colapsam em "coberta" (tem teste).
// A execucao (passou/falhou por teste) vive nos tiles e na lista "Testes declarados"; a matriz
// so responde "tem teste, quebrou, falta, ou nao se aplica".
const MATRIZ_ESTADO = {
  aprovada: "coberta",
  declarada: "coberta",
  falhou: "falhou",
  lacuna: "lacuna",
  na: "na",
  vazio: "vazio",
};
const CHIP_MATRIZ = {
  coberta: { sym: "✓", classe: "cob", rotulo: "coberta" },
  falhou: { sym: "✗", classe: "fa", rotulo: "falhou" },
  lacuna: { sym: "✕", classe: "la", rotulo: "lacuna" },
  na: { sym: "–", classe: "na", rotulo: "não se aplica" },
  vazio: { sym: "·", classe: "none", rotulo: "não esperada" },
};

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

// Ancora estavel por endpoint, ligando celula da matriz ao card de testes.
function ancoraEndpoint(endpoint) {
  return "ep-" + String(endpoint).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function gerarHtml(model) {
  const { cats, linhas, resumo, alertas } = model;
  const integridade = model.integridade?.alertas ?? [];
  const proveniencia = model.proveniencia ?? {};
  const pct = (x) => (resumo.esperadas > 0 ? ((100 * x) / resumo.esperadas).toFixed(1) : "0") + "%";
  const declaradasSemVerde = Math.max(0, resumo.declaradas - resumo.aprovadas);

  const recursos = [...new Set(linhas.map((l) => l.recurso).filter(Boolean))];
  const recursoTitulo = recursos.length === 1 ? ` — <code>${escaparHtml(recursos[0])}</code>` : "";

  // Ordenacao problemas-primeiro: linhas com falha ou lacuna sobem ao topo.
  const problema = (linha) => (linha.resumoLinha.falhas > 0 ? 2 : linha.resumoLinha.lacunas > 0 ? 1 : 0);
  const linhasOrdenadas = [...linhas].sort(
    (a, b) => problema(b) - problema(a) || a.endpoint.localeCompare(b.endpoint),
  );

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

  const integridadeHtml =
    integridade.length === 0
      ? ""
      : `<div class="selo">${integridade
          .map(
            (a) =>
              `<div class="alert ${a.nivel === "grave" ? "crit" : "warn"}"><span class="ic">⚠</span><div><b>${escaparHtml(
                a.titulo,
              )}</b> — ${escaparHtml(a.detalhe)}</div></div>`,
          )
          .join("")}</div>`;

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
      const nome = nomeCategoria(cat);
      return `<th class="catcol" title="${escaparHtml(`${cat} — ${nome}`)}">${cat.replace("CAT-", "")}</th>`;
    })
    .join("");

  const corpo = linhasOrdenadas
    .map((linha) => {
      const recurso = linha.recurso
        ? `<span class="recurso">${escaparHtml(linha.recurso)}</span>`
        : linha.noManifesto
          ? ""
          : '<span class="recurso fora">fora do manifesto</span>';
      const ancora = ancoraEndpoint(linha.endpoint);
      const celulas = linha.celulas
        .map((celula) => {
          const chave = MATRIZ_ESTADO[celula.estado] ?? "vazio";
          const estado = CHIP_MATRIZ[chave];
          const detalhe = detalheCelula(celula) || `${celula.cat} — ${estado.rotulo}`;
          const alvo = celula.its.length > 0 ? ` href="#${ancora}"` : "";
          const tag = alvo ? "a" : "span";
          return `<td><div class="cell"><${tag} class="chip ${estado.classe}"${alvo} title="${escaparHtml(detalhe)}">${estado.sym}</${tag}></div></td>`;
        })
        .join("");
      const rl = linha.resumoLinha;
      const cobertas = rl.esperadas - rl.lacunas;
      const classeResumo =
        rl.esperadas === 0 ? "" : rl.falhas > 0 ? "crit" : cobertas === rl.esperadas ? "ok" : "warn";
      const resumoCelula = `<td class="rowsum ${classeResumo}">${cobertas}/${rl.esperadas}</td>`;
      return `<tr><td class="ep"><a href="#${ancora}">${escaparHtml(linha.endpoint)}</a>${recurso}</td>${celulas}${resumoCelula}</tr>`;
    })
    .join("\n");

  const glossario = cats
    .map((cat) => {
      const [nome, desc] = CAT_INFO[cat] ?? [cat, ""];
      return `<div class="catcard"><div class="id">${cat}</div><div class="nm">${escaparHtml(nome)}</div><div class="ds">${escaparHtml(desc)}</div></div>`;
    })
    .join("");

  // Secao "Nao se aplica - justificativas": tudo que foi excluido, de bandeja.
  const justificativas = linhas.flatMap((linha) =>
    linha.celulas
      .filter((celula) => celula.estado === "na")
      .map((celula) => ({ endpoint: linha.endpoint, cat: celula.cat, justificativa: celula.justificativa })),
  );
  const justificativasSecao =
    justificativas.length === 0
      ? ""
      : `<h2>Não se aplica — justificativas</h2>
  <p class="h2sub">Toda categoria que o manifesto excluiu, com o motivo. É aqui que você audita se a exclusão é honesta.</p>
  <div class="scroll"><table class="lista just"><thead><tr><th>Endpoint</th><th>CAT</th><th>Justificativa</th></tr></thead><tbody>${justificativas
    .map(
      (j) =>
        `<tr><td class="mono">${escaparHtml(j.endpoint)}</td><td class="mono">${j.cat}</td><td>${escaparHtml(j.justificativa ?? "")}</td></tr>`,
    )
    .join("")}</tbody></table></div>`;

  const grupos = linhas
    .map((linha) => ({
      endpoint: linha.endpoint,
      ancora: ancoraEndpoint(linha.endpoint),
      itens: linha.celulas.flatMap((celula) => celula.its.map((ref) => ({ cat: celula.cat, ...ref }))),
    }))
    .filter((grupo) => grupo.itens.length > 0)
    .sort((a, b) => a.endpoint.localeCompare(b.endpoint));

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
                const alvo = i.alvo ? `<span class="alvo">@${escaparHtml(i.alvo)}</span>` : "";
                return `<div class="test"><span class="badge cat" title="${escaparHtml(nomeCategoria(i.cat))}">${i.cat}</span>${alvo}<span class="ttitle">${escaparHtml(i.titulo)}</span><span class="st ${classe}">${rotulo}</span><span class="loc">${escaparHtml(i.arquivo)}:${i.linha}</span></div>`;
              })
              .join("");
            return `<details class="group" id="${grupo.ancora}"${falharam ? " open" : ""}><summary><span class="caret">▸</span><span class="ep-nome">${escaparHtml(grupo.endpoint)}</span>${mini}</summary><div class="tests">${itens}</div></details>`;
          })
          .join("\n");

  const caixas = [];
  if (resumo.falhas > 0) {
    caixas.push(["crit", "✕", `<b>${resumo.falhas} teste(s) falharam</b> na última execução — possível defeito do produto. Investigar; não enfraquecer a assertion para ficar verde.`]);
  }
  if (resumo.lacunas > 0) {
    caixas.push(["crit", "▲", `<b>${resumo.lacunas} lacuna(s)</b>: categoria esperada pelo manifesto sem nenhum teste. Ver as células vermelhas na matriz.`]);
  }
  if (resumo.semTag > 0) {
    caixas.push(["warn", "⚠", `<b>${resumo.semTag} it(s) sem tag</b> — rastreabilidade incompleta (o gate QAAPI-020 barra isso).`]);
  }
  if (resumo.tagsForaDoManifesto > 0) {
    caixas.push(["warn", "⚠", `<b>${resumo.tagsForaDoManifesto} tag(s) fora do manifesto</b> — possível tag errada ou manifesto desatualizado.`]);
  }
  if (resumo.bugsConhecidos > 0) {
    const naoEsperados = resumo.falhas - (resumo.bugsConhecidos - resumo.bugsVerdes);
    caixas.push([
      "warn",
      "⚑",
      `<b>${resumo.bugsConhecidos} teste(s) marcado(s) <code>@bug</code></b> — vermelho esperado por defeito confirmado do produto, nao por falha do teste. ` +
        (naoEsperados > 0
          ? `Restam <b>${naoEsperados}</b> falha(s) sem marcacao: triar como regressao.`
          : "Nenhuma falha fora dessas."),
    ]);
  }
  if (resumo.bugsVerdes > 0) {
    caixas.push([
      "crit",
      "▲",
      `<b>${resumo.bugsVerdes} teste(s) <code>@bug</code> passando</b> — contradicao: ou o defeito foi corrigido (remova a tag) ou a assertion foi rebaixada ao comportamento defeituoso. Decida caso a caso.`,
    ]);
  }
  if (resumo.vermelhosSemBug > 0 && resumo.bugsConhecidos > 0) {
    caixas.push([
      "crit",
      "▲",
      `<b>${resumo.vermelhosSemBug} teste(s) vermelho(s) sem <code>@bug</code></b> — possivel regressao nova. Analise antes de marcar.`,
    ]);
  }
  const naoAplicaTestado = alertas.naoAplicaTestado?.length ?? 0;
  if (naoAplicaTestado > 0) {
    caixas.push(["warn", "⚠", `<b>${naoAplicaTestado} teste(s) em categoria declarada <code>naoAplica</code></b> — contradição: testou algo que o manifesto diz não se aplicar. Reconcilie o manifesto (mover a categoria para <code>cats</code>) ou remova o teste.`]);
  }
  if (resumo.semTag === 0 && resumo.tagsForaDoManifesto === 0 && naoAplicaTestado === 0 && resumo.temManifesto && integridade.length === 0) {
    caixas.push(["good", "✓", `<b>0 its sem tag</b>, <b>0 tags fora do manifesto</b> e sem alertas de integridade — rastreabilidade íntegra.`]);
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
            .map((item) => `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(item.titulo)}</td></tr>`)
            .join(""),
        )}`;
  const detalheFora =
    !resumo.temManifesto || alertas.foraDoManifesto.length === 0
      ? ""
      : `<h3>Tags fora do manifesto (${alertas.foraDoManifesto.length})</h3>${tabelaLista(
          alertas.foraDoManifesto
            .map((item) => `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td class="mono">${escaparHtml(item.endpoint)}</td><td>${item.cat}</td><td>${escaparHtml(item.titulo)}</td></tr>`)
            .join(""),
        )}`;
  const detalheIncompletas =
    alertas.tagsIncompletas.length === 0
      ? ""
      : `<h3>Tags incompletas — sem @endpoint ou sem @cat (${alertas.tagsIncompletas.length})</h3>${tabelaLista(
          alertas.tagsIncompletas
            .map((item) => `<tr><td class="mono">${escaparHtml(item.arquivo)}:${item.linha}</td><td>${escaparHtml(item.titulo)}</td></tr>`)
            .join(""),
        )}`;

  // Proveniencia: de onde veio cada dado desta rodada.
  const linhaProv = [];
  if (proveniencia.geradoEm) linhaProv.push(`gerado em ${escaparHtml(proveniencia.geradoEm)}`);
  if (proveniencia.specsDir) linhaProv.push(`specs: <code>${escaparHtml(proveniencia.specsDir)}</code>`);
  if (Array.isArray(proveniencia.manifestos) && proveniencia.manifestos.length > 0) {
    linhaProv.push(`manifesto: <code>${escaparHtml(proveniencia.manifestos.join(", "))}</code>`);
  }
  linhaProv.push(proveniencia.reportPath ? `execução: <code>${escaparHtml(proveniencia.reportPath)}</code>` : "execução: nenhuma");
  const provHtml = `<p class="sub">Gerado por <code>qa-cobertura.mjs</code> · ${linhaProv.join(" · ")}</p>`;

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
  .wrap{max-width:1180px;margin:0 auto;padding:28px 20px 64px;}
  header{display:flex;align-items:flex-start;justify-content:space-between;gap:1rem;flex-wrap:wrap;}
  h1{font-size:20px;margin:0 0 2px;letter-spacing:-.01em;}
  h2{font-size:15px;margin:34px 0 6px;letter-spacing:-.01em;}
  h3{font-size:12.5px;margin:18px 0 6px;color:var(--muted);font-weight:600;}
  .h2sub{color:var(--muted);font-size:12.5px;margin:0 0 12px;}
  .sub{color:var(--muted);font-size:12.5px;margin:0;}
  .toggle{border:1px solid var(--border);background:var(--surface);color:var(--ink);border-radius:999px;padding:.35rem .8rem;cursor:pointer;font-size:.8rem;}
  a{color:inherit;}
  .note{display:flex;gap:10px;align-items:flex-start;background:var(--warn-bg);border:1px solid var(--warn-br);color:var(--ink);border-radius:10px;padding:11px 14px;margin:18px 0 4px;font-size:13px;}
  .note b{color:var(--warn);}
  .selo{margin:14px 0 0;display:grid;gap:8px;}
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
  table.matrix td.ep a{text-decoration:none;}
  table.matrix td.ep a:hover{text-decoration:underline;}
  table.matrix td.ep .recurso{display:block;font-family:var(--sans);font-size:10.5px;color:var(--muted);}
  table.matrix td.ep .recurso.fora{color:var(--crit);}
  table.matrix tbody tr:hover td{background:color-mix(in srgb,var(--accent) 5%,transparent);}
  table.matrix th.sum,table.matrix td.rowsum{text-align:center;border-left:1px solid var(--border);font-variant-numeric:tabular-nums;font-size:12px;padding:0 10px;white-space:nowrap;}
  td.rowsum.ok{color:var(--ok);font-weight:600;} td.rowsum.warn{color:var(--warn);font-weight:600;} td.rowsum.crit{color:var(--crit);font-weight:600;}
  .catcol{cursor:help;}
  .cell{display:flex;align-items:center;justify-content:center;height:34px;}
  .chip{width:24px;height:24px;border-radius:7px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;border:1px solid transparent;cursor:help;text-decoration:none;}
  .chip.ap{background:var(--ok-bg);color:var(--ok);border-color:var(--ok-br);}
  .chip.de{background:var(--warn-bg);color:var(--warn);border-color:var(--warn-br);}
  .chip.cob{background:var(--ok-bg);color:var(--ok);border-color:var(--ok-br);}
  .chip.fa{background:var(--crit);color:#fff;border-color:var(--crit);}
  .chip.la{background:var(--crit-bg);color:var(--crit);border-color:var(--crit-br);}
  .chip.na{background:var(--na-bg);color:var(--na);border-color:var(--na-br);}
  .chip.none{color:var(--border);}
  .legend{display:flex;flex-wrap:wrap;gap:16px;margin:2px 0 12px;font-size:12.5px;color:var(--ink-2);}
  .legend .it{display:flex;align-items:center;gap:7px;}
  .cats{display:grid;grid-template-columns:repeat(auto-fill,minmax(330px,1fr));gap:10px;}
  .catcard{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:12px 14px;}
  .catcard .id{font-family:var(--mono);font-size:12px;font-weight:700;color:var(--accent);}
  .catcard .nm{font-weight:600;font-size:13px;margin:1px 0 3px;}
  .catcard .ds{color:var(--muted);font-size:12.5px;}
  table.lista{border-collapse:collapse;width:100%;margin-top:4px;}
  table.lista th{text-align:left;font-size:11px;color:var(--muted);font-weight:600;padding:.4rem .55rem;border-bottom:1px solid var(--border);}
  table.lista td{border-bottom:1px solid var(--border);padding:.4rem .55rem;text-align:left;font-size:.85rem;vertical-align:top;}
  table.lista.just td:last-child{white-space:normal;}
  .group{background:var(--surface);border:1px solid var(--border);border-radius:12px;margin-bottom:10px;overflow:hidden;scroll-margin-top:12px;}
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
      ${provHtml}
    </div>
    <button class="toggle" id="tema" type="button">Tema claro/escuro</button>
  </header>

  <div class="note"><span>⚠️</span><div>
    <b>A matriz é o mapa de cobertura, não de aprovação.</b> Uma célula
    <b style="color:var(--ok)">verde</b> significa que <b>existe teste</b> para a categoria — não que ele passou.
    A execução real está nos números do topo (<b>aprovadas × declaradas × falharam</b>) e na lista
    <b>Testes declarados</b>. Uma célula <b style="color:var(--crit)">vermelha ✗</b> marca uma categoria com teste
    que <b>falhou</b> — possível defeito do produto: investigar, não mascarar.
  </div></div>

  ${integridadeHtml}
  ${avisos.length ? `<div class="avisos">${avisos.join("")}</div>` : ""}

  <div class="tiles">
    ${tiles}
  </div>
  <div class="bar">${barra}</div>
  <div class="barleg">${barleg}</div>

  <h2>Matriz endpoint × categoria</h2>
  <p class="h2sub">Cobertura por categoria: tem teste, quebrou, falta ou não se aplica. A última coluna mostra categorias com teste / esperadas. Clique numa célula para ir aos testes do endpoint.</p>
  <div class="legend">
    <span class="it"><span class="chip cob">✓</span> coberta (tem teste)</span>
    <span class="it"><span class="chip fa">✗</span> falhou (teste quebrou)</span>
    <span class="it"><span class="chip la">✕</span> lacuna (sem teste)</span>
    <span class="it"><span class="chip na">–</span> não se aplica</span>
    <span class="it"><span class="chip none">·</span> não esperada</span>
  </div>
  <div class="scroll"><table class="matrix"><thead><tr><th class="ep">Endpoint</th>${cabecalhoCats}<th class="sum" title="categorias com teste / esperadas">cob./esp.</th></tr></thead><tbody>${corpo}</tbody></table></div>

  <h2>O que é cada categoria</h2>
  <p class="h2sub">O catálogo aplicado a cada endpoint. A coluna da matriz usa o número; aqui está o significado.</p>
  <div class="cats">${glossario}</div>

  ${justificativasSecao}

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
