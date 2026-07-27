#!/usr/bin/env node

/**
 * Cria a tag SemVer revisada em package.json a partir da pipeline da branch padrão.
 * A tag é criada pela API para iniciar uma nova pipeline de distribuição.
 */

import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import processo from "node:process";
import {
  fileURLToPath as urlParaCaminhoArquivo,
  pathToFileURL as caminhoArquivoParaUrl,
} from "node:url";

const arquivoAtual = urlParaCaminhoArquivo(import.meta.url);
export const raizRepositorio = caminho.resolve(caminho.dirname(arquivoAtual), "..");

function falhar(mensagem) {
  throw new Error(mensagem);
}

/** Alinha pares rótulo/valor para o estado observado ficar legível no log da job. */
function alinhar(pares) {
  const largura = Math.max(...pares.map(([rotulo]) => rotulo.length));
  return pares.map(([rotulo, valor]) => `  ${rotulo.padEnd(largura, " ")}   ${valor}`);
}

/**
 * Interrompe a release explicando o que aconteceu, o estado observado e a saída.
 *
 * Toda falha aqui acontece depois do merge, quando quem está lendo o log
 * normalmente está com pressa. A mensagem precisa resolver sozinha, sem exigir
 * que a pessoa abra o código ou a documentação.
 */
function bloquear(titulo, linhas) {
  falhar([`Release bloqueada: ${titulo}`, "", ...linhas].join("\n"));
}

const COMO_SUBIR_A_VERSAO = [
  "Corrija em um MR novo para a branch padrão:",
  "",
  "  npm run versao:patch    correção compatível",
  "  npm run versao:minor    nova capacidade ou skill nova",
  "  npm run versao:major    mudança incompatível",
];

async function lerJson(caminhoArquivo) {
  try {
    return JSON.parse(await sistemaArquivos.readFile(caminhoArquivo, "utf8"));
  } catch (erro) {
    falhar(`Não foi possível ler ${caminhoArquivo}: ${erro.message}`);
  }
}

function validarSemVer(versao, descricao = "Versão") {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(versao || "")) {
    falhar(`${descricao} deve seguir SemVer estável, por exemplo 1.3.0.`);
  }
  return versao.split(".").map(Number);
}

export function compararVersoes(primeira, segunda) {
  const a = validarSemVer(primeira, "Primeira versão");
  const b = validarSemVer(segunda, "Segunda versão");
  for (let indice = 0; indice < 3; indice += 1) {
    if (a[indice] !== b[indice]) return a[indice] - b[indice];
  }
  return 0;
}

export function extrairVersaoRelease(manifesto, lock) {
  const versao = manifesto?.version;
  validarSemVer(versao);
  const versaoLock = lock?.packages?.[""]?.version || lock?.version;

  if (versaoLock !== versao) {
    bloquear("package.json e package-lock.json divergem.", [
      ...alinhar([
        ["package.json", versao],
        ["package-lock.json", versaoLock || "versão ausente"],
      ]),
      "",
      "Os dois manifests precisam declarar a mesma versão.",
      "Use o comando de versão em vez de editar à mão — ele atualiza os dois:",
      "",
      "  npm run versao:minor",
    ]);
  }

  return { versao, tag: `v${versao}` };
}

/** Ordena as tags `vX.Y.Z` da maior para a menor e devolve a maior. */
export function ultimaRelease(tagsExistentes) {
  const versoes = tagsExistentes
    .map((tag) => /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1])
    .filter(Boolean)
    .sort((a, b) => compararVersoes(b, a));
  return versoes[0] || null;
}

export function validarNovaVersao(versao, tagsExistentes) {
  validarSemVer(versao);
  const ultimaVersao = ultimaRelease(tagsExistentes);

  if (ultimaVersao && compararVersoes(versao, ultimaVersao) <= 0) {
    bloquear("a versão não foi incrementada.", [
      ...alinhar([
        ["package.json", versao],
        ["Última release", `v${ultimaVersao}`],
      ]),
      "",
      `A tag v${ultimaVersao} já existe e aponta para outro commit — tag não se move.`,
      "Cada release precisa de um número novo.",
      "",
      ...COMO_SUBIR_A_VERSAO,
      "",
      "Depois do merge, rode criar-release na pipeline mais recente.",
    ]);
  }

  return ultimaVersao;
}

function listarTags(raiz) {
  const resultado = executarProcessoSincrono("git", ["tag", "--list", "v*"], {
    cwd: raiz,
    encoding: "utf8",
    windowsHide: true,
  });
  if (resultado.status !== 0) {
    falhar(`Não foi possível listar as tags: ${String(resultado.stderr || resultado.stdout).trim()}`);
  }
  return String(resultado.stdout || "")
    .split(/\r?\n/)
    .filter(Boolean);
}

async function requisicaoGitLab({
  apiGitLab,
  token,
  recurso,
  metodo = "GET",
  corpo,
  aceitarNaoEncontrado = false,
  fetchImpl,
}) {
  const url = `${apiGitLab.replace(/\/$/, "")}/${recurso.replace(/^\//, "")}`;
  const resposta = await fetchImpl(url, {
    method: metodo,
    headers: {
      "PRIVATE-TOKEN": token,
      ...(corpo ? { "Content-Type": "application/json" } : {}),
    },
    ...(corpo ? { body: JSON.stringify(corpo) } : {}),
  });
  if (aceitarNaoEncontrado && resposta.status === 404) return null;
  if (!resposta.ok) {
    const detalhes = (await resposta.text()).slice(0, 2_000);
    falhar(`GitLab API ${metodo} retornou ${resposta.status}: ${detalhes}`);
  }
  return resposta.status === 204 ? null : resposta.json();
}

export async function criarRelease({
  raiz = raizRepositorio,
  ambiente = processo.env,
  fetchImpl = fetch,
  tagsExistentes,
} = {}) {
  const branchAtual = ambiente.CI_COMMIT_BRANCH;
  const branchPadrao = ambiente.CI_DEFAULT_BRANCH;
  const commit = ambiente.CI_COMMIT_SHA;
  const projetoId = ambiente.CI_PROJECT_ID;
  const apiGitLab = ambiente.CI_API_V4_URL;
  const token = ambiente.QA_SKILLS_BOT_TOKEN;

  if (!branchAtual || branchAtual !== branchPadrao) {
    bloquear("esta pipeline não é da branch padrão.", [
      ...alinhar([
        ["Branch desta pipeline", branchAtual || "não informada"],
        ["Branch padrão", branchPadrao || "não informada"],
      ]),
      "",
      "A tag precisa nascer de um commit já revisado e mesclado.",
      `Abra a pipeline da ${branchPadrao || "branch padrão"} e rode criar-release nela.`,
    ]);
  }
  if (!commit || !projetoId || !apiGitLab) {
    falhar("Contexto incompleto: CI_COMMIT_SHA, CI_PROJECT_ID e CI_API_V4_URL são obrigatórios.");
  }
  if (!token) falhar("Variável protegida QA_SKILLS_BOT_TOKEN não configurada.");

  const [manifesto, lock] = await Promise.all([
    lerJson(caminho.join(raiz, "package.json")),
    lerJson(caminho.join(raiz, "package-lock.json")),
  ]);
  const { versao, tag } = extrairVersaoRelease(manifesto, lock);
  const tags = tagsExistentes || listarTags(raiz);
  const tagAnterior = validarNovaVersao(versao, tags);
  const recursoProjeto = `projects/${encodeURIComponent(projetoId)}`;

  const branch = await requisicaoGitLab({
    apiGitLab,
    token,
    recurso: `${recursoProjeto}/repository/branches/${encodeURIComponent(branchPadrao)}`,
    fetchImpl,
  });
  if (branch?.commit?.id !== commit) {
    bloquear("esta pipeline não é a mais recente.", [
      ...alinhar([
        [`${branchPadrao} está em`, branch?.commit?.id || "commit desconhecido"],
        ["esta pipeline usa", commit],
      ]),
      "",
      "Outro merge entrou depois que esta pipeline começou. Publicar agora criaria",
      "uma tag num commit antigo, sem as mudanças que chegaram depois.",
      "",
      `Abra a pipeline mais recente da ${branchPadrao} e rode criar-release nela.`,
    ]);
  }

  const tagExistente = await requisicaoGitLab({
    apiGitLab,
    token,
    recurso: `${recursoProjeto}/repository/tags/${encodeURIComponent(tag)}`,
    aceitarNaoEncontrado: true,
    fetchImpl,
  });
  if (tagExistente) {
    bloquear(`a tag ${tag} já existe.`, [
      `Alguém já publicou a versão ${versao}. Tags são imutáveis: não mova nem`,
      "recrie a existente.",
      "",
      ...COMO_SUBIR_A_VERSAO,
    ]);
  }

  const tagCriada = await requisicaoGitLab({
    apiGitLab,
    token,
    recurso: `${recursoProjeto}/repository/tags`,
    metodo: "POST",
    corpo: {
      tag_name: tag,
      ref: commit,
      message: `Release ${tag}`,
    },
    fetchImpl,
  });
  if (tagCriada?.commit?.id !== commit) {
    falhar(`A API criou ${tag}, mas não confirmou o commit esperado ${commit}.`);
  }

  return { tag, versao, tagAnterior, commit };
}

async function executar() {
  const release = await criarRelease();
  console.log("=== Release criada ===");
  console.log(`Tag: ${release.tag}`);
  console.log(`Commit: ${release.commit}`);
  console.log(`Release anterior: ${release.tagAnterior ? `v${release.tagAnterior}` : "nenhuma"}`);
  console.log("A pipeline da tag continuará a distribuição automaticamente.");
}

const arquivoInvocado = processo.argv[1]
  ? caminhoArquivoParaUrl(caminho.resolve(processo.argv[1])).href
  : null;
if (arquivoInvocado === import.meta.url) {
  executar().catch((erro) => {
    console.error(erro.message);
    processo.exitCode = 1;
  });
}
