"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.styles = void 0;
exports.styles = String.raw `
/* Paleta padrão: teal #06262D, mint #6CCA98, teal escuro #004F51.
   Os neutros têm viés de teal de propósito — cinza puro lê como não-escolhido.
   As semânticas ficam fora do acento da marca: verde de marca e verde de "deu certo"
   significando a mesma coisa tiraria a leitura de relance.
   É só um padrão: o projeto consumidor sobrescreve estes tokens pela opcao "cores"
   no faillens.config.js. O README diz até onde o override alcanca. */
:root {
  color-scheme: light;
  --page: #f2f6f4;
  --shell: #f2f6f4;
  --sidebar: #ffffff;
  --surface: #ffffff;
  --surface-raised: #e9efec;
  --surface-soft: #e9efec;
  --line: #d3deda;
  --line-strong: #c0d0cb;
  --text: #06262d;
  --muted: #3c5a5f;
  --faint: #587173;
  --accent: #004f51;
  --accent-soft: rgba(0, 79, 81, .10);
  --accent-line: rgba(0, 79, 81, .30);
  --on-accent: #eaf3f0;
  --green: #1f7a52;
  --green-soft: rgba(31, 122, 82, .12);
  --green-line: rgba(31, 122, 82, .28);
  --red: #b33b2e;
  --red-soft: rgba(179, 59, 46, .10);
  --red-line: rgba(179, 59, 46, .28);
  --amber: #a84a0a;
  --amber-soft: rgba(168, 74, 10, .10);
  --amber-line: rgba(168, 74, 10, .26);
  --info: #4a5b7a;
  --info-soft: rgba(74, 91, 122, .10);
  --info-line: rgba(74, 91, 122, .26);
  --marca: #06262d;
  --marca-contraste: #eaf3f0;
  --marca-acento: #6cca98;
  --pending: var(--faint);
  --running: var(--accent);
  --flaky: var(--amber);
  --skipped: var(--muted);
  --code: var(--surface-soft);
  --track-faint: rgba(6, 38, 45, .08);
  --divider-faint: rgba(6, 38, 45, .07);
  --shadow-card: 0 1px 3px rgba(6, 38, 45, .07);
  --shadow-drawer: -20px 0 60px rgba(6, 38, 45, .12);
  --shadow-modal: 0 24px 60px rgba(6, 38, 45, .16);
  --shadow-1: var(--shadow-card);
  --shadow-2: var(--shadow-modal);
  /* Sem webfont: o CSP de relatório local bloqueia CDN e a fonte embutida foi
     removida com o corte replay-only. Pilha de sistema evita fallback silencioso. */
  --font-main: ui-sans-serif, -apple-system, "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif;
  --font-code: ui-monospace, "Cascadia Mono", "JetBrains Mono", "SF Mono", Consolas, monospace;
  --mono: var(--font-code);
  --font-ui: var(--font-main);
  --f-display: 680 19px/1.3 var(--font-main);
  --f-h3: 660 15px/1.4 var(--font-main);
  --f-h4: 650 13.5px/1.35 var(--font-main);
  --f-subtitle: 400 11px/1.4 var(--font-main);
  --f-body: 400 13px/1.6 var(--font-main);
  --f-label: 600 11.5px/1.4 var(--font-main);
  --f-micro: 700 10px/1.3 var(--font-main);
  --f-badge: 700 10.5px/1 var(--font-main);
  --f-data-lg: 680 20px/1.15 var(--font-main);
  --f-data: 500 12px/1.7 var(--font-code);
  --f-file: 400 10.5px/1.3 var(--font-code);
  --f-meta: 400 11px/1.4 var(--font-main);
  --f-topbar-title: 650 18px/1.3 var(--font-main);
  --f-metrics: 400 11.5px/1.4 var(--font-main);
  --f-search: 400 13px/1.4 var(--font-main);
  --f-overview-num: 680 20px/1.15 var(--font-main);
  --f-overview-text: 600 11.5px/1.4 var(--font-main);
  --r-xs: 4px;
  --r-sm: 6px;
  --r-md: 8px;
  --r-lg: 10px;
  --r-pill: 999px;
  /* Camadas de tinta sobre a marca. Derivadas do contraste para que um projeto
     que troque --marca por uma cor clara so precise trocar --marca-contraste. */
  --marca-tinta-forte: color-mix(in srgb, var(--marca-contraste) 82%, transparent);
  --marca-tinta-media: color-mix(in srgb, var(--marca-contraste) 72%, transparent);
  --marca-tinta-fraca: color-mix(in srgb, var(--marca-contraste) 58%, transparent);
  --marca-veu: color-mix(in srgb, var(--marca-contraste) 12%, transparent);
  --marca-veu-forte: color-mix(in srgb, var(--marca-contraste) 18%, transparent);
  --sp-1: 4px;
  --sp-2: 8px;
  --sp-3: 12px;
  --sp-4: 16px;
  --sp-5: 20px;
  --sp-6: 24px;
  --sp-8: 40px;
  --sidebar-w: 262px;
  --sidebar-w-collapsed: 54px;
}

/* O escuro segue a preferência do sistema; o botão de tema carimba data-theme
   e vence nos dois sentidos. */
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --page: #04191e;
    --shell: #04191e;
    --sidebar: #08242b;
    --surface: #08242b;
    --surface-raised: #0c2e36;
    --surface-soft: #0c2e36;
    --line: #16414a;
    --line-strong: #1e5560;
    --text: #e7f1ee;
    --muted: #a7c2c2;
    --faint: #739699;
    --accent: #6cca98;
    --accent-soft: rgba(108, 202, 152, .16);
    --accent-line: rgba(108, 202, 152, .34);
    --on-accent: #06262d;
    --green: #6cca98;
    --green-soft: rgba(108, 202, 152, .14);
    --green-line: rgba(108, 202, 152, .30);
    --red: #f08a78;
    --red-soft: rgba(240, 138, 120, .15);
    --red-line: rgba(240, 138, 120, .34);
    --amber: #f2a465;
    --amber-soft: rgba(242, 164, 101, .14);
    --amber-line: rgba(242, 164, 101, .30);
    --info: #a9bbda;
    --info-soft: rgba(169, 187, 218, .14);
    --info-line: rgba(169, 187, 218, .30);
    --marca: #06262d;
    --marca-contraste: #eaf3f0;
    --marca-acento: #6cca98;
    --code: var(--surface-soft);
    --track-faint: rgba(255, 255, 255, .08);
    --divider-faint: rgba(255, 255, 255, .06);
    --shadow-card: 0 1px 4px rgba(0, 0, 0, .28);
    --shadow-drawer: -20px 0 60px rgba(0, 0, 0, .4);
    --shadow-modal: 0 24px 80px rgba(0, 0, 0, .5);
    --shadow-1: var(--shadow-card);
    --shadow-2: var(--shadow-modal);
  }
}

[data-theme="dark"] {
  color-scheme: dark;
  --page: #04191e;
  --shell: #04191e;
  --sidebar: #08242b;
  --surface: #08242b;
  --surface-raised: #0c2e36;
  --surface-soft: #0c2e36;
  --line: #16414a;
  --line-strong: #1e5560;
  --text: #e7f1ee;
  --muted: #a7c2c2;
  --faint: #739699;
  --accent: #6cca98;
  --accent-soft: rgba(108, 202, 152, .16);
  --accent-line: rgba(108, 202, 152, .34);
  --on-accent: #06262d;
  --green: #6cca98;
  --green-soft: rgba(108, 202, 152, .14);
  --green-line: rgba(108, 202, 152, .30);
  --red: #f08a78;
  --red-soft: rgba(240, 138, 120, .15);
  --red-line: rgba(240, 138, 120, .34);
  --amber: #f2a465;
  --amber-soft: rgba(242, 164, 101, .14);
  --amber-line: rgba(242, 164, 101, .30);
  --info: #a9bbda;
  --info-soft: rgba(169, 187, 218, .14);
  --info-line: rgba(169, 187, 218, .30);
  --code: var(--surface-soft);
  --track-faint: rgba(255, 255, 255, .08);
  --divider-faint: rgba(255, 255, 255, .06);
  --shadow-card: 0 1px 4px rgba(0, 0, 0, .28);
  --shadow-drawer: -20px 0 60px rgba(0, 0, 0, .4);
  --shadow-modal: 0 24px 80px rgba(0, 0, 0, .5);
  --shadow-1: var(--shadow-card);
  --shadow-2: var(--shadow-modal);
}

[data-theme="light"] {
  color-scheme: light;
  --page: #f2f6f4;
  --shell: #f2f6f4;
  --sidebar: #ffffff;
  --surface: #ffffff;
  --surface-raised: #e9efec;
  --surface-soft: #e9efec;
  --line: #d3deda;
  --line-strong: #c0d0cb;
  --text: #06262d;
  --muted: #3c5a5f;
  --faint: #587173;
  --accent: #004f51;
  --accent-soft: rgba(0, 79, 81, .10);
  --accent-line: rgba(0, 79, 81, .30);
  --on-accent: #eaf3f0;
  --green: #1f7a52;
  --green-soft: rgba(31, 122, 82, .12);
  --green-line: rgba(31, 122, 82, .28);
  --red: #b33b2e;
  --red-soft: rgba(179, 59, 46, .10);
  --red-line: rgba(179, 59, 46, .28);
  --amber: #a84a0a;
  --amber-soft: rgba(168, 74, 10, .10);
  --amber-line: rgba(168, 74, 10, .26);
  --info: #4a5b7a;
  --info-soft: rgba(74, 91, 122, .10);
  --info-line: rgba(74, 91, 122, .26);
  --code: var(--surface-soft);
  --track-faint: rgba(6, 38, 45, .08);
  --divider-faint: rgba(6, 38, 45, .07);
  --shadow-card: 0 1px 3px rgba(6, 38, 45, .07);
  --shadow-drawer: -20px 0 60px rgba(6, 38, 45, .12);
  --shadow-modal: 0 24px 60px rgba(6, 38, 45, .16);
  --shadow-1: var(--shadow-card);
  --shadow-2: var(--shadow-modal);
}
* { box-sizing: border-box; }
::selection { background: var(--accent-soft); }
@media (prefers-reduced-motion: reduce) {
  * { animation-duration: .001ms !important; transition-duration: .001ms !important; }
}
html { min-width: 320px; background: var(--page); height: 100%; }
body { margin: 0; height: 100%; overflow: hidden; color: var(--text); background: var(--page); font-family: var(--font-main); font-size: 13px; }
button, input { font: inherit; }
button { color: inherit; }
.icon { width: 15px; height: 15px; display: inline-block; flex: 0 0 auto; vertical-align: -3px; }
.icon svg { width: 100%; height: 100%; display: block; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; fill: none; }
.page { height: 100%; }
.report-shell { height: 100%; display: flex; flex-direction: column; background: var(--shell); }
.topbar { flex: 0 0 auto; padding: 14px var(--sp-6); display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 20px; border-bottom: 1px solid var(--line); }
.detail-meta, .detail-state, .chips, .spec-heading, .assertion-title, .request-top, .code-head { display: flex; align-items: center; }
.report-title { margin: 0; font: var(--f-topbar-title); letter-spacing: -.02em; }
.topbar-meta { margin: 3px 0 0; color: var(--muted); font: var(--f-meta); }
.metrics-row { display: flex; align-items: center; gap: 14px; }
.icon-sun, .icon-moon { display: none; }
.icon-moon { display: inline-flex; }
@media (prefers-color-scheme: dark) {
  .icon-moon { display: none; }
  .icon-sun { display: inline-flex; }
}
[data-theme="dark"] .icon-sun { display: inline-flex; }
[data-theme="dark"] .icon-moon { display: none; }
[data-theme="light"] .icon-moon { display: inline-flex; }
[data-theme="light"] .icon-sun { display: none; }
.button { min-height: 34px; display: inline-flex; align-items: center; gap: var(--sp-2); padding: var(--sp-2) var(--sp-3); border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-soft); color: var(--text); font: var(--f-label); cursor: pointer; transition: all .15s ease-out; }
.button:hover { border-color: var(--accent); color: var(--text); }
.button:active { transform: scale(.98); }
.button:focus-visible, .chip:focus-visible, .copy-button:focus-visible, .request-curl:focus-visible, .debug-tab:focus-visible, .replay-btn:focus-visible, .replay-inner-tab:focus-visible, .replay-request-item:focus-visible, .test-item:focus-visible, .spec-heading:focus-visible, .passed-toggle:focus-visible, .more-btn:focus-visible, .evidence-link:focus-visible, .expand-btn:focus-visible, .fl-modal-close:focus-visible, .icon-btn:focus-visible, .drawer-close:focus-visible, .collapse-btn:focus-visible, .search-clear:focus-visible { outline: 0; box-shadow: 0 0 0 2px var(--accent-soft), 0 0 0 1px var(--accent); }
.theme-symbol { color: var(--muted); }
.icon-btn { width: 34px; height: 34px; border: 1px solid var(--line); background: var(--surface-soft); border-radius: var(--r-md); display: grid; place-items: center; cursor: pointer; }
.icon-btn:hover { border-color: var(--accent); }
.workspace { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: var(--sidebar-w) minmax(0, 1fr); transition: grid-template-columns .18s ease-out; }
.report-shell.sidebar-collapsed .workspace { grid-template-columns: var(--sidebar-w-collapsed) minmax(0, 1fr); }
.sidebar { min-height: 0; overflow-y: auto; overflow-x: hidden; padding: var(--sp-3); border-right: 1px solid var(--line); background: var(--sidebar); }
.report-shell.sidebar-collapsed .sidebar { padding: var(--sp-4) var(--sp-2); overflow: visible; }
.report-shell.sidebar-collapsed .sidebar-content { display: none; }
.sidebar-top-row { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.collapse-btn { flex-shrink: 0; width: 36px; height: 36px; border: 1px solid var(--line); background: var(--surface); border-radius: var(--r-md); display: grid; place-items: center; cursor: pointer; }
.collapse-btn:hover { border-color: var(--accent); }
.search-wrap { position: relative; flex: 1; min-width: 0; height: 36px; display: flex; align-items: center; gap: var(--sp-2); padding: 0 30px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); }
.search-wrap:focus-within { border-color: var(--accent); box-shadow: 0 0 0 2px var(--accent-soft), 0 0 0 1px var(--accent); }
.search-wrap > span { position: absolute; left: 9px; top: 50%; transform: translateY(-50%); color: var(--faint); }
.search { width: 100%; border: 0; outline: 0; background: transparent; color: var(--text); font: var(--f-search); }
.search::placeholder { color: var(--faint); }
.search-clear { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); width: 22px; height: 22px; display: grid; place-items: center; border: 0; border-radius: 50%; background: transparent; color: var(--faint); font: var(--f-label); cursor: pointer; }
.search-clear:hover { background: var(--surface-soft); color: var(--text); }
.search-clear[hidden] { display: none; }
.chips { gap: 6px; margin: 12px 0 12px; flex-wrap: wrap; }
.chip { padding: 5px 8px; border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface); color: var(--muted); font: var(--f-badge); font-family: var(--font-main); font-weight: 700; cursor: pointer; white-space: nowrap; flex-shrink: 0; }
.chip:hover { border-color: var(--line-strong); color: var(--text); }
.chip.active[data-mode="failed"] { border-color: var(--red-line); background: var(--red-soft); color: var(--red); }
.chip.active[data-mode="all"] { border-color: var(--accent-line); background: var(--accent-soft); color: var(--accent); }
.chip.active[data-mode="passed"] { border-color: var(--green-line); background: var(--green-soft); color: var(--green); }
.chip.active[data-mode="skipped"] { border-color: var(--amber-line); background: var(--amber-soft); color: var(--amber); }
.only-failures-row { width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 10px; margin: 2px 0 10px; padding: 8px 2px 12px; border: 0; border-bottom: 1px solid var(--line); background: transparent; color: var(--muted); font: 400 10.5px/1.4 var(--font-main); cursor: pointer; }
.switch-track { position: relative; width: 30px; height: 17px; flex: 0 0 auto; border: 1px solid var(--line); border-radius: var(--r-pill); background: var(--surface-soft); transition: all .15s ease-out; }
.switch-thumb { position: absolute; left: 2px; top: 2px; width: 11px; height: 11px; border-radius: 50%; background: var(--faint); transition: left .15s ease-out, background .15s ease-out; }
.only-failures-row[aria-pressed="true"] .switch-track { border-color: var(--red-line); background: var(--red-soft); }
.only-failures-row[aria-pressed="true"] .switch-thumb { left: 16px; background: var(--red); }
.expand-all-row { display: flex; justify-content: flex-end; margin-bottom: 10px; }
.expand-all-btn { padding: 0; border: 0; background: transparent; color: var(--accent); font: var(--f-label); font-size: 10.5px; font-weight: 700; cursor: pointer; }
.expand-all-btn:hover { text-decoration: underline; }
.spec-group { margin: 0 0 18px; padding-top: 14px; border-top: 1px solid var(--divider-faint); }
.spec-group:first-child { padding-top: 0; border-top: 0; }
.spec-group:last-child { margin-bottom: 4px; }
.spec-heading { width: 100%; justify-content: flex-start; gap: 0; margin: 0 0 4px; padding: 5px 8px 6px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--muted); cursor: pointer; user-select: none; transition: background .12s ease; }
.spec-heading:hover { background: var(--surface); }
.spec-chev { display: inline-block; margin-right: 7px; color: var(--muted); font: var(--f-label); transition: transform .2s ease, color .12s ease; }
.spec-group.collapsed .spec-chev { transform: rotate(-90deg); }
.spec-heading:hover .spec-name, .spec-heading:hover .spec-chev { color: var(--text); }
.spec-name { overflow: hidden; font: var(--f-badge); font-weight: 800; font-family: var(--font-main); letter-spacing: .06em; text-transform: uppercase; text-overflow: ellipsis; white-space: nowrap; }
.cnt-s { color: var(--amber); }
.spec-counts { margin-left: auto; display: inline-flex; align-items: center; gap: 8px; font: var(--f-badge); letter-spacing: .02em; white-space: nowrap; flex-shrink: 0; }
.spec-counts .cnt-f { color: var(--red); display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; flex-shrink: 0; }
.spec-counts .cnt-p { color: var(--green); display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; flex-shrink: 0; }
.spec-counts .cnt-p.zero { color: var(--muted); }
.spec-counts .cnt-s { color: var(--amber); display: inline-flex; align-items: center; gap: 3px; white-space: nowrap; flex-shrink: 0; }
.spec-group.collapsed > .test-item, .spec-group.collapsed > .passed-toggle { display: none; }

/* ---- Legenda do print ----
   So existe dentro da imagem gerada. Sem ela o desenvolvedor recebe dois JSON
   sem saber de que teste vieram, e devolve a pergunta. */
.print-legenda {
  grid-column: 1 / -1; padding: 10px 13px; margin-bottom: 2px;
  border-radius: var(--r-md); background: var(--surface); border: 1px solid var(--line);
}
.print-legenda b { display: block; font: var(--f-h4); color: var(--text); }
.print-legenda span { font-family: var(--mono); font-size: 11.5px; color: var(--faint); }
/* A raiz do SVG nao herda o fundo da pagina: sem isto o print sai transparente
   e fica ilegivel colado sobre fundo claro. */
.print-raiz { background: var(--shell); padding: 12px; }

/* ---- Renovar token ----
   Fica logo abaixo do token atual porque e ali que a pessoa esta olhando
   quando descobre que ele expirou. */
.renovar-token { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-top: 10px; }
.renovar-lista { display: flex; gap: 6px; flex-wrap: wrap; }
.renovar-status { font-size: 11.5px; color: var(--faint); }
.renovar-status.bom { color: var(--green); }
.renovar-status.ruim { color: var(--red); }
/* Sem candidata o bloco vira explicacao, nao botao morto: dizer por que nao da
   e o que fazer vale mais que um controle desabilitado sem motivo aparente. */
.renovar-token.vazio {
  display: block; padding: 9px 11px; border-radius: var(--r-sm);
  background: var(--surface-raised); font-size: 11.5px; color: var(--muted); line-height: 1.55;
}
.renovar-token.vazio b { display: block; color: var(--text); margin-bottom: 2px; }
.renovar-token.vazio code {
  font-family: var(--mono); font-size: 11px; color: var(--text);
  background: var(--code); padding: 1px 4px; border-radius: var(--r-xs);
}

/* ---- Nivel da API acima do arquivo ----
   Sem isso a lateral repete os mesmos nomes de arquivo (crud/validacoes/
   seguranca) uma vez por recurso e nao da para saber de qual API e cada um. */
.grupo-api { margin: 0 0 6px; }
.grupo-heading {
  width: 100%; display: flex; align-items: center; gap: 0;
  padding: 7px 8px; margin-bottom: 2px; border: 0; border-radius: var(--r-sm);
  background: transparent; color: var(--text); cursor: pointer; user-select: none;
  transition: background .12s ease;
}
.grupo-heading:hover { background: var(--surface); }
.grupo-heading:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.grupo-chev { display: inline-block; margin-right: 7px; color: var(--faint); font: var(--f-label); transition: transform .2s ease; }
.grupo-api.collapsed .grupo-chev { transform: rotate(-90deg); }
.grupo-api.collapsed .grupo-corpo { display: none; }
.grupo-nome {
  overflow: hidden; font: var(--f-h4); font-weight: 700; letter-spacing: -.01em;
  text-overflow: ellipsis; white-space: nowrap;
}
/* Respiro entre o nome e a contagem: rotulo longo (uma pasta aninhada, por
   exemplo) encosta no numero e as duas informacoes viram uma so. */
.grupo-heading .spec-counts { margin-left: auto; padding-left: 10px; }
/* O recuo e o que faz a hierarquia ser lida sem esforco; a linha a esquerda
   amarra os arquivos ao grupo quando a lista fica longa. */
.grupo-corpo { padding-left: 11px; margin-left: 8px; border-left: 1px solid var(--divider-faint); }
.grupo-corpo .spec-group { margin-bottom: 8px; padding-top: 8px; }
.grupo-corpo .spec-group:first-child { padding-top: 2px; }
.test-item { width: 100%; min-height: 44px; position: relative; display: grid; grid-template-columns: 10px minmax(0,1fr) auto; align-items: center; gap: var(--sp-2); margin: 2px 0; padding: 9px 10px; overflow: hidden; border: 1px solid transparent; border-radius: var(--r-sm); background: transparent; color: var(--text); text-align: left; cursor: pointer; transition: all .15s ease-out; }
.test-item:hover { background: var(--surface-raised); }
.test-item.active { background: var(--surface); border-left: 3px solid var(--red); padding-left: 8px; }
.test-item.active::before { content: none; }
.test-item.active.passed { background: var(--surface); border-left-color: var(--green); }
.test-item.active.skipped { border-left-color: var(--amber); }
.test-item.is-hidden { display: none; }
.status-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
.status-dot.failed { background: var(--red); box-shadow: 0 0 0 3px var(--red-soft); }
.status-dot.passed { background: var(--green); }
.status-dot.skipped { background: var(--amber); }
.test-title { overflow: hidden; font: var(--f-label); font-weight: 600; line-height: 1.35; text-overflow: ellipsis; }
.test-duration { color: var(--faint); font: var(--f-file); }
.passed-toggle { width: 100%; display: flex; align-items: center; gap: 7px; margin: 2px 0; padding: 8px 10px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--accent); font: var(--f-label); cursor: pointer; text-align: left; }
.passed-toggle:hover { background: var(--surface); }
.main { min-width: 0; min-height: 0; overflow-y: auto; padding: 22px 32px 60px; background: var(--shell); }
.empty-state { min-height: 50vh; display: grid; place-items: center; color: var(--muted); text-align: center; font: var(--f-body); }
.detail-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 20px; margin-bottom: 16px; }
.detail-head-left { min-width: 0; flex: 1 1 auto; }
.detail-head-left h2 { margin: 0; min-width: 0; max-width: 620px; font: var(--f-display); letter-spacing: -.02em; }
.detail-head-right { display: flex; flex-direction: column; align-items: flex-end; gap: 10px; flex-shrink: 0; }
.detail-meta { display: flex; align-items: center; gap: 9px; margin: 5px 0 0; color: var(--muted); font: var(--f-meta); flex-wrap: wrap; }
.badge { padding: 5px 10px; border-radius: var(--r-pill); font: var(--f-badge); letter-spacing: .03em; white-space: nowrap; flex-shrink: 0; }
.badge.failed { color: var(--red); background: var(--red-soft); border: 1px solid var(--red-line); }
.badge.passed { color: var(--green); background: var(--green-soft); border: 1px solid var(--green-line); }
.badge.skipped { color: var(--amber); background: var(--amber-soft); border: 1px solid var(--amber-line); }
.endpoint { font-family: var(--font-code); }
.endpoint .method { color: var(--text); font-weight: 700; }
.status-chip { border-radius: var(--r-xs); padding: 1px 7px; font: var(--f-badge); font-size: 11.5px; white-space: nowrap; flex-shrink: 0; }
.status-chip.ok { border: 1px solid var(--green-line); color: var(--green); background: var(--green-soft); }
.section-card, .panel, .card { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); box-shadow: var(--shadow-card); }
.card-body { padding: var(--sp-4); }
.sequence { min-width: 640px; display: flex; flex-direction: column; gap: 4px; }
.copy-button { display: inline-flex; align-items: center; justify-content: center; gap: var(--sp-1); padding: 6px 10px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: var(--muted); font: var(--f-label); cursor: pointer; transition: all .15s ease-out; }
.copy-button:hover { border-color: var(--accent); color: var(--text); }
.copy-button:active { transform: scale(.98); }
.copy-button.mini { padding: 3px 5px; border-color: transparent; font-weight: 400; display: inline-flex; align-items: center; justify-content: center; }
.copy-button.primary { width: 100%; padding: 9px 14px; border-color: var(--accent); background: var(--accent); color: var(--on-accent); font: var(--f-label); font-weight: 700; }
.copy-button.secondary { width: 100%; padding: 9px 14px; background: var(--surface-soft); color: var(--text); font-weight: 700; }
.copy-button.copied, .request-curl.copied { border-color: var(--green-line) !important; background: var(--green-soft) !important; color: var(--green) !important; transform: scale(.97); }
.copy-check { display: inline-block; animation: copy-pop .28s ease; }
@keyframes copy-pop { 0% { transform: scale(.4); opacity: 0; } 70% { transform: scale(1.25); } 100% { transform: scale(1); opacity: 1; } }
@keyframes panel-fade { 0% { opacity: 0; } 100% { opacity: 1; } }
pre { margin: 0; padding: var(--sp-4); overflow-x: auto; overflow-y: auto; background: var(--code); color: var(--text); font: var(--f-data); white-space: pre; }
.icon-wrap { width: 26px; height: 26px; border-radius: var(--r-sm); display: grid; place-items: center; background: transparent; border: 1px solid var(--line); color: var(--muted); cursor: pointer; padding: 0; margin-left: auto; transition: border-color .15s ease-out, color .15s ease-out, background .15s ease-out, transform .15s ease-out; }
.icon-wrap:hover { border-color: var(--accent); color: var(--text); background: var(--surface); }
.icon-wrap:active { transform: scale(.98); }
.icon-wrap.tight { margin-left: 0; }
.empty-note { color: var(--muted); font: var(--f-label); }
.replay-input, .replay-textarea { width: 100%; min-width: 0; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--code); color: var(--text); font: var(--f-file); line-height: 1.5; }
.replay-textarea { min-height: 92px; padding: 10px; resize: vertical; }
.replay-textarea.body { min-height: 150px; }
.replay-note { grid-column: 1 / -1; margin: 0; color: var(--muted); font: var(--f-subtitle); line-height: 1.45; }
.copy-button.compact { width: auto; min-width: 88px; padding: 8px 12px; }
.replay-collection, .replay-editor, .replay-diagnostics { min-width: 0; min-height: 520px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface); box-shadow: var(--shadow-card); }
.replay-collection, .replay-diagnostics { padding: 14px; }
.replay-diagnostics { grid-column: 1 / -1; min-height: 0; }
.replay-inner-tabs { display: flex; gap: 8px; margin-bottom: 10px; }
.replay-inner-tab { min-width: 78px; padding: 8px 13px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--surface-soft); color: var(--muted); font: var(--f-label); cursor: pointer; }
.replay-inner-tab:hover { border-color: var(--line-strong); color: var(--text); }
.replay-inner-tab.active { border-color: var(--accent); background: var(--accent-soft); color: var(--text); font-weight: 800; }
.replay-tab-panel { display: grid; gap: 12px; padding: 12px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--surface-soft); }
.replay-panel-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.replay-panel-head b { color: var(--text); font: var(--f-label); font-weight: 800; }
.replay-panel-head span { padding: 2px 8px; border: 1px solid var(--line-strong); border-radius: var(--r-pill); color: var(--muted); font: var(--f-badge); }
.replay-editor-area { min-height: 260px; resize: vertical; background: var(--code); }
.replay-editor-area.body { min-height: 248px; }
.replay-token-field { display: grid; gap: 8px; }
.replay-token-field > span { color: var(--faint); font: var(--f-file); }
.replay-token-input { min-height: 86px; resize: vertical; background: var(--code); }
.replay-token-preview { min-height: 72px; display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--code); }
.replay-token-preview span { min-width: 0; flex: 1; overflow: hidden; color: var(--text); font: var(--f-file); text-overflow: ellipsis; white-space: nowrap; }
.replay-token-actions { display: flex; gap: 8px; }
.diagnosis-title { margin: 0 0 8px; font: var(--f-h3); }
.diagnosis-body { margin: 0 0 14px; color: var(--muted); font: var(--f-body); }

.toast { position: fixed; right: 24px; bottom: 24px; z-index: 220; display: flex; align-items: center; gap: 8px; padding: 10px 14px; border: 1px solid var(--green-line); border-radius: var(--r-md); background: var(--surface); color: var(--text); box-shadow: var(--shadow-modal); opacity: 0; transform: translateY(8px); pointer-events: none; transition: opacity .15s ease, transform .18s cubic-bezier(.2,.8,.2,1); }
.toast.show { opacity: 1; transform: translateY(0); }
.toast-check { width: 19px; height: 19px; display: grid; place-items: center; border-radius: 50%; background: var(--green-soft); color: var(--green); font-weight: 800; animation: copy-pop .28s ease; }
.more-chev { display: inline-block; transition: transform .2s ease; }

@media (max-width: 1260px) {
  .topbar { grid-template-columns: minmax(220px,1fr) auto; }
  .main { padding: var(--sp-4); }
  .replay-v2-grid { grid-template-columns: minmax(220px,.8fr) minmax(360px,1.35fr); }
  .replay-diagnostics { grid-column: 1 / -1; min-height: 0; }
}
@media (max-width: 960px) {
  .topbar { grid-template-columns: 1fr; gap: 12px; }
  .metrics-row { justify-content: flex-start; flex-wrap: wrap; }
  :root { --sidebar-w: 260px; }
  .metrics-grid, .overview-strip { grid-template-columns: 1fr 1fr; }
  .analysis-grid, .selected-grid, .support-row, .code-grid, .two-col, .replay-v2-grid { grid-template-columns: 1fr; }
  .replay-json-grid { grid-template-columns: 1fr; }
  .sequence-head { display: block; }
  .replay-collection, .replay-editor, .replay-diagnostics { min-height: 0; }
  .replay-actionbar { flex-wrap: wrap; }
  .replay-btn.reset { margin-left: 0; }
}
@media (max-width: 720px) {
  .topbar { padding: 12px 16px; }
  .workspace { display: block; overflow-y: auto; }
  .sidebar, .main { overflow: visible; height: auto; }
  .sidebar { border-right: 0; border-bottom: 1px solid var(--line); }
  .main { padding: 16px 14px 40px; }
  .detail-head { flex-direction: column; align-items: flex-start; gap: 12px; }
  .detail-head-right { align-items: flex-start; }
  .debug-tabs { width: 100%; }
  .debug-tab { flex: 1; }
  .replay-actionbar, .replay-inner-tabs { width: 100%; }
  .replay-btn, .replay-inner-tab { flex: 1 1 auto; }
  .replay-url-row { grid-template-columns: 1fr; }
  .replay-expected { justify-self: start; }
  .replay-metric-strip { grid-template-columns: 1fr 1fr; }
  .copy-button.primary { width: 100%; margin-left: 0; }
  .evidence-heading, .evidence-screenshot-head, .evidence-empty { align-items: stretch; flex-direction: column; }
  .evidence-link { text-align: center; }
  .drawer { width: 100vw; }
}
@media (max-width: 440px) {
  .metrics-grid, .overview-strip { grid-template-columns: 1fr; }
  .metrics-text { white-space: normal; line-height: 1.6; }
}
@media (max-width: 760px) { .assertion-list.two-col { grid-template-columns: 1fr; } }

/* ================= Marca e faixa de resumo ================= */

/* A topbar usa o teal da marca nos dois temas: e a unica superficie que nao
   inverte, para o cabecalho continuar reconhecivel. */
.topbar {
  background: var(--marca);
  color: var(--marca-contraste);
  border-bottom: 1px solid var(--marca-veu);
}
.marca-bloco { display: flex; align-items: center; gap: 11px; min-width: 0; }
.marca-selo {
  width: 27px; height: 27px; flex: none; display: grid; place-items: center;
  border-radius: var(--r-sm); background: var(--marca-acento);
  color: var(--marca); font-weight: 800; font-size: 13px; letter-spacing: -.03em;
}
/* Logo do projeto consumidor. Altura fixa e largura livre porque cada marca tem
   sua proporcao; o teto de largura impede que um lockup deitado empurre o titulo. */
.marca-logo {
  height: 30px; width: auto; max-width: 160px; flex: none;
  display: block; object-fit: contain;
}
.topbar .report-title { color: var(--marca-contraste); }
.topbar .topbar-meta { color: var(--marca-tinta-fraca); }
.topbar-projeto { color: var(--marca-tinta-forte); font-weight: 600; }
.topbar .icon-btn { color: var(--marca-tinta-media); border-color: var(--marca-veu-forte); background: transparent; }
.topbar .icon-btn:hover { background: var(--marca-veu); color: var(--marca-contraste); }
.capture-age {
  font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: var(--r-pill);
  background: var(--marca-veu); color: var(--marca-tinta-forte);
}

.resumo {
  flex: 0 0 auto; display: flex; align-items: stretch; gap: 0;
  padding: 0 var(--sp-6); background: var(--surface);
  border-bottom: 1px solid var(--line); overflow-x: auto;
}
.resumo-tile {
  flex: none; padding: 11px var(--sp-6) 11px 0; margin-right: var(--sp-6);
  border-right: 1px solid var(--divider-faint);
}
.resumo-tile:last-of-type { border-right: 0; }
.resumo-rotulo {
  display: block; font-size: 10.5px; font-weight: 700; letter-spacing: .09em;
  text-transform: uppercase; color: var(--faint);
}
.resumo-valor {
  display: block; font: var(--f-overview-num); letter-spacing: -.02em;
  margin-top: 1px; font-variant-numeric: tabular-nums;
}
.resumo-valor.ruim { color: var(--red); }
.resumo-valor.bom { color: var(--green); }
.resumo-barra-bloco {
  flex: 1; min-width: 170px; display: flex; flex-direction: column;
  justify-content: center; padding: 11px 0;
}
.resumo-barra { height: 6px; border-radius: var(--r-xs); background: var(--surface-raised); overflow: hidden; display: flex; }
.resumo-barra i { display: block; height: 100%; }
.resumo-barra .ok { background: var(--green); }
.resumo-barra .ko { background: var(--red); }
.resumo-barra-nota { font-size: 11.5px; color: var(--faint); margin-top: 5px; font-variant-numeric: tabular-nums; }

@media (max-width: 720px) {
  .resumo { padding: 0 var(--sp-4); }
  .resumo-tile { padding-right: var(--sp-4); margin-right: var(--sp-4); }
}

/* ================= Replay: veredito, sequencia e paineis ================= */

.replay-shell { display: flex; flex-direction: column; gap: 14px; }

/* ---- Cabecalho de card ----
   Titulo a esquerda, nota a direita, numa linha so. */
.card-head {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px; border-bottom: 1px solid var(--line);
}
.card-head-title { margin: 0; font: var(--f-h3); letter-spacing: -.01em; color: var(--text); }
.card-head-sub { margin-left: auto; font-size: 11.5px; color: var(--faint); text-align: right; }

/* ---- Veredito ---- */
.veredito {
  display: grid; grid-template-columns: auto 1fr auto; gap: 15px; align-items: center;
  padding: 13px 15px; border-radius: var(--r-lg);
  background: var(--vd-soft); border: 1px solid var(--vd-line);
  --vd: var(--red); --vd-soft: var(--red-soft); --vd-line: var(--red-line);
}
.veredito[data-estado="corrigido"] { --vd: var(--green); --vd-soft: var(--green-soft); --vd-line: var(--green-line); }
.veredito[data-estado="mudou"] { --vd: var(--amber); --vd-soft: var(--amber-soft); --vd-line: var(--amber-line); }
.veredito[data-estado="duvida"] { --vd: var(--info); --vd-soft: var(--info-soft); --vd-line: var(--info-line); }
.veredito[data-estado="inicial"],
.veredito[data-estado="executando"] { --vd: var(--muted); --vd-soft: var(--surface-raised); --vd-line: var(--line); }
.veredito:has(.veredito-alerta) { align-items: start; }
.veredito-icone {
  width: 31px; height: 31px; border-radius: var(--r-md); display: grid; place-items: center;
  background: var(--vd); color: var(--on-accent); font-weight: 800; font-size: 15px;
}
/* min-width: 0 para o texto longo quebrar em vez de esticar a grade. */
.veredito-corpo { min-width: 0; }
.veredito-titulo { font-weight: 700; font-size: 15px; color: var(--vd); letter-spacing: -.01em; }
.veredito-texto { color: var(--muted); margin-top: 1px; font-size: 13px; }
.veredito-codigos { display: flex; gap: 14px; }
.veredito-codigos > div { text-align: right; }
.veredito-codigos span {
  display: block; font-size: 10.5px; color: var(--faint);
  text-transform: uppercase; letter-spacing: .08em; font-weight: 700;
}
.veredito-codigos strong { font-size: 17px; font-weight: 700; font-variant-numeric: tabular-nums; }
.veredito-alerta {
  display: grid; grid-template-columns: auto 1fr; gap: 9px; align-items: start;
  margin-top: 10px; padding: 9px 11px; border-radius: var(--r-sm);
  background: var(--surface); border: 1px solid var(--vd-line); font-size: 12px; color: var(--muted);
}
.veredito-alerta-icone { color: var(--vd); font-weight: 800; }
/* Aviso de correlacao: ambar proprio em vez de seguir o --vd do veredito, que
   significa outra coisa (o desfecho do replay). Sequestrar o data-estado para
   pintar isso faria a tela mentir sobre o resultado. */
.veredito-alerta.atencao { border-color: var(--amber-line); background: var(--amber-soft); }
.veredito-alerta.atencao .veredito-alerta-icone { color: var(--amber); }
.veredito-alerta.atencao .veredito-alerta-titulo { color: var(--amber); }
/* Somente o titulo vira bloco; o <b> dentro do texto continua inline. */
.veredito-alerta-titulo { display: block; color: var(--text); margin-bottom: 2px; }
.veredito-alerta b { color: var(--text); }

/* ---- Sequencia em lista vertical ---- */
.seq-lista { max-height: min(58vh, 520px); overflow-y: auto; padding: 4px 0 6px; }
/* O rotulo da fase e um botao: tudo abre por padrao e quem recolhe e o QA.
   Vir recolhido de fabrica foi o erro da primeira versao. */
.seq-fase {
  display: flex; align-items: center; gap: 8px; width: 100%;
  font: inherit; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .1em;
  color: var(--faint); padding: 11px 15px 5px; cursor: pointer;
  background: transparent; border: 0; text-align: left;
}
.seq-fase:hover { color: var(--muted); }
.seq-fase:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.seq-fase:first-child { padding-top: 6px; }
.seq-fase-seta { font-size: 10px; transition: transform .12s ease; display: inline-block; }
.seq-fase[aria-expanded="false"] .seq-fase-seta { transform: rotate(-90deg); }
.seq-fase-nome { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seq-fase-conta { margin-left: auto; font-weight: 600; letter-spacing: .04em; text-transform: none; }
.seq-fase[aria-expanded="false"] { color: var(--muted); }
.seq-linha {
  display: grid; grid-template-columns: 24px 46px 1fr auto auto; align-items: center; gap: 11px;
  width: 100%; font: inherit; text-align: left; cursor: pointer;
  padding: 7px 15px 7px 12px; background: transparent; color: var(--muted);
  border: 0; border-left: 3px solid transparent;
}
.seq-linha:hover { background: var(--surface-raised); }
.seq-linha[aria-current="true"] { background: var(--surface-raised); color: var(--text); }
.seq-linha:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.seq-linha.quebrou { border-left-color: var(--red); }
.seq-num { font-family: var(--mono); font-size: 11.5px; color: var(--faint); text-align: right; font-variant-numeric: tabular-nums; }
.seq-linha[aria-current="true"] .seq-num { color: var(--text); font-weight: 700; }
.seq-metodo { font-family: var(--mono); font-size: 10.5px; font-weight: 700; letter-spacing: .03em; }
.seq-caminho { font-family: var(--mono); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.seq-marcas { display: flex; gap: 5px; align-items: center; }
.seq-var {
  font-family: var(--mono); font-size: 10px; font-weight: 600; padding: 1px 6px; border-radius: var(--r-xs);
  color: var(--accent); border: 1px dashed var(--accent-line); white-space: nowrap;
}
.seq-quebrou {
  font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: var(--r-xs);
  background: var(--red-soft); color: var(--red); white-space: nowrap;
}
.seq-status { font-family: var(--mono); font-size: 12px; font-weight: 700; min-width: 30px; text-align: right; font-variant-numeric: tabular-nums; }
.seq-linha.quebrou .seq-status { color: var(--red); }

/* ---- Acoes ---- */
.acoes { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.acao-btn {
  font: inherit; font-size: 13px; font-weight: 600; padding: 8px 14px; border-radius: var(--r-md);
  cursor: pointer; border: 1px solid var(--line-strong); background: var(--surface); color: var(--text);
}
.acao-btn:hover { background: var(--surface-raised); }
.acao-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.acao-btn.primaria { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
.acao-btn.primaria:hover { filter: brightness(1.08); }
.acao-nota { font-size: 11.5px; color: var(--faint); width: 100%; }

.acao-mini {
  font: inherit; font-size: 11.5px; font-weight: 600; padding: 4px 10px;
  border-radius: var(--r-sm); cursor: pointer; border: 1px solid var(--line);
  background: transparent; color: var(--muted); white-space: nowrap;
}
.acao-mini:hover { background: var(--surface-raised); color: var(--text); }
.acao-mini:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

/* ---- Paineis de altura igual, com um ampliavel por vez ---- */
.duo { display: grid; grid-template-columns: 1fr 1fr; gap: 13px; align-items: stretch; }
.duo.ampliado-request { grid-template-columns: 2.4fr 1fr; }
.duo.ampliado-resposta { grid-template-columns: 1fr 2.4fr; }
/* Altura acompanha a janela, com piso e teto: em tela grande o JSON respira,
   em tela pequena o painel nao empurra o resto para fora. */
.painel { display: flex; flex-direction: column; min-height: clamp(470px, 72vh, 680px); min-width: 0; }
.painel-corpo { flex: 1; min-height: 0; display: flex; flex-direction: column; }

.expandir {
  font: inherit; font-size: 13px; line-height: 1; padding: 4px 7px; cursor: pointer;
  border: 1px solid var(--line); border-radius: var(--r-sm);
  background: transparent; color: var(--muted); flex: none;
}
.expandir:hover { background: var(--surface-raised); color: var(--text); }
.expandir[aria-pressed="true"] { background: var(--accent-soft); color: var(--accent); border-color: var(--accent-line); }
.expandir:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

.req-url { display: grid; grid-template-columns: auto 1fr; gap: 8px; padding: 11px 13px 9px; }
.req-metodo, .req-endereco {
  font-family: var(--mono); font-size: 13px; padding: 7px 9px; min-width: 0;
  border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--code); color: var(--text);
}
.req-metodo { font-weight: 700; }
.req-endereco:focus-visible, .req-metodo:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.subst {
  margin: 0 13px 9px; padding: 7px 10px; border-radius: var(--r-sm); background: var(--surface-raised);
  font-size: 11.5px; color: var(--muted); display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap;
}
.subst code { font-family: var(--mono); font-weight: 700; color: var(--text); background: var(--accent-soft); padding: 1px 5px; border-radius: var(--r-xs); }
.aviso-destrutivo {
  margin: 0 13px 9px; padding: 7px 10px; border-radius: var(--r-sm);
  background: var(--red-soft); color: var(--red); font-size: 11.5px; font-weight: 650;
}

/* ---- Resposta ---- */
.resp-seletor { display: flex; gap: 2px; margin-left: auto; padding: 2px; border-radius: var(--r-md); background: var(--code); border: 1px solid var(--line); }
.resp-seletor button {
  font: inherit; font-size: 11.5px; font-weight: 650; padding: 4px 10px;
  border: 0; border-radius: var(--r-sm); cursor: pointer; background: transparent; color: var(--faint);
}
.resp-seletor button[aria-pressed="true"] { background: var(--surface-raised); color: var(--text); }
.resp-seletor button:disabled { opacity: .4; cursor: not-allowed; }
.resp-seletor button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.resp-grade { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr; }
.resp-grade.duplo { grid-template-columns: 1fr 1fr; }
.resp-col { min-width: 0; display: flex; flex-direction: column; border-right: 1px solid var(--line); }
.resp-col:last-child { border-right: 0; }
.resp-col-head { display: flex; align-items: center; gap: 8px; padding: 8px 13px; border-bottom: 1px solid var(--line); }
.resp-col-title { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; color: var(--faint); }
/* Sem recuo lateral: o JSON da resposta e so leitura e ocupa a largura inteira
   do card. Quem iguala os dois cards e a alca de arrasto, logo abaixo, nao uma
   moldura — que aqui so roubaria espaco de linha.
   flex-basis auto (e nao 0) para o height que o arrasto grava inline valer;
   com basis 0 o flex ignoraria o tamanho escolhido pelo QA. */
/* Quebra de linha em vez de barra horizontal. Dois ganhos: a alca de arrasto
   deixa de dividir o canto com a barra e fica igual a do editor de payload
   (que quebra linha por ser textarea), e stack trace longo passa a ser lido
   sem arrastar para o lado.
   Sem recuo lateral: e so leitura, entao ocupa a largura inteira do card.
   flex-basis auto (e nao 0) para o height que o arrasto grava inline valer;
   com basis 0 o flex ignoraria o tamanho escolhido pelo QA. */
.resp-json {
  flex: 1 1 auto; min-height: 120px; margin: 0; padding: 11px 13px;
  overflow-y: auto; overflow-x: hidden; resize: vertical;
  white-space: pre-wrap; overflow-wrap: anywhere;
  font-family: var(--mono); font-size: 11.5px; line-height: 1.7; color: var(--muted);
}
.resp-vazio { flex: 1; display: grid; place-items: center; padding: 22px; text-align: center; color: var(--faint); font-size: 11.5px; }
.resp-vazio b { display: block; color: var(--muted); font-size: 13px; margin-bottom: 4px; }
.resp-vazio span { display: block; }

/* A validacao que quebrou, dita com as palavras do proprio teste. */
.resp-assercao {
  display: flex; align-items: baseline; gap: 9px; flex-wrap: wrap;
  padding: 8px 13px; border-bottom: 1px solid var(--line);
  background: var(--red-soft); font-size: 11.5px;
}
.resp-assercao-rotulo {
  font-weight: 700; text-transform: uppercase; letter-spacing: .08em;
  font-size: 10px; color: var(--red); white-space: nowrap;
}
.resp-assercao code {
  font-family: var(--mono); font-size: 11.5px; color: var(--text);
  overflow-wrap: anywhere; min-width: 0;
}
/* Valor citado pela assercao, marcado dentro do JSON. */
.resp-marca {
  background: var(--red-soft); color: var(--red);
  font-weight: 700; padding: 0 3px; border-radius: var(--r-xs);
  outline: 1px solid var(--red-line);
}

/* ---- Token: nao pode ocupar a tela inteira ---- */
.replay-token-preview {
  display: flex; align-items: flex-start; gap: 9px;
  max-height: 84px; overflow-y: auto;
}
.replay-token-preview > span {
  font-family: var(--mono); font-size: 11.5px; color: var(--muted);
  overflow-wrap: anywhere; word-break: break-all; min-width: 0;
}
.replay-token-input { max-height: 120px; }

/* Abas internas do editor precisavam de respiro nas bordas do card. */
.replay-inner-tabs { padding: 10px 13px 0; gap: 6px; }
.replay-tab-panel { padding: 10px 13px 12px; }

/* ---- O editor de JSON ocupa a altura que sobra ----
   Antes a caixa tinha altura natural e deixava um vazio no pe do painel.
   So as abas com editor esticam: a de token e curta por natureza e ficaria
   com o rotulo boiando no meio do nada. */
/* A linha do meio e 1fr com minimo automatico: por padrao o editor estica ate
   o pe do painel, e quando o QA arrasta a base a linha cresce em vez de cortar. */
.replay-tab-panel:has(.replay-editor-area) {
  flex: 1; min-height: 0; grid-template-rows: auto 1fr auto;
}
.replay-editor-area { height: 100%; min-height: 120px; resize: vertical; }


/* ---- Barra de rolagem no sistema ----
   Universal de proposito: a lista por seletor sempre esquecia alguem
   (a lateral, a area principal, as caixas de texto). Aqui nada escapa. */
* {
  scrollbar-width: thin;
  scrollbar-color: var(--line-strong) transparent;
}
*::-webkit-scrollbar { width: 9px; height: 9px; }
*::-webkit-scrollbar-track,
*::-webkit-scrollbar-corner { background: transparent; }
*::-webkit-scrollbar-thumb {
  border-radius: var(--r-pill); border: 2px solid transparent;
  background-clip: padding-box; background-color: var(--line-strong);
}
*::-webkit-scrollbar-thumb:hover { background-color: var(--faint); }

/* ---- Coluna principal: conteudo e rodape rolam juntos ----
   O rodape deixou de ficar colado na base da janela. Com o conteudo curto
   ele desce ate o fim da coluna; com o conteudo longo, sai de cena junto. */
.main-col {
  min-width: 0; min-height: 0; overflow-y: auto;
  display: flex; flex-direction: column; background: var(--shell);
}
.main { flex: 1 0 auto; overflow: visible; padding-bottom: 26px; }

/* ---- Rodape ---- */
.rodape {
  flex: 0 0 auto; display: flex; align-items: center; justify-content: center; gap: 8px;
  padding: 13px var(--sp-6); border-top: 1px solid var(--line);
  background: var(--surface); color: var(--faint); font-size: 11.5px;
}
.rodape-marca { font-weight: 700; letter-spacing: .01em; color: var(--muted); }
.rodape-sep { opacity: .5; }
.rodape b { color: var(--muted); font-weight: 650; }

@media (max-width: 1120px) {
  .duo, .duo.ampliado-request, .duo.ampliado-resposta { grid-template-columns: 1fr; }
}
@media (max-width: 720px) {
  /* Nessa largura quem rola e a janela inteira, entao a coluna solta o scroll. */
  .main-col { overflow: visible; height: auto; }
  .veredito { grid-template-columns: auto 1fr; }
  .veredito-codigos { grid-column: 1 / -1; justify-content: flex-start; }
  .veredito-codigos > div { text-align: left; }
  .resp-grade.duplo { grid-template-columns: 1fr; }
}
`;
//# sourceMappingURL=styles.js.map