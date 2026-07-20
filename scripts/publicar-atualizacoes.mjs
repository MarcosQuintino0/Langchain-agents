#!/usr/bin/env node

/**
 * Publica atualizações de skills nos projetos consumidores.
 *
 * O script possui dois modos:
 * - simulação: calcula os consumidores e as branches, sem rede ou credenciais;
 * - execução: clona cada consumidor afetado, sincroniza as skills, envia uma
 *   branch e cria um Merge Request pela API do GitLab.
 *
 * Nenhuma alteração é enviada diretamente para a branch padrão. O nome da
 * branch é determinístico por release, o que torna uma nova execução segura.
 */

import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import sistemaOperacional from "node:os";
import caminho from "node:path";
import processo from "node:process";
import { pathToFileURL as caminhoArquivoParaUrl } from "node:url";
import {
  carregarCatalogo,
  carregarConsumidores,
  raizRepositorio,
  selecionarConsumidoresImpactados,
  sincronizarSkills,
} from "./sincronizar-skills.mjs";

function falhar(mensagem) {
  throw new Error(mensagem);
}

async function lerJson(caminhoArquivo) {
  try {
    return JSON.parse(await sistemaArquivos.readFile(caminhoArquivo, "utf8"));
  } catch (erro) {
    falhar(`Não foi possível ler ${caminhoArquivo}: ${erro.message}`);
  }
}

async function escreverJson(caminhoArquivo, valor) {
  await sistemaArquivos.mkdir(caminho.dirname(caminhoArquivo), { recursive: true });
  await sistemaArquivos.writeFile(
    caminhoArquivo,
    `${JSON.stringify(valor, null, 2)}\n`,
    "utf8",
  );
}

function interpretarArgumentos(argumentos) {
  const opcoes = {};
  for (let indice = 0; indice < argumentos.length; indice += 1) {
    const argumento = argumentos[indice];
    if (!argumento.startsWith("--")) falhar(`Argumento inesperado: ${argumento}`);
    const nome = argumento.slice(2);
    const proximo = argumentos[indice + 1];
    if (proximo === undefined || proximo.startsWith("--")) {
      opcoes[nome] = true;
    } else {
      opcoes[nome] = proximo;
      indice += 1;
    }
  }
  return opcoes;
}

/** Gera uma branch previsível e segura para uma release SemVer. */
export function gerarNomeBranch(versao, prefixo = "automation/qa-skills-") {
  if (!/^v\d+\.\d+\.\d+$/.test(versao)) {
    falhar(`Versão inválida para publicação: ${versao}`);
  }
  if (!/^[a-zA-Z0-9._/-]+$/.test(prefixo) || prefixo.includes("..")) {
    falhar(`Prefixo de branch inválido: ${prefixo}`);
  }
  return `${prefixo}${versao}`;
}

function ocultarSegredo(texto, segredo) {
  const valor = String(texto || "");
  return segredo ? valor.replaceAll(segredo, "***") : valor;
}

function executarComando(comando, argumentos, { diretorio, ambiente, segredo } = {}) {
  const resultado = executarProcessoSincrono(comando, argumentos, {
    cwd: diretorio,
    env: ambiente,
    encoding: "utf8",
    windowsHide: true,
  });
  if (resultado.status !== 0) {
    const detalhes = ocultarSegredo(resultado.stderr || resultado.stdout, segredo).trim();
    falhar(`${comando} falhou${detalhes ? `: ${detalhes}` : "."}`);
  }
  return String(resultado.stdout || "").trim();
}

/**
 * Cria um GIT_ASKPASS temporário. O token permanece apenas em variável de
 * ambiente e nunca é incluído na URL do repositório ou no histórico do shell.
 */
async function criarAmbienteGit(diretorioTemporario, token) {
  const windows = processo.platform === "win32";
  const caminhoAskPass = caminho.join(
    diretorioTemporario,
    windows ? "git-askpass.cmd" : "git-askpass.sh",
  );
  const conteudo = windows
    ? "@echo off\r\necho %QA_SKILLS_BOT_TOKEN%\r\n"
    : "#!/bin/sh\nprintf '%s\\n' \"$QA_SKILLS_BOT_TOKEN\"\n";
  await sistemaArquivos.writeFile(caminhoAskPass, conteudo, "utf8");
  if (!windows) await sistemaArquivos.chmod(caminhoAskPass, 0o700);

  return {
    ...processo.env,
    GIT_ASKPASS: caminhoAskPass,
    GIT_TERMINAL_PROMPT: "0",
    QA_SKILLS_BOT_TOKEN: token,
  };
}

function urlRepositorio(servidorGitLab, projeto) {
  const projetoCodificado = projeto
    .split("/")
    .map((parte) => encodeURIComponent(parte))
    .join("/");
  return `${servidorGitLab.replace(/\/$/, "")}/${projetoCodificado}.git`;
}

async function requisicaoGitLab({
  apiGitLab,
  token,
  metodo = "GET",
  recurso,
  parametros,
  corpo,
  aceitarNaoEncontrado = false,
}) {
  const url = new URL(`${apiGitLab.replace(/\/$/, "")}/${recurso.replace(/^\//, "")}`);
  for (const [nome, valor] of Object.entries(parametros || {})) {
    if (valor !== undefined && valor !== null) url.searchParams.set(nome, String(valor));
  }

  const resposta = await fetch(url, {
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
    falhar(`GitLab API ${metodo} ${url.pathname} retornou ${resposta.status}: ${detalhes}`);
  }
  if (resposta.status === 204) return null;
  return resposta.json();
}

function recursoProjeto(projeto) {
  return `projects/${encodeURIComponent(projeto)}`;
}

async function consultarMrExistente(contexto, consumidor, nomeBranch) {
  const mrs = await requisicaoGitLab({
    ...contexto,
    recurso: `${recursoProjeto(consumidor.projectPath)}/merge_requests`,
    parametros: {
      state: "all",
      source_branch: nomeBranch,
      target_branch: consumidor.defaultBranch,
    },
  });
  return (
    mrs.find((mr) => mr.state === "opened") ||
    mrs.find((mr) => mr.state === "merged") ||
    mrs[0] ||
    null
  );
}

async function consultarBranch(contexto, consumidor, nomeBranch) {
  return requisicaoGitLab({
    ...contexto,
    recurso: `${recursoProjeto(consumidor.projectPath)}/repository/branches/${encodeURIComponent(nomeBranch)}`,
    aceitarNaoEncontrado: true,
  });
}

async function criarMergeRequest(contexto, consumidor, nomeBranch, versao, planoImpacto) {
  return requisicaoGitLab({
    ...contexto,
    metodo: "POST",
    recurso: `${recursoProjeto(consumidor.projectPath)}/merge_requests`,
    corpo: {
      source_branch: nomeBranch,
      target_branch: consumidor.defaultBranch,
      title: `[QA Skills] Atualiza skills para ${versao}`,
      description: [
        "Atualiza as skills gerenciadas pelo catálogo central.",
        "",
        `- Release: \`${versao}\``,
        `- Skills impactadas: ${(planoImpacto.skillsImpactadas || []).join(", ") || "nenhuma"}`,
        "- Publicação criada automaticamente; o merge continua sujeito à revisão normal do projeto.",
      ].join("\n"),
      remove_source_branch: true,
    },
  });
}

function possuiAlteracoesPreparadas(diretorio, ambienteGit, token) {
  const resultado = executarProcessoSincrono("git", ["diff", "--cached", "--quiet"], {
    cwd: diretorio,
    env: ambienteGit,
    encoding: "utf8",
    windowsHide: true,
  });
  if (resultado.status === 0) return false;
  if (resultado.status === 1) return true;
  const detalhes = ocultarSegredo(resultado.stderr || resultado.stdout, token).trim();
  falhar(`git diff falhou${detalhes ? `: ${detalhes}` : "."}`);
}

async function publicarConsumidor({
  consumidor,
  contextoApi,
  ambienteGit,
  diretorioTemporario,
  nomeBranch,
  versao,
  commit,
  planoImpacto,
  servidorGitLab,
  token,
  indice,
}) {
  const mrExistente = await consultarMrExistente(contextoApi, consumidor, nomeBranch);
  if (mrExistente) {
    return {
      projeto: consumidor.projectPath,
      situacao:
        mrExistente.state === "opened"
          ? "mr-existente"
          : mrExistente.state === "merged"
            ? "release-ja-mesclada"
            : "mr-fechado",
      branch: nomeBranch,
      mergeRequest: mrExistente.web_url,
    };
  }

  // Recupera uma execução que conseguiu fazer push, mas falhou antes de criar o MR.
  const branchExistente = await consultarBranch(contextoApi, consumidor, nomeBranch);
  if (branchExistente) {
    const mr = await criarMergeRequest(
      contextoApi,
      consumidor,
      nomeBranch,
      versao,
      planoImpacto,
    );
    return {
      projeto: consumidor.projectPath,
      situacao: "mr-recuperado",
      branch: nomeBranch,
      mergeRequest: mr.web_url,
    };
  }

  const diretorioClone = caminho.join(diretorioTemporario, `consumidor-${indice}`);
  const repositorio = urlRepositorio(servidorGitLab, consumidor.projectPath);
  executarComando(
    "git",
    [
      "clone",
      "--depth",
      "1",
      "--branch",
      consumidor.defaultBranch,
      "--single-branch",
      repositorio,
      diretorioClone,
    ],
    { ambiente: ambienteGit, segredo: token },
  );
  executarComando("git", ["config", "user.name", "QA Skills Bot"], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });
  executarComando("git", ["config", "user.email", "qa-skills-bot@noreply.gitlab.com"], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });
  executarComando("git", ["checkout", "-b", nomeBranch], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });

  await sincronizarSkills({
    projetoConsumidor: consumidor.projectPath,
    raizProjeto: diretorioClone,
    versao,
    commit,
  });
  executarComando("git", ["add", "--", ".agents/skills", ".agents/skills.lock.json"], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });

  if (!possuiAlteracoesPreparadas(diretorioClone, ambienteGit, token)) {
    return {
      projeto: consumidor.projectPath,
      situacao: "sem-alteracoes",
      branch: null,
      mergeRequest: null,
    };
  }

  executarComando("git", ["commit", "-m", `Atualiza QA skills para ${versao}`], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });
  executarComando("git", ["push", "origin", `HEAD:refs/heads/${nomeBranch}`], {
    diretorio: diretorioClone,
    ambiente: ambienteGit,
    segredo: token,
  });

  const mr = await criarMergeRequest(
    contextoApi,
    consumidor,
    nomeBranch,
    versao,
    planoImpacto,
  );
  return {
    projeto: consumidor.projectPath,
    situacao: "mr-criado",
    branch: nomeBranch,
    mergeRequest: mr.web_url,
  };
}

export function criarPlanoDeSimulacao({ consumidores, versao, commit, prefixoBranch }) {
  const nomeBranch = gerarNomeBranch(versao, prefixoBranch);
  return consumidores.map((consumidor) => ({
    projeto: consumidor.projectPath,
    branch: nomeBranch,
    destino: consumidor.defaultBranch,
    skills: consumidor.skills,
    skillsRelacionadas: consumidor.skillsRelacionadas || [],
    motivos: consumidor.motivos || [],
  }));
}

function imprimirCabecalho({ modo, versao, consumidores }) {
  console.log(`=== ${modo === "execucao" ? "Publicação" : "Simulação"} das skills ===`);
  console.log(`Release: ${versao}`);
  console.log(`Consumidores selecionados: ${consumidores.length}`);
  for (const consumidor of consumidores) {
    const relacionadas = consumidor.skillsRelacionadas?.join(", ") || "cadastro alterado";
    console.log(`- ${consumidor.projectPath} (${relacionadas})`);
  }
}

function imprimirResultadoPublicacao(resultado) {
  console.log(`  Resultado: ${resultado.situacao}`);
  if (resultado.branch) console.log(`  Branch: ${resultado.branch}`);
  if (resultado.mergeRequest) console.log(`  Merge Request: ${resultado.mergeRequest}`);
}

function imprimirResumoFinal(publicacoes, caminhoSaida) {
  const totais = new Map();
  for (const publicacao of publicacoes) {
    totais.set(publicacao.situacao, (totais.get(publicacao.situacao) || 0) + 1);
  }

  console.log("Resumo:");
  if (totais.size === 0) console.log("- Nenhum consumidor precisou de publicação.");
  for (const [situacao, total] of [...totais.entries()].sort()) {
    console.log(`- ${situacao}: ${total}`);
  }
  console.log(`Resultado salvo em: ${caminhoSaida}`);
}

async function carregarConsumidoresDoPlano(planoImpacto) {
  const cadastroConsumidores = await carregarConsumidores();
  if (!Array.isArray(planoImpacto.consumidoresSelecionados)) {
    const catalogo = await carregarCatalogo();
    return selecionarConsumidoresImpactados(
      catalogo,
      cadastroConsumidores,
      planoImpacto,
    );
  }

  const consumidoresCadastrados = new Map(
    cadastroConsumidores.consumers.map((consumidor) => [
      consumidor.projectPath,
      consumidor,
    ]),
  );

  return planoImpacto.consumidoresSelecionados.map((consumidorPlanejado) => {
    const consumidorCadastrado = consumidoresCadastrados.get(
      consumidorPlanejado.projectPath,
    );
    if (!consumidorCadastrado) {
      falhar(`Consumidor do plano não está cadastrado: ${consumidorPlanejado.projectPath}`);
    }

    const mesmoDestino =
      consumidorPlanejado.defaultBranch === consumidorCadastrado.defaultBranch;
    const mesmasSkills =
      JSON.stringify(consumidorPlanejado.skills) ===
      JSON.stringify(consumidorCadastrado.skills);
    if (!mesmoDestino || !mesmasSkills) {
      falhar(`Consumidor do plano diverge de consumers.json: ${consumidorPlanejado.projectPath}`);
    }

    return consumidorPlanejado;
  });
}

async function executar() {
  const opcoes = interpretarArgumentos(processo.argv.slice(2));
  const caminhoPlano = caminho.resolve(opcoes.plano || "plano-impacto.json");
  const caminhoSaida = caminho.resolve(opcoes.saida || "resultado-publicacao.json");
  const versao = opcoes.versao || processo.env.CI_COMMIT_TAG;
  const commit = opcoes.commit || processo.env.CI_COMMIT_SHA;
  const prefixoBranch = processo.env.QA_SKILLS_BRANCH_PREFIX || "automation/qa-skills-";
  const planoImpacto = await lerJson(caminhoPlano);
  const consumidores = await carregarConsumidoresDoPlano(planoImpacto);
  gerarNomeBranch(versao, prefixoBranch);
  if (!commit) falhar("Commit da release não informado por --commit ou CI_COMMIT_SHA.");
  imprimirCabecalho({
    modo: opcoes.executar ? "execucao" : "simulacao",
    versao,
    consumidores,
  });

  if (!opcoes.executar) {
    const resultado = {
      modo: "simulacao",
      versao,
      commit,
      skillsImpactadas: planoImpacto.skillsImpactadas || [],
      consumidores: criarPlanoDeSimulacao({
        consumidores,
        versao,
        commit,
        prefixoBranch,
      }),
    };
    await escreverJson(caminhoSaida, resultado);
    console.log(`Resultado salvo em: ${caminhoSaida}`);
    return;
  }

  const token = processo.env.QA_SKILLS_BOT_TOKEN;
  if (!token) falhar("Variável protegida QA_SKILLS_BOT_TOKEN não configurada.");
  const apiGitLab = processo.env.CI_API_V4_URL || "https://gitlab.com/api/v4";
  const servidorGitLab = processo.env.CI_SERVER_URL || "https://gitlab.com";
  const nomeBranch = gerarNomeBranch(versao, prefixoBranch);
  const diretorioTemporario = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-publicacao-"),
  );
  const ambienteGit = await criarAmbienteGit(diretorioTemporario, token);
  const contextoApi = { apiGitLab, token };
  const publicacoes = [];

  try {
    for (let indice = 0; indice < consumidores.length; indice += 1) {
      const consumidor = consumidores[indice];
      console.log(`[${indice + 1}/${consumidores.length}] ${consumidor.projectPath}`);
      const publicacao = await publicarConsumidor({
        consumidor,
        contextoApi,
        ambienteGit,
        diretorioTemporario,
        nomeBranch,
        versao,
        commit,
        planoImpacto,
        servidorGitLab,
        token,
        indice,
      });
      publicacoes.push(publicacao);
      imprimirResultadoPublicacao(publicacao);
    }
  } finally {
    await sistemaArquivos.rm(diretorioTemporario, { recursive: true, force: true });
  }

  const resultado = {
    modo: "execucao",
    versao,
    commit,
    skillsImpactadas: planoImpacto.skillsImpactadas || [],
    publicacoes,
  };
  await escreverJson(caminhoSaida, resultado);
  imprimirResumoFinal(publicacoes, caminhoSaida);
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
