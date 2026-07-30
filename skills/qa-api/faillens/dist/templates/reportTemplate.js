"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reportTemplate = reportTemplate;
const clientScript_1 = require("./clientScript");
const styles_1 = require("./styles");
function escapeHtml(value) {
    return value.replace(/[&<>"']/g, (character) => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    })[character] || character);
}
function safeEmbeddedJson(value) {
    return JSON.stringify(value)
        .replace(/</g, "\\u003c")
        .replace(/\u2028/g, "\\u2028")
        .replace(/\u2029/g, "\\u2029");
}
function formatDate(iso) {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime()))
        return iso;
    const pad = (value) => String(value).padStart(2, "0");
    return `${pad(parsed.getDate())}/${pad(parsed.getMonth() + 1)}/${parsed.getFullYear()} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}
const icon = (path) => `<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24">${path}</svg></span>`;
const moonIcon = icon('<path d="M12 3a6 6 0 0 0 9 7.5A9 9 0 1 1 12 3Z"></path>');
const sunIcon = icon('<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2"></path><path d="M12 20v2"></path><path d="m4.93 4.93 1.41 1.41"></path><path d="m17.66 17.66 1.41 1.41"></path><path d="M2 12h2"></path><path d="M20 12h2"></path><path d="m6.34 17.66-1.41 1.41"></path><path d="m19.07 4.93-1.41 1.41"></path>');
const searchIcon = icon('<circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path>');
const chevronLeftIcon = icon('<polyline points="15 6 9 12 15 18"></polyline>');
// Paleta do consumidor: vira um bloco de tokens depois do CSS padrao.
// Sanitizamos nome e valor porque isso entra numa folha de estilo inline.
function paletaDoProjeto(cores) {
    if (!cores || typeof cores !== "object")
        return "";
    const declaracoes = Object.entries(cores)
        .filter(([nome, valor]) => /^[a-z][a-z0-9-]*$/i.test(nome) && typeof valor === "string" && /^[#a-z0-9(),.%\s-]+$/i.test(valor))
        .map(([nome, valor]) => `  --${nome}: ${valor.trim()};`);
    if (!declaracoes.length)
        return "";
    return `\n<style>:root,\n[data-theme="light"],\n[data-theme="dark"] {\n${declaracoes.join("\n")}\n}</style>`;
}
function reportTemplate(report) {
    const project = report.project?.name || report.specs[0]?.specPath || "Projeto Cypress";
    // Carimbamos data-theme apenas quando o projeto escolheu um tema. Sem escolha,
    // a página segue a preferência do sistema e o botão continua podendo trocar.
    const temaFixo = report.theme === "light" || report.theme === "dark" ? report.theme : null;
    const meta = [formatDate(report.generatedAt), report.project?.branch, `faillens ${report.tool.version}`]
        .filter(Boolean).join(" · ");
    const total = report.summary.tests || 0;
    const proporcaoOk = total ? (report.summary.passed / total) * 100 : 0;
    const proporcaoFalha = total ? (report.summary.failed / total) * 100 : 0;
    const marca = project.trim().charAt(0).toUpperCase() || "F";
    // A logo do projeto entra como <img>: nesse contexto o navegador não executa
    // script embutido no SVG. Sem logo declarada, fica o selo com a inicial.
    const selo = report.logo
        ? `<img class="marca-logo" src="${escapeHtml(report.logo)}" alt="${escapeHtml(project)}">`
        : `<span class="marca-selo" aria-hidden="true">${escapeHtml(marca)}</span>`;
    return `<!doctype html>
<html lang="pt-BR"${temaFixo ? ` data-theme="${temaFixo}"` : ""}>
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline' data:; font-src data:; img-src 'self' data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'">
  <meta name="generator" content="FailLens ${escapeHtml(String(report.tool.version))}">
  <title>${escapeHtml(project)} · FailLens</title>
  <style>${styles_1.styles}</style>${paletaDoProjeto(report.cores)}
</head>
<body>
  <div class="page">
    <div class="report-shell">
      <header class="topbar">
        <div class="marca-bloco">
          ${selo}
          <div>
            <h1 class="report-title">FailLens</h1>
            <p class="topbar-meta"><span class="topbar-projeto">${escapeHtml(project)}</span> · ${escapeHtml(meta)} <span id="capture-age" class="capture-age"></span></p>
          </div>
        </div>
        <div class="metrics-row">
          <button id="theme-toggle" class="icon-btn" aria-label="Alternar tema" title="Alternar tema"><span class="theme-symbol icon-sun">${sunIcon}</span><span class="theme-symbol icon-moon">${moonIcon}</span></button>
        </div>
      </header>
      <section class="resumo" aria-label="Resumo da execução">
        <div class="resumo-tile"><span class="resumo-rotulo">Testes</span><strong class="resumo-valor">${report.summary.tests}</strong></div>
        <div class="resumo-tile"><span class="resumo-rotulo">Falhas</span><strong class="resumo-valor ruim">${report.summary.failed}</strong></div>
        <div class="resumo-tile"><span class="resumo-rotulo">Aprovados</span><strong class="resumo-valor bom">${report.summary.passed}</strong></div>
        <div class="resumo-tile"><span class="resumo-rotulo">Requests</span><strong class="resumo-valor">${report.summary.requests}</strong></div>
        <div class="resumo-barra-bloco">
          <div class="resumo-barra" role="img" aria-label="${Math.round(report.summary.passRate * 10) / 10}% aprovados">
            <i class="ok" style="width:${proporcaoOk}%"></i><i class="ko" style="width:${proporcaoFalha}%"></i>
          </div>
          <span class="resumo-barra-nota">${Math.round(report.summary.passRate * 10) / 10}% aprovados${report.summary.skipped ? ` · ${report.summary.skipped} pulados` : ""}</span>
        </div>
      </section>
      <div class="workspace">
        <aside class="sidebar">
          <div class="sidebar-top-row">
            <div class="sidebar-content search-wrap"><span>${searchIcon}</span><input id="filter" class="search" type="search" placeholder="Buscar teste, endpoint ou tag…" aria-label="Filtrar testes"><button id="clear-filter" class="search-clear" type="button" aria-label="Limpar busca" title="Limpar busca" hidden>×</button></div>
            <button id="sidebar-collapse" class="collapse-btn" aria-label="Recolher menu lateral" title="Recolher menu lateral">${chevronLeftIcon}</button>
          </div>
          <div class="sidebar-content">
            <div class="chips" id="filter-chips">
              <button class="chip active" data-mode="all">Tudo · ${report.summary.tests}</button>
              <button class="chip" data-mode="failed">Falhas · ${report.summary.failed}</button>
              ${report.summary.passed ? `<button class="chip" data-mode="passed">Aprovados · ${report.summary.passed}</button>` : ""}
              ${report.summary.skipped ? `<button class="chip" data-mode="skipped">Pulados · ${report.summary.skipped}</button>` : ""}
            </div>
            <button id="only-failures" class="only-failures-row" aria-pressed="false"><span>Mostrar somente falhas</span><span class="switch-track"><i class="switch-thumb"></i></span></button>
            <div class="expand-all-row"><button id="expand-all" class="expand-all-btn">Expandir tudo</button></div>
            <div id="test-list"></div>
          </div>
        </aside>
        <div class="main-col">
          <main id="detail" class="main"></main>
          <footer class="rodape">
            <span class="rodape-marca">FailLens</span>
            <span class="rodape-sep">·</span>
            <span>created by <b>Marcos Quintino</b></span>
          </footer>
        </div>
      </div>
    </div>
  </div>
  <div id="toast" class="toast" role="status"></div>
  <script id="faillens-data" type="application/json">${safeEmbeddedJson(report)}</script>
  <script>${clientScript_1.clientScript}</script>
</body>
</html>\n`;
}
//# sourceMappingURL=reportTemplate.js.map