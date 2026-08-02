#!/usr/bin/env node

/**
 * Sincronizador do catálogo central de skills.
 *
 * Responsabilidades deste arquivo:
 * 1. validar o catálogo, os consumidores e os arquivos SKILL.md;
 * 2. resolver automaticamente as dependências entre skills;
 * 3. copiar somente as skills necessárias para um projeto consumidor;
 * 4. gerar e verificar hashes para detectar alterações manuais;
 * 5. calcular quais skills e consumidores foram impactados entre referências Git.
 *
 * As propriedades em inglês presentes nos arquivos JSON, como `schemaVersion`,
 * `dependencies` e `installed`, fazem parte do formato desses arquivos.
 * Os nomes internos do código e os comandos usados pelo time ficam em português.
 *
 * No uso normal, prefira os comandos npm documentados no README.
 */

import { createHash as criarHash } from "node:crypto";
import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import processo from "node:process";
import {
  fileURLToPath as urlParaCaminhoArquivo,
  pathToFileURL as caminhoArquivoParaUrl,
} from "node:url";

const arquivoDoSincronizador = urlParaCaminhoArquivo(import.meta.url);
export const raizRepositorio = caminho.resolve(caminho.dirname(arquivoDoSincronizador), "..");

function falhar(mensagem) {
  throw new Error(mensagem);
}

async function lerJson(caminhoArquivo) {
  try {
    return JSON.parse(await sistemaArquivos.readFile(caminhoArquivo, "utf8"));
  } catch (erro) {
    falhar(`Não foi possível ler JSON em ${caminhoArquivo}: ${erro.message}`);
  }
}

async function existe(caminhoArquivo) {
  try {
    await sistemaArquivos.access(caminhoArquivo);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve um caminho e impede que entradas como `../` escapem da pasta permitida.
 * Essa proteção evita que um catálogo adulterado leia ou apague arquivos externos.
 */
function resolverCaminhoSeguro(raizPermitida, caminhoInformado, descricao) {
  const raizResolvida = caminho.resolve(raizPermitida);
  const caminhoResolvido = caminho.resolve(raizPermitida, caminhoInformado);
  const caminhoRelativo = caminho.relative(raizResolvida, caminhoResolvido);

  if (caminhoRelativo.startsWith("..") || caminho.isAbsolute(caminhoRelativo)) {
    falhar(`${descricao} aponta para fora do diretório permitido: ${caminhoInformado}`);
  }
  return caminhoResolvido;
}

function interpretarArgumentos(argumentos) {
  const [comando = "ajuda", ...restante] = argumentos;
  const opcoes = {};

  for (let indice = 0; indice < restante.length; indice += 1) {
    const argumento = restante[indice];
    if (!argumento.startsWith("--")) falhar(`Argumento inesperado: ${argumento}`);

    const nomeOpcao = argumento.slice(2);
    const proximoArgumento = restante[indice + 1];
    if (proximoArgumento === undefined || proximoArgumento.startsWith("--")) {
      opcoes[nomeOpcao] = true;
    } else {
      opcoes[nomeOpcao] = proximoArgumento;
      indice += 1;
    }
  }
  return { comando, opcoes };
}

/**
 * O limite de 64 caracteres é o da especificação aberta de Agent Skills, a mesma
 * que o linter de conformidade aplica. Manter os dois iguais evita um nome que
 * passa em uma validação e é rejeitado na outra.
 */
function validarNome(nome, descricao) {
  if (!/^[a-z0-9-]{1,64}$/.test(nome)) falhar(`${descricao} inválido: ${nome}`);
}

function normalizarExclusoes(exclusoes, descricao) {
  if (!Array.isArray(exclusoes)) falhar(`${descricao} deve ser uma lista.`);

  const normalizadas = exclusoes.map((padrao, indice) => {
    if (typeof padrao !== "string" || !padrao.trim()) {
      falhar(`${descricao}[${indice}] deve ser um caminho relativo não vazio.`);
    }
    if (padrao !== padrao.trim() || padrao.includes("\\") || caminho.posix.isAbsolute(padrao)) {
      falhar(`${descricao}[${indice}] deve usar caminho POSIX relativo: ${padrao}`);
    }

    const base = padrao.endsWith("/**") ? padrao.slice(0, -3) : padrao;
    const segmentos = base.split("/");
    if (
      !base ||
      segmentos.some((segmento) => !segmento || segmento === "." || segmento === "..") ||
      /[*?\[\]]/.test(base) ||
      (!padrao.endsWith("/**") && /[*?\[\]]/.test(padrao))
    ) {
      falhar(`${descricao}[${indice}] possui padrão inválido: ${padrao}`);
    }
    return padrao;
  });

  if (new Set(normalizadas).size !== normalizadas.length) {
    falhar(`${descricao} não pode conter padrões duplicados.`);
  }
  if (caminhoExcluidoDaDistribuicao("SKILL.md", normalizadas)) {
    falhar(`${descricao} não pode excluir o arquivo obrigatório SKILL.md.`);
  }
  return normalizadas;
}

/** Retorna e valida os caminhos que existem apenas no repositório-fonte da skill. */
export function obterExclusoesDistribuicao(cadastro, nome = "skill") {
  const distribuicao = cadastro?.distribution;
  if (distribuicao === undefined) return [];
  if (!distribuicao || typeof distribuicao !== "object" || Array.isArray(distribuicao)) {
    falhar(`distribution inválido em ${nome}.`);
  }
  const chavesDesconhecidas = Object.keys(distribuicao).filter((chave) => chave !== "exclude");
  if (chavesDesconhecidas.length > 0) {
    falhar(`distribution de ${nome} possui campos desconhecidos: ${chavesDesconhecidas.join(", ")}.`);
  }
  return normalizarExclusoes(distribuicao.exclude ?? [], `distribution.exclude de ${nome}`);
}

/**
 * Compara um caminho POSIX relativo com exclusões exatas ou de subárvore (`pasta/**`).
 * Não há glob genérico: manter a linguagem pequena evita correspondências surpreendentes.
 */
export function caminhoExcluidoDaDistribuicao(caminhoRelativo, exclusoes) {
  const relativo = String(caminhoRelativo).replaceAll("\\", "/").replace(/^\.\//, "");
  return exclusoes.some((padrao) => {
    if (!padrao.endsWith("/**")) return relativo === padrao;
    const prefixo = padrao.slice(0, -3);
    return relativo === prefixo || relativo.startsWith(`${prefixo}/`);
  });
}

/**
 * Lê apenas os campos simples do cabeçalho YAML de um SKILL.md.
 * Não usamos um parser YAML completo porque a validação precisa somente de
 * `name` e `description`.
 */
function lerCabecalhoDaSkill(conteudo, caminhoArquivo) {
  const correspondencia = conteudo.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!correspondencia) falhar(`Frontmatter ausente ou inválido: ${caminhoArquivo}`);

  const campos = {};
  for (const linha of correspondencia[1].split(/\r?\n/)) {
    const separador = linha.indexOf(":");
    if (separador < 1) continue;
    campos[linha.slice(0, separador).trim()] = linha.slice(separador + 1).trim();
  }

  if (!campos.name) falhar(`Campo name ausente: ${caminhoArquivo}`);
  if (!campos.description) falhar(`Campo description ausente: ${caminhoArquivo}`);
  return campos;
}

/** Carrega o catalog.json da raiz informada. */
export async function carregarCatalogo(raiz = raizRepositorio) {
  return lerJson(caminho.join(raiz, "catalog.json"));
}

/** Carrega a lista central de projetos consumidores. */
export async function carregarConsumidores(raiz = raizRepositorio) {
  return lerJson(caminho.join(raiz, "consumers.json"));
}

/** Localiza um consumidor pelo caminho completo do projeto no GitLab. */
export function localizarConsumidor(cadastroConsumidores, projetoConsumidor) {
  const consumidor = cadastroConsumidores.consumers?.find(
    (item) => item.projectPath === projetoConsumidor,
  );
  if (!consumidor) {
    falhar(`Projeto consumidor não encontrado em consumers.json: ${projetoConsumidor}`);
  }
  return consumidor;
}

/**
 * Resolve as skills solicitadas e suas dependências.
 *
 * A busca em profundidade garante que cada dependência apareça antes da skill
 * que depende dela. Os conjuntos também permitem detectar ciclos no catálogo.
 */
export function resolverSkills(catalogo, skillsSolicitadas) {
  if (!Array.isArray(skillsSolicitadas) || skillsSolicitadas.length === 0) {
    falhar("A lista de skills deve conter pelo menos uma skill.");
  }

  const skillsResolvidas = [];
  const skillsEmVisita = new Set();
  const skillsVisitadas = new Set();

  function visitar(nome) {
    validarNome(nome, "Nome de skill");
    const cadastro = catalogo.skills?.[nome];
    if (!cadastro) falhar(`Skill não encontrada no catálogo: ${nome}`);
    if (skillsEmVisita.has(nome)) falhar(`Ciclo de dependências detectado em ${nome}.`);
    if (skillsVisitadas.has(nome)) return;

    skillsEmVisita.add(nome);
    for (const dependencia of cadastro.dependencies || []) visitar(dependencia);
    skillsEmVisita.delete(nome);
    skillsVisitadas.add(nome);
    skillsResolvidas.push(nome);
  }

  for (const nome of skillsSolicitadas) visitar(nome);
  return skillsResolvidas;
}

/**
 * Valida todos os arquivos que formam o catálogo central.
 * Também percorre as skills para rejeitar links simbólicos e dependências cíclicas.
 */
export async function validarRepositorio(raiz = raizRepositorio) {
  const catalogo = await carregarCatalogo(raiz);
  if (catalogo.schemaVersion !== 1) falhar("catalog.json deve usar schemaVersion 1.");
  if (!catalogo.projectPath) falhar("catalog.json deve declarar projectPath.");
  if (!catalogo.skills || typeof catalogo.skills !== "object") {
    falhar("catalog.json não contém skills.");
  }

  for (const [nome, cadastro] of Object.entries(catalogo.skills)) {
    validarNome(nome, "Nome de skill no catálogo");
    if (!cadastro || typeof cadastro.path !== "string" || cadastro.path.length === 0) {
      falhar(`Path inválido em ${nome}.`);
    }
    if (!Array.isArray(cadastro.dependencies)) falhar(`dependencies inválido em ${nome}.`);

    const diretorioSkill = resolverCaminhoSeguro(raiz, cadastro.path, `Path da skill ${nome}`);
    const informacoes = await sistemaArquivos.stat(diretorioSkill).catch(() => null);
    if (!informacoes?.isDirectory()) {
      falhar(`Diretório da skill não encontrado: ${cadastro.path}`);
    }

    const arquivoSkill = caminho.join(diretorioSkill, "SKILL.md");
    const cabecalho = lerCabecalhoDaSkill(
      await sistemaArquivos.readFile(arquivoSkill, "utf8"),
      arquivoSkill,
    );
    if (cabecalho.name !== nome) {
      falhar(`Nome ${cabecalho.name} em ${arquivoSkill} difere do catálogo ${nome}.`);
    }

    await prepararProjecaoDistribuicao(diretorioSkill, cadastro, nome);
  }

  // Resolver cada skill isoladamente valida dependências ausentes e ciclos.
  for (const nome of Object.keys(catalogo.skills)) resolverSkills(catalogo, [nome]);

  const cadastroConsumidores = await carregarConsumidores(raiz);
  if (
    cadastroConsumidores.schemaVersion !== 1 ||
    !Array.isArray(cadastroConsumidores.consumers)
  ) {
    falhar("consumers.json inválido.");
  }

  for (const consumidor of cadastroConsumidores.consumers) {
    if (!consumidor.projectPath || !consumidor.defaultBranch) {
      falhar("Consumidor deve declarar projectPath e defaultBranch.");
    }
    if (!Array.isArray(consumidor.skills) || consumidor.skills.length === 0) {
      falhar(`Consumidor ${consumidor.projectPath} deve declarar pelo menos uma skill.`);
    }
    resolverSkills(catalogo, consumidor.skills);
  }

  return {
    skills: Object.keys(catalogo.skills).sort(),
    consumidores: cadastroConsumidores.consumers.length,
  };
}

async function listarArquivos(raiz, { exclusoes = [] } = {}) {
  const arquivos = [];

  async function percorrer(diretorioAtual) {
    const itens = await sistemaArquivos.readdir(diretorioAtual, { withFileTypes: true });
    itens.sort((esquerda, direita) => esquerda.name.localeCompare(direita.name));

    for (const item of itens) {
      const caminhoAbsoluto = caminho.join(diretorioAtual, item.name);
      const caminhoRelativo = caminho.relative(raiz, caminhoAbsoluto).replaceAll("\\", "/");
      if (caminhoExcluidoDaDistribuicao(caminhoRelativo, exclusoes)) continue;
      if (item.isSymbolicLink()) {
        falhar(`Links simbólicos não são permitidos em skills: ${caminhoAbsoluto}`);
      }
      if (item.isDirectory()) await percorrer(caminhoAbsoluto);
      if (item.isFile()) arquivos.push(caminhoAbsoluto);
    }
  }

  await percorrer(raiz);
  return arquivos;
}

/**
 * Gera um hash determinístico de todos os nomes e conteúdos de uma pasta.
 * Ordenar os caminhos garante o mesmo resultado no Windows e no Linux.
 */
export async function calcularHashDiretorio(raiz, { exclusoes = [] } = {}) {
  const exclusoesNormalizadas = normalizarExclusoes(exclusoes, "Exclusões do hash");
  const hash = criarHash("sha256");
  const arquivos = await listarArquivos(raiz, { exclusoes: exclusoesNormalizadas });

  for (const arquivo of arquivos) {
    const caminhoRelativo = caminho.relative(raiz, arquivo).replaceAll("\\", "/");
    const conteudo = await sistemaArquivos.readFile(arquivo);
    hash.update(caminhoRelativo);
    hash.update("\0");
    hash.update(normalizarConteudoParaHash(conteudo));
    hash.update("\0");
  }

  return { sha256: hash.digest("hex"), quantidadeArquivos: arquivos.length };
}

async function prepararProjecaoDistribuicao(diretorioSkill, cadastro, nome) {
  const exclusoes = obterExclusoesDistribuicao(cadastro, nome);

  // A leitura sem filtro rejeita links simbólicos inclusive em conteúdo só de desenvolvimento.
  const arquivosFonte = await listarArquivos(diretorioSkill);
  const relativosFonte = arquivosFonte.map((arquivo) =>
    caminho.relative(diretorioSkill, arquivo).replaceAll("\\", "/"),
  );
  for (const padrao of exclusoes) {
    if (!relativosFonte.some((relativo) => caminhoExcluidoDaDistribuicao(relativo, [padrao]))) {
      falhar(`distribution.exclude de ${nome} não corresponde a nenhum arquivo: ${padrao}.`);
    }
  }

  return {
    exclusoes,
    hash: await calcularHashDiretorio(diretorioSkill, { exclusoes }),
  };
}

async function copiarDistribuicaoSkill({ origem, destino, cadastro, nome }) {
  const { exclusoes, hash: hashEsperado } = await prepararProjecaoDistribuicao(
    origem,
    cadastro,
    nome,
  );
  await sistemaArquivos.cp(origem, destino, {
    recursive: true,
    force: false,
    errorOnExist: true,
    filter: (fonte) => {
      const relativo = caminho.relative(origem, fonte).replaceAll("\\", "/");
      return !relativo || !caminhoExcluidoDaDistribuicao(relativo, exclusoes);
    },
  });

  const hashCopiado = await calcularHashDiretorio(destino);
  if (
    hashCopiado.sha256 !== hashEsperado.sha256 ||
    hashCopiado.quantidadeArquivos !== hashEsperado.quantidadeArquivos
  ) {
    falhar(`Cópia distribuível de ${nome} diverge da projeção declarada no catálogo.`);
  }
  return { exclusoes, hash: hashCopiado };
}

/**
 * Normaliza quebras de linha de arquivos de texto para o hash ser igual no
 * Windows e no Linux. Binários e arquivos que não são UTF-8 permanecem byte a
 * byte, sem qualquer transformação.
 */
function normalizarConteudoParaHash(conteudo) {
  if (conteudo.includes(0)) return conteudo;

  try {
    new TextDecoder("utf-8", { fatal: true }).decode(conteudo);
  } catch {
    return conteudo;
  }

  if (!conteudo.includes("\r\n")) return conteudo;

  const normalizado = Buffer.allocUnsafe(conteudo.length);
  let posicaoEscrita = 0;
  for (let posicaoLeitura = 0; posicaoLeitura < conteudo.length; posicaoLeitura += 1) {
    const byteAtual = conteudo[posicaoLeitura];
    const proximoByte = conteudo[posicaoLeitura + 1];
    if (byteAtual === 13 && proximoByte === 10) continue;
    normalizado[posicaoEscrita] = byteAtual;
    posicaoEscrita += 1;
  }
  return normalizado.subarray(0, posicaoEscrita);
}

async function escreverJson(caminhoArquivo, valor) {
  await sistemaArquivos.mkdir(caminho.dirname(caminhoArquivo), { recursive: true });
  await sistemaArquivos.writeFile(
    caminhoArquivo,
    `${JSON.stringify(valor, null, 2)}\n`,
    "utf8",
  );
}

/**
 * No Windows, antivírus e indexadores podem bloquear uma pasta por alguns
 * milissegundos. Repetimos somente os erros temporários conhecidos.
 */
async function renomearComNovaTentativa(origem, destino) {
  const codigosTemporarios = new Set(["EACCES", "EBUSY", "EPERM"]);

  for (let tentativa = 0; ; tentativa += 1) {
    try {
      await sistemaArquivos.rename(origem, destino);
      return;
    } catch (erro) {
      if (!codigosTemporarios.has(erro.code) || tentativa >= 5) throw erro;
      await new Promise((concluir) => setTimeout(concluir, 25 * 2 ** tentativa));
    }
  }
}

/**
 * Sincroniza as skills solicitadas com a pasta `.agents/skills` de um consumidor.
 *
 * A cópia é preparada primeiro em uma pasta temporária. Somente skills presentes
 * no lock anterior são removidas; pastas locais não gerenciadas são preservadas.
 */
export async function sincronizarSkills({
  projetoConsumidor,
  raizProjeto,
  versao = "local",
  commit = "local",
  raiz = raizRepositorio,
}) {
  if (!projetoConsumidor || !raizProjeto) {
    falhar("A sincronização exige o consumidor e o projeto de destino.");
  }

  const catalogo = await carregarCatalogo(raiz);
  const cadastroConsumidores = await carregarConsumidores(raiz);
  const consumidor = localizarConsumidor(cadastroConsumidores, projetoConsumidor);
  const skillsResolvidas = resolverSkills(catalogo, consumidor.skills);
  const diretorioAgents = caminho.join(caminho.resolve(raizProjeto), ".agents");
  const diretorioSkills = caminho.join(diretorioAgents, "skills");
  const caminhoLock = caminho.join(diretorioAgents, "skills.lock.json");
  const lockAnterior = (await existe(caminhoLock)) ? await lerJson(caminhoLock) : null;
  const skillsGerenciadasAnteriormente = new Set(
    (lockAnterior?.installed || []).map((item) => item.name),
  );

  for (const nome of skillsGerenciadasAnteriormente) {
    validarNome(nome, "Nome de skill no lock anterior");
  }

  const diretorioTemporario = caminho.join(
    diretorioAgents,
    `.skills-sync-tmp-${processo.pid}-${Date.now()}`,
  );
  await sistemaArquivos.rm(diretorioTemporario, { recursive: true, force: true });
  await sistemaArquivos.mkdir(diretorioTemporario, { recursive: true });
  const distribuicoesPreparadas = new Map();

  try {
    // Prepara todas as novas cópias antes de alterar a pasta definitiva.
    for (const nome of skillsResolvidas) {
      const origem = resolverCaminhoSeguro(
        raiz,
        catalogo.skills[nome].path,
        `Path da skill ${nome}`,
      );
      const distribuicao = await copiarDistribuicaoSkill({
        origem,
        destino: caminho.join(diretorioTemporario, nome),
        cadastro: catalogo.skills[nome],
        nome,
      });
      distribuicoesPreparadas.set(nome, distribuicao);
    }

    await sistemaArquivos.mkdir(diretorioSkills, { recursive: true });

    // Remove apenas skills que o próprio sincronizador gerenciava anteriormente.
    for (const nome of skillsGerenciadasAnteriormente) {
      if (!skillsResolvidas.includes(nome)) {
        await sistemaArquivos.rm(caminho.join(diretorioSkills, nome), {
          recursive: true,
          force: true,
        });
      }
    }

    for (const nome of skillsResolvidas) {
      const destino = caminho.join(diretorioSkills, nome);
      await sistemaArquivos.rm(destino, { recursive: true, force: true });
      await renomearComNovaTentativa(caminho.join(diretorioTemporario, nome), destino);
    }
  } finally {
    await sistemaArquivos.rm(diretorioTemporario, { recursive: true, force: true });
  }

  // O lock registra exatamente o que foi instalado para permitir auditoria posterior.
  const skillsDiretas = new Set(consumidor.skills);
  const skillsInstaladas = [];
  for (const nome of skillsResolvidas) {
    const resumoHash = await calcularHashDiretorio(caminho.join(diretorioSkills, nome));
    const distribuicao = distribuicoesPreparadas.get(nome);
    if (
      !distribuicao ||
      distribuicao.hash.sha256 !== resumoHash.sha256 ||
      distribuicao.hash.quantidadeArquivos !== resumoHash.quantidadeArquivos
    ) {
      falhar(`Skill ${nome} divergiu entre a preparação e a instalação.`);
    }
    skillsInstaladas.push({
      name: nome,
      direct: skillsDiretas.has(nome),
      sha256: resumoHash.sha256,
      files: resumoHash.quantidadeArquivos,
      excluded: [...distribuicao.exclusoes],
    });
  }

  const lock = {
    schemaVersion: 1,
    catalogProject: catalogo.projectPath,
    consumerProject: consumidor.projectPath,
    resolvedRelease: versao,
    resolvedCommit: commit,
    installed: skillsInstaladas,
  };
  await escreverJson(caminhoLock, lock);
  return lock;
}

/**
 * Compara o cadastro central, o lock e os arquivos instalados.
 * Qualquer diferença indica que a cópia deve ser sincronizada novamente.
 */
export async function verificarSincronizacao({
  projetoConsumidor,
  raizProjeto,
  raiz = raizRepositorio,
}) {
  if (!projetoConsumidor || !raizProjeto) {
    falhar("A verificação exige o consumidor e o projeto de destino.");
  }

  const catalogo = await carregarCatalogo(raiz);
  const cadastroConsumidores = await carregarConsumidores(raiz);
  const consumidor = localizarConsumidor(cadastroConsumidores, projetoConsumidor);
  const skillsEsperadas = resolverSkills(catalogo, consumidor.skills);
  const caminhoLock = caminho.join(
    caminho.resolve(raizProjeto),
    ".agents",
    "skills.lock.json",
  );
  const lock = await lerJson(caminhoLock);
  if (lock.catalogProject !== catalogo.projectPath) {
    falhar(`Lock pertence a outro catálogo: ${lock.catalogProject || "não informado"}.`);
  }
  if (lock.consumerProject && lock.consumerProject !== consumidor.projectPath) {
    falhar(`Lock pertence a outro consumidor: ${lock.consumerProject}.`);
  }
  const nomesInstalados = (lock.installed || []).map((item) => item.name);

  for (const nome of nomesInstalados) validarNome(nome, "Nome de skill no lock");
  if (JSON.stringify(nomesInstalados) !== JSON.stringify(skillsEsperadas)) {
    falhar(`Skills instaladas diferem do esperado: ${nomesInstalados.join(", ")}.`);
  }

  for (const item of lock.installed) {
    const exclusoesEsperadas = obterExclusoesDistribuicao(catalogo.skills[item.name], item.name);
    const exclusoesRegistradas = normalizarExclusoes(
      item.excluded ?? [],
      `Exclusões do lock para ${item.name}`,
    );
    if (JSON.stringify(exclusoesRegistradas) !== JSON.stringify(exclusoesEsperadas)) {
      falhar(`Projeção distribuída de ${item.name} difere do catálogo; sincronize novamente.`);
    }
    const diretorioSkill = caminho.join(
      caminho.resolve(raizProjeto),
      ".agents",
      "skills",
      item.name,
    );
    const hashAtual = await calcularHashDiretorio(diretorioSkill);
    if (hashAtual.sha256 !== item.sha256 || hashAtual.quantidadeArquivos !== item.files) {
      falhar(`Skill ${item.name} foi alterada fora da sincronização.`);
    }
  }

  return lock;
}

/**
 * Propaga o impacto no sentido inverso das dependências.
 * Exemplo: se graphify mudou, qa-api e qa-api-fuzz também são impactadas.
 */
function calcularDependentes(catalogo, skillsAlteradas) {
  const skillsImpactadas = new Set(skillsAlteradas);
  let encontrouNovoImpacto = true;

  while (encontrouNovoImpacto) {
    encontrouNovoImpacto = false;
    for (const [nome, cadastro] of Object.entries(catalogo.skills)) {
      const dependeDeSkillImpactada = cadastro.dependencies.some((dependencia) =>
        skillsImpactadas.has(dependencia),
      );
      if (!skillsImpactadas.has(nome) && dependeDeSkillImpactada) {
        skillsImpactadas.add(nome);
        encontrouNovoImpacto = true;
      }
    }
  }

  return [...skillsImpactadas].sort();
}

/** Calcula o impacto a partir dos caminhos modificados no repositório. */
export function calcularImpactoDosCaminhos(catalogo, caminhosAlterados) {
  const skillsAlteradasDiretamente = new Set();
  let afetaTodas = false;

  for (const caminhoOriginal of caminhosAlterados) {
    const caminhoNormalizado = caminhoOriginal.replaceAll("\\", "/");
    const correspondencia = caminhoNormalizado.match(/^skills\/([^/]+)\//);
    if (correspondencia && catalogo.skills[correspondencia[1]]) {
      const nome = correspondencia[1];
      const relativoSkill = caminhoNormalizado.slice(`skills/${nome}/`.length);
      const exclusoes = obterExclusoesDistribuicao(catalogo.skills[nome], nome);
      if (!caminhoExcluidoDaDistribuicao(relativoSkill, exclusoes)) {
        skillsAlteradasDiretamente.add(nome);
      }
    }

    // Mudar o catálogo ou o sincronizador pode alterar o resultado de qualquer skill.
    if (
      caminhoNormalizado === "catalog.json" ||
      caminhoNormalizado.startsWith("scripts/sincronizar-skills.mjs")
    ) {
      afetaTodas = true;
    }
  }

  const skillsAlteradas = afetaTodas
    ? Object.keys(catalogo.skills).sort()
    : [...skillsAlteradasDiretamente].sort();

  return {
    afetaTodas,
    skillsAlteradas,
    skillsImpactadas: calcularDependentes(catalogo, skillsAlteradas),
  };
}

/**
 * Identifica somente consumidores novos ou com configuração modificada.
 * Remoções não geram publicação porque o projeto já não é mais consumidor.
 */
export function calcularConsumidoresAlterados(cadastroAnterior, cadastroAtual) {
  const consumidoresAnteriores = new Map(
    (cadastroAnterior.consumers || []).map((consumidor) => [
      consumidor.projectPath,
      JSON.stringify({
        defaultBranch: consumidor.defaultBranch,
        skills: [...consumidor.skills].sort(),
      }),
    ]),
  );

  return (cadastroAtual.consumers || [])
    .filter((consumidor) => {
      const assinaturaAtual = JSON.stringify({
        defaultBranch: consumidor.defaultBranch,
        skills: [...consumidor.skills].sort(),
      });
      return consumidoresAnteriores.get(consumidor.projectPath) !== assinaturaAtual;
    })
    .map((consumidor) => consumidor.projectPath)
    .sort();
}

/**
 * Monta a lista auditável de consumidores afetados pelo plano.
 * Inclui dependências resolvidas para explicar por que cada projeto foi selecionado.
 */
export function selecionarConsumidoresImpactados(
  catalogo,
  cadastroConsumidores,
  planoImpacto,
) {
  const skillsImpactadas = new Set(planoImpacto.skillsImpactadas || []);
  const cadastrosAlterados = new Set(planoImpacto.consumidoresImpactados || []);

  return (cadastroConsumidores.consumers || []).flatMap((consumidor) => {
    const skillsResolvidas = resolverSkills(catalogo, consumidor.skills);
    const skillsRelacionadas = skillsResolvidas.filter((skill) =>
      skillsImpactadas.has(skill),
    );
    const motivos = [];
    if (skillsRelacionadas.length > 0) motivos.push("skill-impactada");
    if (cadastrosAlterados.has(consumidor.projectPath)) motivos.push("cadastro-alterado");
    if (motivos.length === 0) return [];

    return [
      {
        projectPath: consumidor.projectPath,
        defaultBranch: consumidor.defaultBranch,
        skills: [...consumidor.skills],
        skillsRelacionadas,
        motivos,
      },
    ];
  });
}

function formatarLista(valores) {
  return valores.length > 0 ? valores.join(", ") : "nenhuma";
}

/**
 * Lista os caminhos removidos ou renomeados dentro de `skills/`.
 *
 * É o único sinal objetivo de mudança incompatível que dá para extrair do diff:
 * um arquivo que o consumidor tinha e deixou de ter quebra quem o referenciava.
 * O resto da classificação continua sendo julgamento de quem publica.
 */
function listarRemocoesEmSkills(raiz, referenciaInicial, referenciaFinal) {
  if (!referenciaInicial) return [];

  const resultado = executarProcessoSincrono(
    "git",
    ["diff", "--name-status", "--diff-filter=DR", `${referenciaInicial}..${referenciaFinal}`],
    { cwd: raiz, encoding: "utf8" },
  );
  if (resultado.status !== 0) return [];

  return String(resultado.stdout || "")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((linha) => linha.split("\t")[1])
    .filter((caminho) => caminho?.replaceAll("\\", "/").startsWith("skills/"));
}

function imprimirResumoImpacto(plano, caminhoSaida) {
  console.log("=== Impacto da release ===");
  console.log(`Comparação: ${plano.de || "início do catálogo"} -> ${plano.ate}`);
  console.log(`Skills modificadas diretamente: ${formatarLista(plano.skillsAlteradas)}`);
  console.log(`Skills impactadas: ${formatarLista(plano.skillsImpactadas)}`);
  console.log(`Consumidores selecionados: ${plano.consumidoresSelecionados.length}`);

  for (const consumidor of plano.consumidoresSelecionados) {
    console.log(`- ${consumidor.projectPath}`);
    console.log(`  Skills relacionadas: ${formatarLista(consumidor.skillsRelacionadas)}`);
    console.log(`  Motivo: ${consumidor.motivos.join(", ")}`);
  }

  // Quem publica escolhe o tipo do incremento olhando este bloco.
  if (plano.skillsImpactadas.length > 0 || plano.remocoesEmSkills?.length > 0) {
    console.log("");
    console.log("=== Como classificar esta release ===");
    if (plano.remocoesEmSkills?.length > 0) {
      console.log(
        `Arquivos removidos ou renomeados em skills/: ${plano.remocoesEmSkills.length} — avalie MAJOR.`,
      );
      for (const caminhoRemovido of plano.remocoesEmSkills.slice(0, 5)) {
        console.log(`  - ${caminhoRemovido}`);
      }
    } else {
      console.log("Nenhuma remoção ou renomeação em skills/: provavelmente PATCH ou MINOR.");
    }
    console.log("Capacidade nova (skill, reference, script ou gate) pede MINOR.");
    console.log("Somente correção, sem mudar o que a skill faz, pede PATCH.");
  }

  if (caminhoSaida) console.log(`Plano salvo em: ${caminhoSaida}`);
}

/** Lê o consumers.json existente em uma referência Git. */
function carregarConsumidoresNaReferencia(raiz, referencia) {
  const resultado = executarProcessoSincrono(
    "git",
    ["show", `${referencia}:consumers.json`],
    { cwd: raiz, encoding: "utf8" },
  );
  if (resultado.status !== 0) {
    falhar(`git show falhou: ${String(resultado.stderr || resultado.stdout).trim()}`);
  }

  try {
    return JSON.parse(String(resultado.stdout));
  } catch (erro) {
    falhar(`consumers.json inválido na referência ${referencia}: ${erro.message}`);
  }
}

function listarArquivosAlteradosNoGit(raiz, referenciaInicial, referenciaFinal) {
  if (!referenciaInicial) return [];

  const resultado = executarProcessoSincrono(
    "git",
    ["diff", "--name-only", `${referenciaInicial}..${referenciaFinal}`],
    { cwd: raiz, encoding: "utf8" },
  );
  if (resultado.status !== 0) {
    falhar(`git diff falhou: ${String(resultado.stderr || resultado.stdout).trim()}`);
  }
  return String(resultado.stdout || "")
    .split(/\r?\n/)
    .filter(Boolean);
}

function exibirAjuda() {
  console.log(`Uso:
  node scripts/sincronizar-skills.mjs validar
  node scripts/sincronizar-skills.mjs sincronizar --consumidor <projeto-gitlab> --projeto <repo-local> [--versao <tag>] [--commit <sha>]
  node scripts/sincronizar-skills.mjs verificar --consumidor <projeto-gitlab> --projeto <repo-local>
  node scripts/sincronizar-skills.mjs impacto [--de <tag>] [--ate <ref>] [--saida <arquivo>]`);
}

/** Ponto de entrada dos quatro comandos expostos pelo sincronizador. */
async function executar() {
  const { comando, opcoes } = interpretarArgumentos(processo.argv.slice(2));

  if (comando === "validar") {
    const resultado = await validarRepositorio();
    console.log(
      `Catálogo válido: ${resultado.skills.length} skills e ${resultado.consumidores} consumidor(es).`,
    );
    return;
  }

  if (comando === "sincronizar") {
    const lock = await sincronizarSkills({
      projetoConsumidor: opcoes.consumidor,
      raizProjeto: opcoes.projeto,
      versao: opcoes.versao || "local",
      commit: opcoes.commit || "local",
    });
    console.log(`Skills sincronizadas: ${lock.installed.map((item) => item.name).join(", ")}.`);
    return;
  }

  if (comando === "verificar") {
    const lock = await verificarSincronizacao({
      projetoConsumidor: opcoes.consumidor,
      raizProjeto: opcoes.projeto,
    });
    console.log(`Sincronização válida: ${lock.installed.map((item) => item.name).join(", ")}.`);
    return;
  }

  if (comando === "impacto") {
    const catalogo = await carregarCatalogo();
    const cadastroConsumidores = await carregarConsumidores();
    const referenciaFinal = opcoes.ate || "HEAD";
    const caminhosAlterados = opcoes.de
      ? listarArquivosAlteradosNoGit(raizRepositorio, opcoes.de, referenciaFinal)
      : [];
    const impacto = opcoes.de
      ? calcularImpactoDosCaminhos(catalogo, caminhosAlterados)
      : {
          afetaTodas: true,
          skillsAlteradas: Object.keys(catalogo.skills).sort(),
          skillsImpactadas: Object.keys(catalogo.skills).sort(),
        };
    const consumidoresImpactados =
      opcoes.de && caminhosAlterados.includes("consumers.json")
        ? calcularConsumidoresAlterados(
            carregarConsumidoresNaReferencia(raizRepositorio, opcoes.de),
            carregarConsumidoresNaReferencia(raizRepositorio, referenciaFinal),
          )
        : [];
    const consumidoresSelecionados = selecionarConsumidoresImpactados(
      catalogo,
      cadastroConsumidores,
      { ...impacto, consumidoresImpactados },
    );
    const saida = {
      de: opcoes.de || null,
      ate: referenciaFinal,
      arquivosAlterados: caminhosAlterados,
      ...impacto,
      remocoesEmSkills: listarRemocoesEmSkills(raizRepositorio, opcoes.de, referenciaFinal),
      consumidoresImpactados,
      consumidoresSelecionados,
    };

    const caminhoSaida = opcoes.saida ? caminho.resolve(opcoes.saida) : null;
    if (caminhoSaida) await escreverJson(caminhoSaida, saida);
    imprimirResumoImpacto(saida, caminhoSaida);
    return;
  }

  exibirAjuda();
}

// Evita executar a CLI quando este arquivo é importado pelos testes.
const arquivoInvocado = processo.argv[1]
  ? caminhoArquivoParaUrl(caminho.resolve(processo.argv[1])).href
  : null;
if (arquivoInvocado === import.meta.url) {
  executar().catch((erro) => {
    console.error(erro.message);
    processo.exitCode = 1;
  });
}
