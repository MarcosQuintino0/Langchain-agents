#!/usr/bin/env node

// CLI fino sobre o FailLens Replay empacotado em skills/qa-api/faillens.
//
// Existe para um unico fluxo: depois que a suite de API roda e algum teste quebra,
// o QA reabre as requests capturadas e reenvia manualmente, como num Postman, para
// tirar print e anexar como evidencia ao chamado do desenvolvedor.
//
// O wrapper nao decide nada: valida o comando, encaminha o resto ao FailLens e
// preserva o exit code (importante para "run", que carrega o exit code do Cypress).

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";

const diretorioScript = dirname(fileURLToPath(import.meta.url));
const raizSkill = resolve(diretorioScript, "..");
const binarioFailLens = join(raizSkill, "faillens", "bin", "faillens.js");

// So expomos o que o fluxo do QA precisa. "init" e "config" ficam de fora de proposito.
const comandosPermitidos = new Set(["run", "open", "generate"]);

function log(mensagem = "") {
  console.log(mensagem);
}

function abortar(mensagem) {
  console.error(mensagem);
  process.exit(1);
}

function ajudaGeral() {
  log(`qa-replay — reproduz requests de testes de API que falharam

Uso:
  node .agents/skills/qa-api/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
  node .agents/skills/qa-api/scripts/qa-replay.mjs open

O escopo e livre: uma pasta, um arquivo, ou nada — sem --spec roda a suite inteira.
A forma acima funciona em qualquer projeto. Se o seu package.json declarar os
atalhos, "npm run qa:faillens" e "npm run qa:faillens:open" fazem o mesmo.

Comandos:
  run       executa o Cypress com captura e gera o relatorio
  open      abre o ultimo relatorio em localhost (obrigatorio para reenviar requests)
  generate  regera o HTML a partir de um faillens-report.json existente

Saidas padrao:
  reports/faillens/index.html
  reports/faillens/faillens-report.json

O replay nunca dispara sozinho: quem clica em "Enviar request" ou
"Reproduzir sequencia" e sempre o QA.`);
}

function ajudaRun() {
  log(`Uso:
  node .agents/skills/qa-api/scripts/qa-replay.mjs run --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
  node .agents/skills/qa-api/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"

Executa o Cypress com instrumentacao temporaria do FailLens e preserva o exit code
do Cypress, entao continua servindo como gate em pipeline.

O --spec aceita pasta, arquivo ou glob. Sem ele, roda a suite inteira.

O cypress.config.js do projeto nao e alterado: a instrumentacao gera uma configuracao
temporaria em .agents/state/faillens/ que envolve a original.

Use --open para ja abrir o relatorio em localhost ao terminar.`);
}

function ajudaOpen() {
  log(`Uso:
  node .agents/skills/qa-api/scripts/qa-replay.mjs open
  node .agents/skills/qa-api/scripts/qa-replay.mjs open --report reports/faillens
  node .agents/skills/qa-api/scripts/qa-replay.mjs open --port 4317

Sobe um servidor local temporario em 127.0.0.1, protegido por token, e abre o relatorio.

E obrigatorio para reenviar requests: o index.html aberto por file:// serve apenas
para leitura, porque a politica de seguranca da pagina bloqueia chamadas de rede.`);
}

function ajudaGenerate() {
  log(`Uso:
  node .agents/skills/qa-api/scripts/qa-replay.mjs generate --input reports/faillens/faillens-report.json --output reports/faillens/index.html

Regera o HTML a partir de um JSON ja existente, sem reexecutar os testes.`);
}

const [comando, ...restante] = process.argv.slice(2);

if (!comando || comando === "--help" || comando === "-h" || comando === "help") {
  ajudaGeral();
  process.exit(0);
}

if (!comandosPermitidos.has(comando)) {
  abortar(`Comando desconhecido ou nao exposto pela skill: ${comando}

Comandos disponiveis: run, open, generate`);
}

if (restante.includes("--help") || restante.includes("-h")) {
  if (comando === "run") ajudaRun();
  if (comando === "open") ajudaOpen();
  if (comando === "generate") ajudaGenerate();
  process.exit(0);
}

if (!existsSync(binarioFailLens)) {
  abortar(`[qa-replay] FailLens nao encontrado em ${binarioFailLens}.
Sincronize a skill qa-api novamente no projeto consumidor.`);
}

const resultado = spawnSync(process.execPath, [binarioFailLens, comando, ...restante], {
  cwd: process.cwd(),
  env: process.env,
  stdio: "inherit",
  windowsHide: true,
});

if (resultado.error) {
  abortar(`[qa-replay] Falha ao executar o FailLens: ${resultado.error.message}`);
}

// O exit code e definido ANTES da checagem de higiene, e nunca depois: o "run"
// carrega o exit code do Cypress e serve de gate em pipeline. Transformar uma
// linha faltando no .gitignore em pipeline vermelha confundiria configuracao com
// teste quebrado — e treinaria as pessoas a ignorar o gate.
//
// Divergimos de proposito do qa-reindex, que REPROVA no caso equivalente. Ele
// pode: nao tem contrato de exit code para preservar.
process.exitCode = typeof resultado.status === "number" ? resultado.status : 1;

if (comando === "run") {
  await avisarSePastaDesprotegida();
}

// O relatorio guarda o corpo real das requests — inclusive o do login, com
// usuario e senha em texto claro, porque e isso que torna o replay fiel. Se a
// pasta nao estiver ignorada, um "git add ." distraido poe credencial no
// historico para sempre.
async function avisarSePastaDesprotegida() {
  try {
    const { caminhoIgnoradoPeloGit } = await import("./qa-reindex.mjs");
    const projectRoot = process.cwd();

    // Fora de repositorio Git nao ha o que proteger: silencio.
    const dentroDeGit = spawnSync("git", ["rev-parse", "--is-inside-work-tree"], {
      cwd: projectRoot,
      encoding: "utf8",
      windowsHide: true,
    });
    if (dentroDeGit.error || dentroDeGit.status !== 0) return;

    const desprotegidos = [];
    for (const alvo of [await pastaDoRelatorio(projectRoot), join(".agents", "state")]) {
      if (!caminhoIgnoradoPeloGit(projectRoot, alvo)) desprotegidos.push(alvo.replaceAll("\\", "/"));
    }
    if (!desprotegidos.length) return;

    const plural = desprotegidos.length > 1;
    const linhas = desprotegidos.map((d) => `${d}/`).join(" e ");
    console.error("");
    console.error(
      `[qa-replay] ATENCAO: ${linhas} ${plural ? "nao estao" : "nao esta"} ignorado${plural ? "s" : ""} pelo Git.`,
    );
    console.error("  O relatorio guarda payloads reais, INCLUSIVE as credenciais usadas no login.");
    console.error(`  Acrescente ${linhas} ao .gitignore antes de commitar.`);
  } catch {
    // Checagem de higiene nunca pode derrubar o comando nem sujar a saida.
  }
}

// A pasta do relatorio vem do config, nao de um palpite: um projeto pode ter
// mudado outputDir, e aviso apontando pasta errada e pior que aviso nenhum.
async function pastaDoRelatorio(projectRoot) {
  const padrao = join("reports", "faillens");
  try {
    const { loadFailLensConfig } = await import(
      pathToFileURL(join(raizSkill, "faillens", "dist", "cli", "config.js")).href
    );
    const config = await loadFailLensConfig(projectRoot);
    const relativo = relative(projectRoot, config.outputDir);
    return relativo && !relativo.startsWith("..") ? relativo : padrao;
  } catch {
    return padrao;
  }
}
