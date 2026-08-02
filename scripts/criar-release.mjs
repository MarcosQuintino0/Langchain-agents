#!/usr/bin/env node

/**
 * Cria a tag SemVer da release a partir da pipeline da branch padrão.
 *
 * A versão não é lida de nenhum arquivo: ela é calculada a partir da última tag
 * publicada mais o tipo escolhido no botão da pipeline (`patch`, `minor` ou
 * `major`). A tag é a única fonte de verdade da versão.
 *
 * Esse desenho existe por dois motivos:
 *
 * 1. quem contribui não precisa lembrar de nada — só quem publica escolhe;
 * 2. o tipo do incremento depende do conjunto acumulado, e o conjunto só está
 *    completo no momento da release, não em cada Merge Request isolado.
 *
 * A tag é criada pela API, sem commit e sem push: a automação nunca escreve em
 * branch protegida.
 */

import { spawnSync as executarProcessoSincrono } from "node:child_process";
import caminho from "node:path";
import processo from "node:process";
import {
  fileURLToPath as urlParaCaminhoArquivo,
  pathToFileURL as caminhoArquivoParaUrl,
} from "node:url";

const arquivoAtual = urlParaCaminhoArquivo(import.meta.url);
export const raizRepositorio = caminho.resolve(caminho.dirname(arquivoAtual), "..");

/** Tipos de incremento aceitos, na ordem de impacto crescente. */
export const TIPOS_DE_RELEASE = ["patch", "minor", "major"];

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
 * Toda falha aqui acontece com o merge já feito, quando quem lê o log costuma
 * estar com pressa. A mensagem precisa resolver sozinha, sem exigir que a
 * pessoa abra o código ou a documentação.
 */
function bloquear(titulo, linhas) {
  falhar([`Release bloqueada: ${titulo}`, "", ...linhas].join("\n"));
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

/** Ordena as tags `vX.Y.Z` da maior para a menor e devolve a maior. */
export function ultimaRelease(tagsExistentes) {
  const versoes = (tagsExistentes || [])
    .map((tag) => /^v(\d+\.\d+\.\d+)$/.exec(tag)?.[1])
    .filter(Boolean)
    .sort((a, b) => compararVersoes(b, a));
  return versoes[0] || null;
}

/**
 * Aplica o incremento SemVer.
 * Cada nível reinicia os abaixo dele: `minor` zera o patch, `major` zera os dois.
 */
export function incrementarVersao(versao, tipo) {
  const [major, minor, patch] = validarSemVer(versao);

  if (tipo === "major") return `${major + 1}.0.0`;
  if (tipo === "minor") return `${major}.${minor + 1}.0`;
  if (tipo === "patch") return `${major}.${minor}.${patch + 1}`;

  falhar(`Tipo de release inválido: ${tipo}. Use ${TIPOS_DE_RELEASE.join(", ")}.`);
}

/**
 * Calcula a próxima versão a partir das tags existentes.
 * Catálogo sem release parte de `0.0.0`, então o primeiro `major` publica `1.0.0`.
 */
export function calcularProximaVersao(tagsExistentes, tipo) {
  const anterior = ultimaRelease(tagsExistentes);
  const versao = incrementarVersao(anterior || "0.0.0", tipo);
  return { versao, tag: `v${versao}`, anterior };
}

function executarGit(argumentos, raiz) {
  const resultado = executarProcessoSincrono("git", argumentos, {
    cwd: raiz,
    encoding: "utf8",
    windowsHide: true,
  });
  if (resultado.status !== 0) {
    falhar(`git ${argumentos[0]} falhou: ${String(resultado.stderr || resultado.stdout).trim()}`);
  }
  return String(resultado.stdout || "")
    .split(/\r?\n/)
    .filter(Boolean);
}

function listarTags(raiz) {
  return executarGit(["tag", "--list", "v*"], raiz);
}

/** Tags que já apontam para um commit — a guarda contra publicar o mesmo código duas vezes. */
function listarTagsDoCommit(raiz, commit) {
  return executarGit(["tag", "--points-at", commit], raiz).filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag));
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
  tipo,
  raiz = raizRepositorio,
  ambiente = processo.env,
  fetchImpl = fetch,
  tagsExistentes,
  tagsDoCommit,
} = {}) {
  if (!TIPOS_DE_RELEASE.includes(tipo)) {
    falhar(`Tipo de release inválido: ${tipo || "não informado"}. Use ${TIPOS_DE_RELEASE.join(", ")}.`);
  }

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
      `Abra a pipeline da ${branchPadrao || "branch padrão"} e publique por lá.`,
    ]);
  }
  if (!commit || !projetoId || !apiGitLab) {
    falhar("Contexto incompleto: CI_COMMIT_SHA, CI_PROJECT_ID e CI_API_V4_URL são obrigatórios.");
  }
  if (!token) falhar("Variável protegida QA_SKILLS_BOT_TOKEN não configurada.");

  // Antes de qualquer chamada de rede: este commit já virou release?
  const jaPublicado = tagsDoCommit || listarTagsDoCommit(raiz, commit);
  if (jaPublicado.length > 0) {
    bloquear(`este commit já foi publicado como ${jaPublicado.join(", ")}.`, [
      ...alinhar([
        ["Commit", commit],
        ["Tag existente", jaPublicado.join(", ")],
      ]),
      "",
      "Cada commit vira no máximo uma release — publicar de novo criaria duas",
      "versões com exatamente o mesmo conteúdo e abriria MRs repetidos nos",
      "consumidores.",
      "",
      "Se precisa publicar algo novo, mescle a mudança na branch padrão primeiro.",
    ]);
  }

  const tags = tagsExistentes || listarTags(raiz);
  const { versao, tag, anterior } = calcularProximaVersao(tags, tipo);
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
      `Abra a pipeline mais recente da ${branchPadrao} e publique por lá.`,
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
      ...alinhar([
        ["Última release conhecida", anterior ? `v${anterior}` : "nenhuma"],
        ["Tag calculada", tag],
      ]),
      "",
      "A lista de tags desta pipeline está desatualizada em relação ao projeto.",
      "Rode a pipeline mais recente da branch padrão e publique de novo.",
    ]);
  }

  const tagCriada = await requisicaoGitLab({
    apiGitLab,
    token,
    recurso: `${recursoProjeto}/repository/tags`,
    metodo: "POST",
    corpo: { tag_name: tag, ref: commit, message: `Release ${tag}` },
    fetchImpl,
  });
  if (tagCriada?.commit?.id !== commit) {
    falhar(`A API criou ${tag}, mas não confirmou o commit esperado ${commit}.`);
  }

  return { tag, versao, tipo, tagAnterior: anterior, commit };
}

function interpretarArgumentos(argumentos) {
  const opcoes = { tipo: null, ajuda: false };
  for (let indice = 0; indice < argumentos.length; indice += 1) {
    const argumento = argumentos[indice];
    if (argumento === "--help" || argumento === "-h") opcoes.ajuda = true;
    else if (argumento === "--tipo") {
      const valor = argumentos[indice + 1];
      if (!valor || valor.startsWith("--")) throw new Error("--tipo exige patch, minor ou major.");
      opcoes.tipo = valor;
      indice += 1;
    } else throw new Error(`Argumento inesperado: ${argumento}`);
  }
  return opcoes;
}

async function executar() {
  const opcoes = interpretarArgumentos(processo.argv.slice(2));
  if (opcoes.ajuda) {
    console.log(`Uso:
  node scripts/criar-release.mjs --tipo <patch|minor|major>

Calcula a próxima versão a partir da última tag e cria a tag pela API.
Nenhum arquivo é editado: a tag é a fonte de verdade da versão.`);
    return;
  }

  const release = await criarRelease({ tipo: opcoes.tipo || processo.env.TIPO_RELEASE });
  console.log("=== Release criada ===");
  console.log(`Tipo: ${release.tipo}`);
  console.log(`Release anterior: ${release.tagAnterior ? `v${release.tagAnterior}` : "nenhuma"}`);
  console.log(`Tag: ${release.tag}`);
  console.log(`Commit: ${release.commit}`);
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
