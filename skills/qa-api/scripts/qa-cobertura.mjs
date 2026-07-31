#!/usr/bin/env node

// Gera um relatorio HTML de cobertura de testes Cypress de API cruzando:
//   (a) tags declaradas nos specs (@endpoint / @cat / @alvo, imediatamente acima do it);
//   (b) um manifesto do que era esperado (_support/cobertura.json);
//   (c) opcionalmente o report.json de execucao (reporter JSON do Mocha/Cypress).
//
// Rotulagem honesta: "declarada" = o teste AFIRMA cobrir; "aprovada" so vale com
// execucao real que passou. O relatorio nao julga a forca do oraculo.
//
// Este arquivo e um CLI fino: a logica vive em ./cobertura/*.mjs. Sem dependencias
// externas. Sempre sai com codigo 0 (e relatorio, nao gate).

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { CATS } from "./cobertura/catalogo.mjs";
import { extrairTags, percorrerSpecs } from "./cobertura/tags.mjs";
import { lerManifesto } from "./cobertura/manifesto.mjs";
import { lerReport } from "./cobertura/execucao.mjs";
import { construirMatriz } from "./cobertura/matriz.mjs";
import { alertasDeIntegridade } from "./cobertura/integridade.mjs";
import { reconciliarRecursos } from "./cobertura/campos/index.mjs";
import { gerarHtml } from "./cobertura/html.mjs";

// Reexporta a API publica usada por testes e por integracoes, mantendo o caminho
// de import estavel (skills/qa-api/scripts/qa-cobertura.mjs).
export { CATS } from "./cobertura/catalogo.mjs";
export { extrairTags, percorrerSpecs } from "./cobertura/tags.mjs";
export { lerManifesto, validarManifesto } from "./cobertura/manifesto.mjs";
export { lerReport, estadoDoIt } from "./cobertura/execucao.mjs";
export { construirMatriz } from "./cobertura/matriz.mjs";
export { reconciliarCampos, reconciliarRecursos } from "./cobertura/campos/index.mjs";
export { gerarHtml } from "./cobertura/html.mjs";

const AJUDA = [
  "uso: node qa-cobertura.mjs <dirDeSpecs> [--report <report.json>] [--out <saida.html>] [--json]",
  "",
  "  <dirDeSpecs>        diretorio percorrido em busca de *.cy.js e de **/_support/cobertura.json",
  "  --report <arquivo>  reporter JSON do Mocha/Cypress para comprovar execucao (opcional)",
  "  --out <arquivo>     caminho do HTML gerado (padrao: .agents/state/qa-api/cobertura/apis/<recurso>/cobertura.html)",
  "  --schemas <dir>     diretorio dos schemas JSON usado como denominador de campos",
  "                      (padrao: procura cypress/fixtures/schemas a partir do recurso)",
  "  --json              imprime no stdout um resumo JSON dos contadores",
].join("\n");

// Data/hora de geracao em formato curto (AAAA-MM-DD HH:MM). Nao usado por testes de
// igualdade exata; serve so para proveniencia no relatorio.
function agora() {
  try {
    return new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
  } catch {
    return undefined;
  }
}

// Orquestra as tres entradas (tags, manifesto, execucao) e devolve o modelo completo,
// incluindo alertas de integridade e proveniencia para o relatorio.
export function analisar(dir, { reportPath, schemasDir } = {}) {
  const its = percorrerSpecs(dir);
  const manifesto = lerManifesto(dir);
  const report = reportPath ? lerReport(reportPath) : null;
  const matriz = construirMatriz({ its, manifesto, report });

  // Dimensao de campo: denominador vindo do schema, prova vinda da tag @campo.
  const campos = reconciliarRecursos({
    recursos: manifesto.recursos ?? [],
    its,
    dirSchemas: schemasDir,
  });
  matriz.resumo.camposDeclarados = campos.resumo.campos;
  matriz.resumo.camposCobertos = campos.resumo.cobertas;
  matriz.resumo.lacunasDeCampo = campos.resumo.lacunas;
  matriz.resumo.camposPendentes = campos.resumo.pendentes + campos.resumo.bloqueadas;

  const manifestoAbs = manifesto.arquivos.map((rel) => resolve(join(dir, rel)));
  const integridade = alertasDeIntegridade({ dir, its, manifestoAbs, reportPath, campos });

  const proveniencia = {
    geradoEm: agora(),
    specsDir: normalizarParaExibicao(dir),
    manifestos: manifesto.arquivos,
    reportPath: reportPath ? normalizarParaExibicao(reportPath) : undefined,
  };

  return { dir, its, manifesto, report, integridade, proveniencia, campos, ...matriz };
}

function normalizarParaExibicao(caminho) {
  return String(caminho).replaceAll("\\", "/");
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

export function parseArgs(argv) {
  const opts = {
    directory: undefined,
    reportPath: undefined,
    out: undefined,
    schemasDir: undefined,
    json: false,
    help: false,
  };
  for (let indice = 0; indice < argv.length; indice += 1) {
    const arg = argv[indice];
    if (arg === "--report") opts.reportPath = argv[(indice += 1)];
    else if (arg.startsWith("--report=")) opts.reportPath = arg.slice("--report=".length);
    else if (arg === "--out") opts.out = argv[(indice += 1)];
    else if (arg.startsWith("--out=")) opts.out = arg.slice("--out=".length);
    else if (arg === "--schemas") opts.schemasDir = argv[(indice += 1)];
    else if (arg.startsWith("--schemas=")) opts.schemasDir = arg.slice("--schemas=".length);
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
    else if (!arg.startsWith("-") && opts.directory === undefined) opts.directory = arg;
    // Um segundo caminho quase sempre nasce de `npm run qa:cobertura -- <recurso>`
    // sobre um script que ja fixou o diretorio: os dois chegam aqui e o primeiro
    // vencia calado, entregando o relatorio da suite inteira para quem pediu um
    // recurso. Relatorio de escopo errado e pior que erro — ninguem confere.
    else if (!arg.startsWith("-")) opts.diretorioExtra = arg;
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
  // Reprova, e nao escolhe um dos dois: quem passou dois caminhos quer o segundo
  // (o `-- <recurso>` que digitou), e receber calado o relatorio do primeiro e
  // acreditar num escopo que nao foi medido.
  if (opts.diretorioExtra) {
    process.stderr.write(
      `dois diretorios informados: "${opts.directory}" e "${opts.diretorioExtra}".\n` +
        `O escopo e um so. Se o script do package.json ja fixa um caminho, chame o comando direto:\n` +
        `  node <skill>/scripts/qa-cobertura.mjs ${opts.diretorioExtra}\n`,
    );
    return 1;
  }

  let model;
  try {
    model = analisar(opts.directory, {
      reportPath: opts.reportPath,
      schemasDir: opts.schemasDir,
    });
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
      camposDeclarados,
      camposCobertos,
      lacunasDeCampo,
      camposPendentes,
    } = model.resumo;
    // Os contadores de campo so entram quando algum endpoint declara superficie de
    // entrada: suites anteriores a essa dimensao mantem exatamente a saida de antes.
    const dimensaoDeCampo =
      camposDeclarados > 0
        ? { camposDeclarados, camposCobertos, lacunasDeCampo, camposPendentes }
        : {};
    process.stdout.write(
      `${JSON.stringify(
        {
          endpoints,
          esperadas,
          declaradas,
          aprovadas,
          lacunas,
          falhas,
          semTag,
          tagsForaDoManifesto,
          ...dimensaoDeCampo,
          integridade: model.integridade.alertas.length,
        },
        null,
        2,
      )}\n`,
    );
  }

  return 0;
}

// Ver a nota em validar-suite-gerada.mjs: comparar caminho textualmente faz o CLI virar
// no-op silencioso quando alcancado por junction ou com caixa de drive diferente.
export function ehExecucaoDireta(argv1 = process.argv[1], moduleUrl = import.meta.url) {
  if (!argv1) return false;
  const canonico = (caminho) => {
    try {
      return realpathSync(resolve(caminho));
    } catch {
      return resolve(caminho);
    }
  };
  const atual = canonico(fileURLToPath(moduleUrl));
  const chamado = canonico(argv1);
  return process.platform === "win32"
    ? atual.toLowerCase() === chamado.toLowerCase()
    : atual === chamado;
}

if (ehExecucaoDireta()) {
  process.exitCode = main(process.argv.slice(2));
}
