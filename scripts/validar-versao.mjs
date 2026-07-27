#!/usr/bin/env node

/**
 * Cobra o incremento de versão no Merge Request, e não depois do merge.
 *
 * O `criar-release` já recusa publicar uma versão que não cresceu — mas isso
 * acontece na branch padrão, com o merge feito e a release travada. Este script
 * faz a mesma pergunta enquanto o MR ainda está aberto, quando corrigir custa
 * um comando.
 *
 * A cobrança só vale quando a mudança chega ao consumidor: alterar `skills/` ou
 * `catalog.json` exige versão nova; mexer só na documentação da plataforma, não.
 *
 * Uso pelos comandos npm:
 *   npm run validar:versao -- --base <ref>
 */

import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import processo from "node:process";
import {
  fileURLToPath as urlParaCaminhoArquivo,
  pathToFileURL as caminhoArquivoParaUrl,
} from "node:url";

import { compararVersoes, raizRepositorio, ultimaRelease } from "./criar-release.mjs";

/**
 * Caminhos que viajam para os projetos consumidores.
 * Mudar qualquer um deles altera o que será instalado, então exige release.
 */
const CAMINHOS_DISTRIBUIDOS = [/^skills\//, /^catalog\.json$/];

/** Diz se a lista de arquivos alterados obriga a subir a versão. */
export function exigeBump(caminhosAlterados) {
  return caminhosAlterados
    .map((item) => String(item).replaceAll("\\", "/"))
    .filter((item) => CAMINHOS_DISTRIBUIDOS.some((padrao) => padrao.test(item)));
}

/**
 * Avalia o estado da versão e devolve um veredito.
 *
 * Função pura de propósito: toda a leitura de git e de arquivo fica na CLI, e
 * os testes exercitam as combinações sem montar repositório temporário.
 *
 * @returns {{ ok: boolean, motivo: string|null, detalhes: object }}
 */
export function avaliarVersao({ versao, versaoLock, tags = [], caminhosAlterados = [] }) {
  const distribuidos = exigeBump(caminhosAlterados);
  const ultima = ultimaRelease(tags);

  if (versaoLock !== undefined && versaoLock !== versao) {
    return {
      ok: false,
      motivo: "manifests-divergentes",
      detalhes: { versao, versaoLock },
    };
  }

  if (distribuidos.length === 0) {
    return { ok: true, motivo: null, detalhes: { ultima, distribuidos } };
  }

  if (ultima && compararVersoes(versao, ultima) <= 0) {
    return {
      ok: false,
      motivo: "versao-nao-incrementada",
      detalhes: { versao, ultima, distribuidos },
    };
  }

  return { ok: true, motivo: null, detalhes: { versao, ultima, distribuidos } };
}

function alinhar(pares) {
  const largura = Math.max(...pares.map(([rotulo]) => rotulo.length));
  return pares.map(([rotulo, valor]) => `  ${rotulo.padEnd(largura, " ")}   ${valor}`);
}

/** Resume os caminhos alterados sem despejar a lista inteira no log. */
function resumirCaminhos(caminhos, limite = 4) {
  const areas = [...new Set(caminhos.map((item) => item.split("/").slice(0, 2).join("/")))];
  if (areas.length <= limite) return areas.join(", ");
  return `${areas.slice(0, limite).join(", ")} e mais ${areas.length - limite}`;
}

/** Monta o relatório do veredito, no mesmo formato do bloqueio da release. */
export function formatarVeredito(veredito) {
  const { motivo, detalhes } = veredito;

  if (veredito.ok) {
    if (detalhes.distribuidos?.length > 0) {
      return `✓ Versão ${detalhes.versao} é maior que a última release v${detalhes.ultima}.`;
    }
    return "✓ Nenhuma alteração distribuída neste MR; a versão não precisa mudar.";
  }

  if (motivo === "manifests-divergentes") {
    return [
      "✗ package.json e package-lock.json divergem.",
      "",
      ...alinhar([
        ["package.json", detalhes.versao],
        ["package-lock.json", detalhes.versaoLock || "versão ausente"],
      ]),
      "",
      "Use o comando de versão em vez de editar à mão — ele atualiza os dois:",
      "",
      "  npm run versao:minor",
    ].join("\n");
  }

  return [
    "✗ Esta mudança altera o que é distribuído, mas a versão não foi incrementada.",
    "",
    ...alinhar([
      ["package.json", detalhes.versao],
      ["Última release", `v${detalhes.ultima}`],
      ["Alterou", resumirCaminhos(detalhes.distribuidos)],
    ]),
    "",
    "Suba a versão neste mesmo MR:",
    "",
    "  npm run versao:patch    correção compatível",
    "  npm run versao:minor    nova capacidade ou skill nova",
    "  npm run versao:major    mudança incompatível",
    "",
    "Sem isso, a release trava depois do merge e exige um MR só para corrigir.",
  ].join("\n");
}

// --- CLI --------------------------------------------------------------------

function executarGit(argumentos, raiz) {
  const resultado = executarProcessoSincrono("git", argumentos, {
    cwd: raiz,
    encoding: "utf8",
    windowsHide: true,
  });
  if (resultado.status !== 0) {
    throw new Error(`git ${argumentos[0]} falhou: ${String(resultado.stderr || "").trim()}`);
  }
  return String(resultado.stdout || "");
}

function interpretarArgumentos(argumentos) {
  const opcoes = { base: null, ajuda: false };
  for (let indice = 0; indice < argumentos.length; indice += 1) {
    const argumento = argumentos[indice];
    if (argumento === "--help" || argumento === "-h") opcoes.ajuda = true;
    else if (argumento === "--base") {
      const valor = argumentos[indice + 1];
      if (!valor || valor.startsWith("--")) throw new Error("--base exige uma referência Git.");
      opcoes.base = valor;
      indice += 1;
    } else throw new Error(`Argumento inesperado: ${argumento}`);
  }
  return opcoes;
}

async function executar() {
  const opcoes = interpretarArgumentos(processo.argv.slice(2));
  if (opcoes.ajuda) {
    console.log(`Uso:
  node scripts/validar-versao.mjs --base <ref>

Compara o estado atual com <ref> e exige versão nova quando a mudança
altera skills/ ou catalog.json. Sem --base, usa CI_MERGE_REQUEST_DIFF_BASE_SHA.`);
    return;
  }

  const base = opcoes.base || processo.env.CI_MERGE_REQUEST_DIFF_BASE_SHA;
  if (!base) {
    throw new Error("Informe a referência de comparação com --base ou CI_MERGE_REQUEST_DIFF_BASE_SHA.");
  }

  const [manifesto, lock] = await Promise.all([
    sistemaArquivos.readFile(caminho.join(raizRepositorio, "package.json"), "utf8").then(JSON.parse),
    sistemaArquivos
      .readFile(caminho.join(raizRepositorio, "package-lock.json"), "utf8")
      .then(JSON.parse),
  ]);

  const veredito = avaliarVersao({
    versao: manifesto.version,
    versaoLock: lock?.packages?.[""]?.version || lock?.version,
    tags: executarGit(["tag", "--list", "v*"], raizRepositorio).split(/\r?\n/).filter(Boolean),
    caminhosAlterados: executarGit(["diff", "--name-only", `${base}...HEAD`], raizRepositorio)
      .split(/\r?\n/)
      .filter(Boolean),
  });

  console.log(formatarVeredito(veredito));
  if (!veredito.ok) processo.exitCode = 1;
}

const arquivoInvocado = processo.argv[1]
  ? caminhoArquivoParaUrl(caminho.resolve(processo.argv[1])).href
  : null;
if (arquivoInvocado === urlParaCaminhoArquivo(import.meta.url) || arquivoInvocado === import.meta.url) {
  executar().catch((erro) => {
    console.error(erro.message);
    processo.exitCode = 1;
  });
}
