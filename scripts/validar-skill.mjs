#!/usr/bin/env node

/**
 * Linter de conformidade das skills do catálogo.
 *
 * O sincronizador (`validar`) confere o encanamento: caminhos, ciclos, links
 * simbólicos, hashes e exclusões. Este arquivo confere a skill em si — se o
 * pacote que chega ao consumidor está coerente com o que o `SKILL.md` promete.
 *
 * A diferença essencial: as regras que dependem de arquivos rodam sobre a
 * **projeção distribuída**, ou seja, depois de aplicar `distribution.exclude`.
 * Um script que existe aqui mas foi excluído da distribuição não existe para o
 * consumidor, e o `SKILL.md` que manda executá-lo está quebrado lá.
 *
 * Severidades:
 * - `erro` reprova a pipeline: corrompe a skill em produção;
 * - `aviso` apenas aparece no log: degrada a qualidade sem quebrar nada.
 *
 * O relatório mostra o defeito em vez de descrevê-lo: quando o achado tem uma
 * posição no arquivo, a linha é impressa com o trecho ofensor sublinhado.
 *
 * Uso normal pelos comandos npm:
 *   npm run validar:skills
 *   npm run validar:skills -- --skill qa-api
 *   npm run validar:skills -- --detalhado
 */

import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import processo from "node:process";
import {
  fileURLToPath as urlParaCaminhoArquivo,
  pathToFileURL as caminhoArquivoParaUrl,
} from "node:url";
import YAML from "yaml";

import {
  caminhoExcluidoDaDistribuicao,
  carregarCatalogo,
  obterExclusoesDistribuicao,
  raizRepositorio,
} from "./sincronizar-skills.mjs";

export const SEVERIDADE = { ERRO: "erro", AVISO: "aviso" };

/**
 * Catálogo das regras. O identificador é estável e aparece no log: quem lê a
 * pipeline procura por ele na documentação, do mesmo modo que os gates da
 * qa-api (`QAAPI-025` e afins).
 */
export const REGRAS = {
  "SKILL-001": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Frontmatter íntegro: YAML válido, chaves conhecidas, description em linha única",
  },
  "SKILL-002": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Nome idêntico no diretório, no catalog.json e no frontmatter",
  },
  "SKILL-003": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Todo link markdown relativo aponta para arquivo distribuído",
  },
  "SKILL-004": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Todo script citado como comando existe na distribuição",
  },
  "SKILL-005": {
    severidade: SEVERIDADE.ERRO,
    resumo: "JSON e YAML distribuídos fazem parse",
  },
  "SKILL-006": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Sem portal de documentação próprio dentro da skill",
  },
  "SKILL-014": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Manual humano em docs/skills/<nome>/index.md, navegável pelo mkdocs.yml da raiz",
  },
  "SKILL-016": {
    severidade: SEVERIDADE.ERRO,
    resumo: "Card da skill no catálogo visual docs/skills/index.md",
  },
  "SKILL-010": {
    severidade: SEVERIDADE.AVISO,
    resumo: "Corpo do SKILL.md abaixo de 500 linhas (limite oficial de Agent Skills)",
  },
  "SKILL-011": {
    severidade: SEVERIDADE.AVISO,
    resumo: "Sem reference órfã: todo arquivo de references/ é roteado por algum link",
  },
  "SKILL-012": {
    severidade: SEVERIDADE.AVISO,
    resumo: "Comando node em forma verificável (<skill>/... ou .agents/skills/<nome>/...)",
  },
  "SKILL-013": {
    severidade: SEVERIDADE.AVISO,
    // Só a presença do arquivo. Os campos de dentro não são verificados.
    resumo: "Arquivo agents/openai.yaml presente",
  },
  "SKILL-015": {
    severidade: SEVERIDADE.AVISO,
    resumo: "Testes em tests/skills/<nome>/ quando a skill distribui scripts",
  },
};

/** Chaves aceitas no frontmatter. Qualquer outra costuma ser erro de digitação. */
const CHAVES_PERMITIDAS = new Set(["name", "description", "license", "allowed-tools", "version"]);

/** Limite da `description`, publicado no guia oficial de Agent Skills. */
const LIMITE_DESCRICAO = 1024;

/** Limite do `name`, publicado no guia oficial de Agent Skills. */
const LIMITE_NOME = 64;

/**
 * Limite do corpo do SKILL.md, em linhas.
 *
 * É o número publicado no guia oficial de autoria de Agent Skills, repetido na
 * seção de orçamento de tokens e no checklist final. Contamos linhas, e não
 * bytes, porque bytes penalizam parágrafo longo — que é questão de estilo — em
 * vez de medir o que o limite existe para proteger: o volume carregado a cada
 * ativação da skill.
 */
const LIMITE_LINHAS_SKILL_MD = 500;

/** Conteúdo que monta um site e nunca deve viajar dentro do pacote. */
const PORTAL_PROIBIDO = ["docs", "mkdocs.yml", "site"];

/** Extensões que este linter sabe abrir para conferir sintaxe. */
const EXTENSOES_ESTRUTURADAS = new Map([
  [".json", "json"],
  [".yaml", "yaml"],
  [".yml", "yaml"],
]);

/**
 * Um achado do linter.
 *
 * @param {string} regra Identificador estável, como `SKILL-004`.
 * @param {object} dados
 * @param {string} dados.titulo Nome curto e fixo do defeito, usado no log e na documentação.
 * @param {string} [dados.detalhe] O que foi encontrado neste caso concreto.
 * @param {string} dados.correcao Instrução imperativa de correção.
 * @param {string} dados.arquivo Caminho relativo à raiz do repositório.
 * @param {number} [dados.linha] Linha do achado, quando existe posição.
 * @param {string} [dados.textoLinha] Conteúdo dessa linha, para o recorte de código.
 * @param {string} [dados.trecho] Texto exato a sublinhar dentro da linha.
 */
function criarProblema(regra, dados) {
  return { regra, severidade: REGRAS[regra].severidade, ...dados };
}

/** Lista os caminhos POSIX relativos de todos os arquivos sob uma raiz. */
async function listarArquivosRelativos(raiz) {
  const encontrados = [];

  async function percorrer(diretorioAtual) {
    const itens = await sistemaArquivos.readdir(diretorioAtual, { withFileTypes: true });
    for (const item of itens.sort((a, b) => a.name.localeCompare(b.name))) {
      const absoluto = caminho.join(diretorioAtual, item.name);
      if (item.isDirectory()) await percorrer(absoluto);
      else if (item.isFile()) {
        encontrados.push(caminho.relative(raiz, absoluto).replaceAll("\\", "/"));
      }
    }
  }

  await percorrer(raiz);
  return encontrados;
}

/**
 * Monta a lista de arquivos que o consumidor realmente recebe.
 * É esta lista — e não a do repositório central — que as regras consultam.
 */
export async function projetarDistribuicao(diretorioSkill, cadastro, nome) {
  const exclusoes = obterExclusoesDistribuicao(cadastro, nome);
  const arquivosFonte = await listarArquivosRelativos(diretorioSkill);
  const distribuidos = arquivosFonte.filter(
    (relativo) => !caminhoExcluidoDaDistribuicao(relativo, exclusoes),
  );
  return { exclusoes, arquivosFonte, arquivos: distribuidos, indice: new Set(distribuidos) };
}

/**
 * Lê o frontmatter com um parser YAML de verdade.
 *
 * O leitor do sincronizador quebra a linha no primeiro `:` e por isso aceita
 * `description: >`, gravando `">"` como descrição. Aqui o bloco é interpretado
 * como YAML, então a forma dobrada aparece pelo que é.
 */
export function lerFrontmatter(conteudo) {
  const correspondencia = conteudo.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!correspondencia) {
    return { frontmatter: null, erro: "Frontmatter ausente ou não delimitado por linhas '---'." };
  }

  try {
    const analisado = YAML.parse(correspondencia[1]);
    if (!analisado || typeof analisado !== "object" || Array.isArray(analisado)) {
      return { frontmatter: null, erro: "Frontmatter deve ser um mapa de campos." };
    }
    return { frontmatter: analisado, erro: null };
  } catch (erro) {
    return { frontmatter: null, erro: `YAML inválido: ${erro.message.split("\n")[0]}` };
  }
}

/**
 * Conta as linhas do corpo, descartando o frontmatter.
 * O limite oficial fala do corpo: o cabeçalho já tem limites próprios de campo.
 */
export function contarLinhasDoCorpo(conteudo) {
  const corpo = conteudo.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, "");
  return corpo.replace(/\r?\n$/, "").split(/\r?\n/).length;
}

/** Localiza a linha de um campo do frontmatter, para o recorte apontar o lugar certo. */
export function localizarLinhaDoCampo(conteudo, campo) {
  const linhas = conteudo.split(/\r?\n/);
  const indice = linhas.findIndex((linha) => linha.startsWith(`${campo}:`));
  return indice < 0 ? null : { linha: indice + 1, texto: linhas[indice] };
}

/**
 * Extrai links markdown relativos, com a linha em que aparecem.
 * Endereços externos, âncoras puras e placeholders (`<algo>`) ficam de fora.
 */
export function extrairLinksMarkdown(conteudo) {
  const padrao = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  const links = [];

  conteudo.split(/\r?\n/).forEach((texto, indice) => {
    for (const achado of texto.matchAll(padrao)) {
      const bruto = achado[1];
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#|<)/i.test(bruto)) continue;
      links.push({ destino: bruto.split("#")[0], bruto, linha: indice + 1, texto });
    }
  });

  return links;
}

/**
 * Extrai comandos `node <arquivo>` com a linha em que aparecem.
 * A posição de comando é o que separa uma ordem executável de um nome de
 * arquivo citado em prosa, como `helpers.js` ou `report.json`.
 */
export function extrairComandosNode(conteudo) {
  const padrao = /\bnode\s+([^\s`"'()]+\.(?:mjs|cjs|js))/g;
  const comandos = [];

  conteudo.split(/\r?\n/).forEach((texto, indice) => {
    for (const achado of texto.matchAll(padrao)) {
      comandos.push({ bruto: achado[1], linha: indice + 1, texto });
    }
  });

  return comandos;
}

/**
 * Traduz o caminho de um comando para `{ skill, caminhoRelativo }`.
 *
 * As duas formas verificáveis são as que o time já usa: o placeholder
 * `<skill>/`, que aponta para a própria skill, e `.agents/skills/<nome>/`, que
 * pode apontar para uma dependência. Um caminho sem prefixo é ambíguo — pode
 * ser um script do projeto consumidor — e vira aviso `SKILL-012`.
 */
export function normalizarComando(bruto, nomeSkill) {
  const normalizado = bruto.replaceAll("\\", "/").replace(/^\.\//, "");

  if (normalizado.startsWith("<skill>/")) {
    return { skill: nomeSkill, caminhoRelativo: normalizado.slice("<skill>/".length) };
  }

  const comPrefixo = normalizado.match(/^\.agents\/skills\/([a-z0-9-]+)\/(.+)$/);
  if (comPrefixo) {
    return { skill: comPrefixo[1], caminhoRelativo: comPrefixo[2] };
  }

  return { skill: null, caminhoRelativo: null };
}

function distanciaDeEdicao(primeira, segunda) {
  const anterior = Array.from({ length: segunda.length + 1 }, (_, indice) => indice);

  for (let i = 1; i <= primeira.length; i += 1) {
    let diagonal = anterior[0];
    anterior[0] = i;
    for (let j = 1; j <= segunda.length; j += 1) {
      const guardado = anterior[j];
      anterior[j] = Math.min(
        anterior[j] + 1,
        anterior[j - 1] + 1,
        diagonal + (primeira[i - 1] === segunda[j - 1] ? 0 : 1),
      );
      diagonal = guardado;
    }
  }

  return anterior[segunda.length];
}

/**
 * Encontra o arquivo distribuído mais parecido com um caminho quebrado.
 *
 * O defeito que a SKILL-003 e a SKILL-004 pegam é quase sempre plural, hífen ou
 * letra trocada. Sugerir o vizinho transforma o achado em correção de um
 * segundo. A tolerância cresce com o tamanho do caminho para não sugerir
 * qualquer coisa em nomes curtos.
 */
export function sugerirCaminhoProximo(alvo, candidatos) {
  let melhor = null;
  let menorDistancia = Number.POSITIVE_INFINITY;

  for (const candidato of candidatos) {
    const distancia = distanciaDeEdicao(alvo, candidato);
    if (distancia < menorDistancia) {
      menorDistancia = distancia;
      melhor = candidato;
    }
  }

  const tolerancia = Math.max(2, Math.floor(alvo.length / 3));
  return menorDistancia <= tolerancia ? melhor : null;
}

// --- Regras -----------------------------------------------------------------

function regraFrontmatter(skill) {
  const { frontmatter, erro } = skill.frontmatter;
  const arquivo = `${skill.caminhoCatalogo}/SKILL.md`;

  if (erro) {
    return [
      criarProblema("SKILL-001", {
        titulo: "frontmatter inválido",
        detalhe: erro,
        correcao: "Use duas chaves simples, 'name' e 'description', cada uma em uma única linha.",
        arquivo,
      }),
    ];
  }

  const problemas = [];
  const desconhecidas = Object.keys(frontmatter).filter((chave) => !CHAVES_PERMITIDAS.has(chave));

  for (const chave of desconhecidas) {
    const posicao = localizarLinhaDoCampo(skill.conteudoSkillMd, chave);
    problemas.push(
      criarProblema("SKILL-001", {
        titulo: "campo desconhecido no frontmatter",
        detalhe: `Campos aceitos: ${[...CHAVES_PERMITIDAS].join(", ")}.`,
        correcao: `Remova '${chave}' ou corrija o nome do campo.`,
        arquivo,
        linha: posicao?.linha,
        textoLinha: posicao?.texto,
        trecho: `${chave}:`,
      }),
    );
  }

  const { name: nome, description: descricao } = frontmatter;
  const posicaoNome = localizarLinhaDoCampo(skill.conteudoSkillMd, "name");
  const posicaoDescricao = localizarLinhaDoCampo(skill.conteudoSkillMd, "description");

  if (typeof nome !== "string" || !new RegExp(`^[a-z0-9-]{1,${LIMITE_NOME}}$`).test(nome)) {
    problemas.push(
      criarProblema("SKILL-001", {
        titulo: "name fora do formato",
        detalhe: `Valor lido: ${JSON.stringify(nome)}.`,
        correcao: `Use de 1 a ${LIMITE_NOME} caracteres, apenas minúsculas, números e hífen.`,
        arquivo,
        linha: posicaoNome?.linha,
        textoLinha: posicaoNome?.texto,
        trecho: "name:",
      }),
    );
  }

  if (typeof descricao !== "string" || descricao.trim().length === 0) {
    problemas.push(
      criarProblema("SKILL-001", {
        titulo: "description ausente ou vazia",
        detalhe: "A description é o campo que decide se a IA ativa a skill.",
        correcao: "Escreva o que a skill faz, quando usar e quando não usar.",
        arquivo,
        linha: posicaoDescricao?.linha,
        textoLinha: posicaoDescricao?.texto,
        trecho: "description:",
      }),
    );
    return problemas;
  }

  if (descricao.includes("\n")) {
    problemas.push(
      criarProblema("SKILL-001", {
        titulo: "description em mais de uma linha",
        detalhe: "Bloco YAML dobrado ou literal: o leitor do catálogo grava só o marcador.",
        correcao: "Escreva a description em uma linha só, sem '>' nem '|'.",
        arquivo,
        linha: posicaoDescricao?.linha,
        textoLinha: posicaoDescricao?.texto,
        trecho: "description:",
      }),
    );
  }

  if (descricao.length > LIMITE_DESCRICAO) {
    problemas.push(
      criarProblema("SKILL-001", {
        titulo: "description acima do limite",
        detalhe: `Tem ${descricao.length} caracteres; o limite oficial é ${LIMITE_DESCRICAO}.`,
        correcao: "Mantenha os sinais de ativação e mova o detalhe para o corpo.",
        arquivo,
        linha: posicaoDescricao?.linha,
        textoLinha: posicaoDescricao?.texto,
        trecho: "description:",
      }),
    );
  }

  return problemas;
}

function regraNomeCoerente(skill) {
  const { frontmatter } = skill.frontmatter;
  const nomeDiretorio = caminho.basename(skill.caminhoCatalogo);
  const nomeFrontmatter = frontmatter?.name;
  const problemas = [];

  if (nomeDiretorio !== skill.nome) {
    problemas.push(
      criarProblema("SKILL-002", {
        titulo: "diretório com nome divergente",
        detalhe: `O catálogo cadastra '${skill.nome}', mas a pasta se chama '${nomeDiretorio}'.`,
        correcao: `Renomeie a pasta para '${skill.nome}' ou ajuste o 'path' do catálogo.`,
        arquivo: "catalog.json",
      }),
    );
  }

  if (typeof nomeFrontmatter === "string" && nomeFrontmatter !== skill.nome) {
    const posicao = localizarLinhaDoCampo(skill.conteudoSkillMd, "name");
    problemas.push(
      criarProblema("SKILL-002", {
        titulo: "frontmatter declara outro nome",
        detalhe: `O catálogo cadastra '${skill.nome}'; o frontmatter declara '${nomeFrontmatter}'.`,
        correcao: `Use 'name: ${skill.nome}'. Pasta, catálogo e frontmatter devem coincidir.`,
        arquivo: `${skill.caminhoCatalogo}/SKILL.md`,
        linha: posicao?.linha,
        textoLinha: posicao?.texto,
        trecho: nomeFrontmatter,
      }),
    );
  }

  return problemas;
}

async function regraLinksResolvem(skill) {
  const problemas = [];
  const arquivosMarkdown = skill.distribuicao.arquivos.filter((relativo) =>
    relativo.toLowerCase().endsWith(".md"),
  );
  let conferidos = 0;

  for (const arquivoMarkdown of arquivosMarkdown) {
    const conteudo = await sistemaArquivos.readFile(
      caminho.join(skill.diretorio, arquivoMarkdown),
      "utf8",
    );
    const diretorioBase = caminho.posix.dirname(arquivoMarkdown);

    for (const link of extrairLinksMarkdown(conteudo)) {
      conferidos += 1;
      const alvo = resolverRelativo(diretorioBase, link.destino);
      if (skill.distribuicao.indice.has(alvo)) continue;

      const padraoExclusao = localizarPadraoExclusao(alvo, skill.distribuicao.exclusoes);
      const excluido = padraoExclusao !== null;
      const sugestao = excluido
        ? null
        : sugerirCaminhoProximo(alvo, skill.distribuicao.arquivos.filter((item) => item.endsWith(".md")));

      problemas.push(
        criarProblema("SKILL-003", {
          titulo: excluido ? "referência fora da distribuição" : "referência não existe",
          detalhe: excluido
            ? `O arquivo existe, mas ${citarExclusao(padraoExclusao)} o remove do pacote.`
            : sugestao
              ? `O arquivo mais próximo no pacote é ${sugestao}.`
              : "Nenhum arquivo distribuído corresponde a esse caminho.",
          correcao: excluido
            ? `${citarRemocao(padraoExclusao)} ou pare de roteá-lo no markdown.`
            : sugestao
              ? `Corrija para ${caminho.posix.relative(diretorioBase === "." ? "" : diretorioBase, sugestao)}.`
              : "Corrija o caminho ou crie o arquivo; a IA que não encontra a referência improvisa.",
          arquivo: `${skill.caminhoCatalogo}/${arquivoMarkdown}`,
          linha: link.linha,
          textoLinha: link.texto,
          trecho: link.bruto,
        }),
      );
    }
  }

  return { problemas, conferidos };
}

function regraComandosExistem(skill, indicePorSkill) {
  const problemas = [];
  const comandos = extrairComandosNode(skill.conteudoSkillMd);

  for (const comando of comandos) {
    const { skill: skillAlvo, caminhoRelativo } = normalizarComando(comando.bruto, skill.nome);
    const posicao = {
      arquivo: `${skill.caminhoCatalogo}/SKILL.md`,
      linha: comando.linha,
      textoLinha: comando.texto,
      trecho: comando.bruto,
    };

    if (!skillAlvo) {
      problemas.push(
        criarProblema("SKILL-012", {
          titulo: "comando não verificável",
          detalhe: "Sem prefixo não dá para distinguir de um script do projeto consumidor.",
          correcao: "Prefixe com '<skill>/' quando o script for da própria skill.",
          ...posicao,
        }),
      );
      continue;
    }

    const distribuicaoAlvo = indicePorSkill.get(skillAlvo);
    if (!distribuicaoAlvo) {
      problemas.push(
        criarProblema("SKILL-004", {
          titulo: "skill desconhecida no comando",
          detalhe: `A skill '${skillAlvo}' não está cadastrada no catálogo.`,
          correcao: "Cadastre a skill no catalog.json ou corrija o caminho.",
          ...posicao,
        }),
      );
      continue;
    }

    if (distribuicaoAlvo.indice.has(caminhoRelativo)) continue;

    const padraoExclusao = localizarPadraoExclusao(caminhoRelativo, distribuicaoAlvo.exclusoes);
    const excluido = padraoExclusao !== null;
    const sugestao = excluido
      ? null
      : sugerirCaminhoProximo(
          caminhoRelativo,
          distribuicaoAlvo.arquivos.filter((item) => /\.(mjs|cjs|js)$/.test(item)),
        );

    problemas.push(
      criarProblema("SKILL-004", {
        titulo: excluido ? "script fora da distribuição" : "script não existe",
        detalhe: excluido
          ? `O arquivo existe, mas ${citarExclusao(padraoExclusao)} o remove do pacote. ` +
            'No consumidor o comando falha com "Cannot find module" e o gate é pulado em silêncio.'
          : sugestao
            ? `O script mais próximo em '${skillAlvo}' é ${sugestao}.`
            : `Nenhum script distribuído em '${skillAlvo}' corresponde a esse caminho.`,
        correcao: excluido
          ? `${citarRemocao(padraoExclusao)}: script que o SKILL.md ordena executar é runtime.`
          : sugestao
            ? `Corrija para ${sugestao}.`
            : "Corrija o caminho ou distribua o script.",
        ...posicao,
      }),
    );
  }

  return { problemas, conferidos: comandos.length };
}

async function regraEstruturadosFazemParse(skill) {
  const problemas = [];
  let conferidos = 0;

  for (const relativo of skill.distribuicao.arquivos) {
    const formato = EXTENSOES_ESTRUTURADAS.get(caminho.extname(relativo).toLowerCase());
    if (!formato) continue;
    conferidos += 1;

    const conteudo = await sistemaArquivos.readFile(caminho.join(skill.diretorio, relativo), "utf8");
    try {
      if (formato === "json") JSON.parse(conteudo);
      else YAML.parse(conteudo);
    } catch (erro) {
      const linha = localizarLinhaDoErro(erro, conteudo);
      problemas.push(
        criarProblema("SKILL-005", {
          titulo: `${formato.toUpperCase()} inválido`,
          detalhe: erro.message.split("\n")[0],
          correcao:
            "Corrija a sintaxe. O hash do diretório não detecta arquivo quebrado: o consumidor recebe assim.",
          arquivo: `${skill.caminhoCatalogo}/${relativo}`,
          linha: linha?.linha,
          textoLinha: linha?.texto,
        }),
      );
    }
  }

  return { problemas, conferidos };
}

async function regraSemPortalInterno(skill) {
  const problemas = [];

  for (const proibido of PORTAL_PROIBIDO) {
    const alvo = caminho.join(skill.diretorio, proibido);
    const existe = await sistemaArquivos.stat(alvo).then(
      () => true,
      () => false,
    );
    if (!existe) continue;

    problemas.push(
      criarProblema("SKILL-006", {
        titulo: "portal de documentação embarcado",
        detalhe:
          "Conteúdo de site dentro da skill viaja na distribuição e vira uma segunda cópia no consumidor, que desatualiza sem avisar.",
        correcao: "Mova as páginas para docs/skills/<nome>/ e registre no nav do mkdocs.yml da raiz.",
        arquivo: `${skill.caminhoCatalogo}/${proibido}`,
      }),
    );
  }

  return problemas;
}

/**
 * Exige documentação legível por pessoas.
 *
 * Uma skill sem manual só é compreensível lendo o SKILL.md, que é escrito para
 * a IA: ele roteia e impõe invariantes, não explica pré-requisitos, configuração
 * nem quando não usar. Sem essa página, quem chega no time depende de perguntar
 * a alguém — e a skill deixa de ser um ativo do time para virar conhecimento de
 * quem a escreveu.
 *
 * São três condições, porque falhar em qualquer uma produz o mesmo resultado
 * para o leitor: a página existe, é navegável e é alcançável pelo catálogo.
 */
async function regraDocumentacaoHumana(skill, raiz, documentacao) {
  const problemas = [];
  const pagina = `docs/skills/${skill.nome}/index.md`;
  const paginaExiste = await sistemaArquivos.stat(caminho.join(raiz, pagina)).then(
    () => true,
    () => false,
  );

  if (!paginaExiste) {
    problemas.push(
      criarProblema("SKILL-014", {
        titulo: "manual humano ausente",
        detalhe:
          "O SKILL.md é escrito para a IA: roteia e impõe invariantes, mas não explica pré-requisitos, configuração nem quando não usar.",
        correcao:
          "Crie a página com: o que a skill é, para que serve e quando não usar, pré-requisitos, configuração, como usar, um exemplo realista e problemas comuns.",
        arquivo: pagina,
      }),
    );
  } else if (documentacao.mkdocs !== null && !documentacao.mkdocs.includes(`skills/${skill.nome}/index.md`)) {
    problemas.push(
      criarProblema("SKILL-014", {
        titulo: "manual fora do nav",
        detalhe: "A página existe, mas não está registrada no nav: ninguém chega nela pelo portal.",
        correcao: `Registre '${pagina}' no nav do mkdocs.yml da raiz, dentro da seção Skills.`,
        arquivo: "mkdocs.yml",
      }),
    );
  }

  const catalogoVisual = "docs/skills/index.md";
  const temCard = documentacao.catalogoVisual?.includes(`](${skill.nome}/index.md)`) ?? false;

  if (!temCard) {
    problemas.push(
      criarProblema("SKILL-016", {
        titulo: "card ausente no catálogo de skills",
        detalhe:
          documentacao.catalogoVisual === null
            ? "O catálogo visual não existe."
            : "Quem abre 'Conhecer as skills' não encontra esta skill: ela fica invisível para quem ainda não sabe que ela existe.",
        correcao: `Adicione um card em ${catalogoVisual} com o ícone, o nome, uma frase do que a skill faz e o link [...](${skill.nome}/index.md).`,
        arquivo: catalogoVisual,
      }),
    );
  }

  return problemas;
}

async function regrasDeQualidade(skill, raiz) {
  const problemas = [];
  const linhasCorpo = contarLinhasDoCorpo(skill.conteudoSkillMd);

  if (linhasCorpo > LIMITE_LINHAS_SKILL_MD) {
    problemas.push(
      criarProblema("SKILL-010", {
        titulo: "SKILL.md acima do limite de linhas",
        detalhe: `O corpo tem ${linhasCorpo} linhas; o limite oficial é ${LIMITE_LINHAS_SKILL_MD}.`,
        correcao: "Mova o detalhe de cada fluxo para references/ e deixe o roteamento no SKILL.md.",
        arquivo: `${skill.caminhoCatalogo}/SKILL.md`,
      }),
    );
  }

  const roteados = await coletarArquivosRoteados(skill);
  for (const relativo of skill.distribuicao.arquivos) {
    if (!relativo.startsWith("references/") || !relativo.endsWith(".md")) continue;
    if (roteados.has(relativo)) continue;
    problemas.push(
      criarProblema("SKILL-011", {
        titulo: "reference órfã",
        detalhe: "Nenhum arquivo do pacote roteia para ela, então a IA nunca vai abri-la.",
        correcao: "Route-a a partir do SKILL.md ou remova o arquivo.",
        arquivo: `${skill.caminhoCatalogo}/${relativo}`,
      }),
    );
  }

  const temOpenaiYaml = await sistemaArquivos
    .stat(caminho.join(skill.diretorio, "agents", "openai.yaml"))
    .then(
      () => true,
      () => false,
    );

  if (!temOpenaiYaml) {
    problemas.push(
      criarProblema("SKILL-013", {
        titulo: "metadados de interface ausentes",
        correcao:
          "Crie o arquivo com display_name, short_description e default_prompt. Recomendado pelo guia; não bloqueia a publicação.",
        arquivo: `${skill.caminhoCatalogo}/agents/openai.yaml`,
      }),
    );
  }

  // Só cobramos teste de quem tem o que testar: a validação já cobre estrutura,
  // frontmatter, referências e sintaxe. O que sobra é comportamento de script, e
  // skill formada só por markdown não tem comportamento próprio a exercitar.
  if (distribuiScripts(skill)) {
    const temTestes = await sistemaArquivos.stat(caminho.join(raiz, "tests", "skills", skill.nome)).then(
      () => true,
      () => false,
    );

    if (!temTestes) {
      problemas.push(
        criarProblema("SKILL-015", {
          titulo: "sem testes próprios",
          detalhe: "A skill distribui scripts, e o comportamento deles não é coberto pela validação.",
          correcao:
            "Teste entradas típicas, entradas inválidas e o código de saída. Recomendado pelo guia; não bloqueia a publicação.",
          arquivo: `tests/skills/${skill.nome}/`,
        }),
      );
    }
  }

  return problemas;
}

/**
 * Diz se a skill entrega código executável ao consumidor.
 *
 * `assets/` fica de fora de propósito: o que está ali é template copiado para a
 * saída, não script que a skill executa.
 */
function distribuiScripts(skill) {
  return skill.distribuicao.arquivos.some(
    (relativo) => /\.(mjs|cjs|js)$/.test(relativo) && !relativo.startsWith("assets/"),
  );
}

// --- Apoio das regras -------------------------------------------------------

function resolverRelativo(diretorioBase, destino) {
  return caminho.posix
    .normalize(caminho.posix.join(diretorioBase === "." ? "" : diretorioBase, destino))
    .replace(/^\.\//, "");
}

/**
 * Devolve o padrão de `distribution.exclude` que cobre um caminho.
 * Nomear o padrão exato é o que transforma "foi excluído" em uma correção:
 * sem isso o autor ainda precisa abrir o catalog.json para descobrir qual regra
 * removeu o arquivo.
 */
function localizarPadraoExclusao(caminhoRelativo, exclusoes) {
  return exclusoes.find((item) => caminhoExcluidoDaDistribuicao(caminhoRelativo, [item])) ?? null;
}

/** Frase pronta para o meio de um texto, com ou sem padrão identificado. */
function citarExclusao(padrao) {
  return padrao ? `o padrão '${padrao}' em distribution.exclude` : "distribution.exclude";
}

/** Alvo pronto para a instrução de remoção. */
function citarRemocao(padrao) {
  return padrao ? `Remova '${padrao}' de distribution.exclude` : "Ajuste distribution.exclude";
}

function localizarLinhaDoErro(erro, conteudo) {
  const numero = erro.linePos?.[0]?.line ?? extrairLinhaDaPosicao(erro, conteudo);
  if (!numero) return null;
  const texto = conteudo.split(/\r?\n/)[numero - 1];
  return texto === undefined ? null : { linha: numero, texto };
}

function extrairLinhaDaPosicao(erro, conteudo) {
  const posicao = /position (\d+)/.exec(erro.message);
  if (!posicao) return null;
  return conteudo.slice(0, Number(posicao[1])).split(/\r?\n/).length;
}

async function coletarArquivosRoteados(skill) {
  const roteados = new Set();

  for (const arquivoMarkdown of skill.distribuicao.arquivos.filter((item) => item.endsWith(".md"))) {
    const conteudo = await sistemaArquivos.readFile(
      caminho.join(skill.diretorio, arquivoMarkdown),
      "utf8",
    );
    const diretorioBase = caminho.posix.dirname(arquivoMarkdown);
    for (const link of extrairLinksMarkdown(conteudo)) {
      roteados.add(resolverRelativo(diretorioBase, link.destino));
    }
    for (const trecho of conteudo.matchAll(/`([^`\s]+\.md)`/g)) {
      roteados.add(resolverRelativo(diretorioBase, trecho[1]));
    }
  }

  return roteados;
}

/**
 * Lê uma vez os dois arquivos do portal que as regras consultam para todas as
 * skills. Ausência não é erro aqui: quem reporta é a regra que depende deles.
 */
async function carregarContextoDocumentacao(raiz) {
  const ler = (relativo) =>
    sistemaArquivos.readFile(caminho.join(raiz, relativo), "utf8").catch(() => null);

  return {
    mkdocs: await ler("mkdocs.yml"),
    catalogoVisual: await ler(caminho.join("docs", "skills", "index.md")),
  };
}

// --- Orquestração -----------------------------------------------------------

/** Carrega tudo que as regras precisam de uma skill, uma vez só. */
async function carregarSkill(raiz, nome, cadastro) {
  const diretorio = caminho.resolve(raiz, cadastro.path);
  const conteudoSkillMd = await sistemaArquivos
    .readFile(caminho.join(diretorio, "SKILL.md"), "utf8")
    .catch(() => null);

  return {
    nome,
    cadastro,
    diretorio,
    caminhoCatalogo: cadastro.path.replaceAll("\\", "/"),
    conteudoSkillMd,
    frontmatter: conteudoSkillMd
      ? lerFrontmatter(conteudoSkillMd)
      : { frontmatter: null, erro: "SKILL.md não encontrado." },
    distribuicao: await projetarDistribuicao(diretorio, cadastro, nome),
  };
}

/**
 * Analisa todas as skills do catálogo (ou apenas as filtradas).
 * Retorna os problemas e as evidências por skill, além da contagem por severidade.
 */
export async function analisarRepositorio(raiz = raizRepositorio, { apenas = null } = {}) {
  const catalogo = await carregarCatalogo(raiz);
  const nomes = Object.keys(catalogo.skills ?? {}).sort();
  const selecionadas = apenas ? nomes.filter((nome) => apenas.includes(nome)) : nomes;

  if (apenas) {
    const inexistentes = apenas.filter((nome) => !nomes.includes(nome));
    if (inexistentes.length > 0) {
      throw new Error(`Skill não encontrada no catálogo: ${inexistentes.join(", ")}.`);
    }
  }

  // Todas as projeções primeiro: SKILL-004 pode apontar para outra skill.
  const skills = new Map();
  for (const nome of nomes) {
    skills.set(nome, await carregarSkill(raiz, nome, catalogo.skills[nome]));
  }
  const indicePorSkill = new Map([...skills].map(([nome, skill]) => [nome, skill.distribuicao]));
  const documentacao = await carregarContextoDocumentacao(raiz);

  const relatorio = [];
  for (const nome of selecionadas) {
    const skill = skills.get(nome);
    const problemas = [...regraFrontmatter(skill), ...regraNomeCoerente(skill)];
    problemas.push(...(await regraSemPortalInterno(skill)));
    problemas.push(...(await regraDocumentacaoHumana(skill, raiz, documentacao)));

    const evidencias = {
      linhasCorpo: 0,
      arquivosDistribuidos: skill.distribuicao.arquivos.length,
      links: 0,
      comandos: 0,
      estruturados: 0,
    };

    if (skill.conteudoSkillMd !== null) {
      const links = await regraLinksResolvem(skill);
      const comandos = regraComandosExistem(skill, indicePorSkill);
      const estruturados = await regraEstruturadosFazemParse(skill);

      problemas.push(...links.problemas, ...comandos.problemas, ...estruturados.problemas);
      problemas.push(...(await regrasDeQualidade(skill, raiz)));

      evidencias.linhasCorpo = contarLinhasDoCorpo(skill.conteudoSkillMd);
      evidencias.links = links.conferidos;
      evidencias.comandos = comandos.conferidos;
      evidencias.estruturados = estruturados.conferidos;
    }

    problemas.sort(
      (a, b) =>
        Number(b.severidade === SEVERIDADE.ERRO) - Number(a.severidade === SEVERIDADE.ERRO) ||
        a.regra.localeCompare(b.regra) ||
        (a.linha ?? 0) - (b.linha ?? 0),
    );
    relatorio.push({ nome, problemas, evidencias });
  }

  const todos = relatorio.flatMap((item) => item.problemas);
  return {
    skills: relatorio,
    erros: todos.filter((problema) => problema.severidade === SEVERIDADE.ERRO).length,
    avisos: todos.filter((problema) => problema.severidade === SEVERIDADE.AVISO).length,
  };
}

// --- Apresentação -----------------------------------------------------------

const LARGURA = 74;

const SIMBOLOS_UNICODE = {
  aprovado: "✓",
  reprovado: "✗",
  barraLinha: "│",
  barraMarca: "╵",
  sublinhado: "─",
  seta: "→",
  separador: "─",
  reticencias: "…",
  ponto: "·",
};

const SIMBOLOS_ASCII = {
  aprovado: "OK",
  reprovado: "X",
  barraLinha: "|",
  barraMarca: "'",
  sublinhado: "~",
  seta: "->",
  separador: "-",
  reticencias: "...",
  ponto: "-",
};

const CODIGOS = {
  vermelho: "31",
  verde: "32",
  amarelo: "33",
  ciano: "36",
  cinza: "90",
  negrito: "1",
};

/**
 * Decide se a saída leva cor.
 *
 * Terminal interativo leva. O GitLab também: o log da job interpreta ANSI, e
 * sem cor a diferença entre erro e aviso some no meio do texto. `NO_COLOR` e
 * `TERM=dumb` desligam em qualquer caso.
 */
export function criarPintor({ ambiente = processo.env, terminal = Boolean(processo.stdout.isTTY) } = {}) {
  const desligado = ambiente.NO_COLOR !== undefined || ambiente.TERM === "dumb";
  const ligado = !desligado && (terminal || Boolean(ambiente.GITLAB_CI) || Boolean(ambiente.FORCE_COLOR));

  const pintar = (texto, ...estilos) =>
    ligado ? `[${estilos.map((estilo) => CODIGOS[estilo]).join(";")}m${texto}[0m` : texto;

  return { ligado, pintar };
}

/**
 * Recorta uma linha longa em volta do trecho ofensor.
 *
 * Sem isso, um SKILL.md com parágrafo de dois mil caracteres imprimiria o
 * parágrafo inteiro no log só para apontar uma palavra.
 */
export function recortarLinha(textoLinha, trecho, { largura = LARGURA, simbolos = SIMBOLOS_UNICODE } = {}) {
  const linha = String(textoLinha).replaceAll("\t", "  ");
  const posicao = trecho ? linha.indexOf(trecho) : -1;

  if (linha.length <= largura) return { texto: linha, coluna: posicao };

  if (posicao < 0) {
    return { texto: `${linha.slice(0, largura - 1)}${simbolos.reticencias}`, coluna: -1 };
  }

  const margem = 16;
  const inicio = Math.max(0, Math.min(posicao - margem, linha.length - largura));
  const fim = Math.min(linha.length, inicio + largura);
  const prefixo = inicio > 0 ? simbolos.reticencias : "";
  const sufixo = fim < linha.length ? simbolos.reticencias : "";

  return {
    texto: `${prefixo}${linha.slice(inicio, fim)}${sufixo}`,
    coluna: posicao - inicio + prefixo.length,
  };
}

function quebrarTexto(texto, largura) {
  const linhas = [];
  let atual = "";

  for (const palavra of String(texto).split(/\s+/).filter(Boolean)) {
    if (atual && `${atual} ${palavra}`.length > largura) {
      linhas.push(atual);
      atual = palavra;
    } else {
      atual = atual ? `${atual} ${palavra}` : palavra;
    }
  }

  if (atual) linhas.push(atual);
  return linhas;
}

function renderizarAchado(problema, { pintar, simbolos, nomeSkill }) {
  const linhas = [];
  const corSeveridade = problema.severidade === SEVERIDADE.ERRO ? "vermelho" : "amarelo";
  const rotulo = `${pintar(problema.regra, "negrito", corSeveridade)} ${simbolos.ponto} ${problema.titulo}`;

  if (problema.linha && problema.textoLinha !== undefined) {
    const numero = String(problema.linha);
    const recuoNumero = " ".repeat(numero.length);
    const { texto, coluna } = recortarLinha(problema.textoLinha, problema.trecho, { simbolos });

    linhas.push(`  ${pintar(`${problema.arquivo}:${problema.linha}`, "ciano")}`);
    linhas.push("");
    linhas.push(`    ${pintar(numero, "cinza")} ${pintar(simbolos.barraLinha, "cinza")} ${texto}`);

    if (coluna >= 0 && problema.trecho) {
      const sublinhado = simbolos.sublinhado.repeat(Math.max(1, problema.trecho.length));
      linhas.push(
        `    ${recuoNumero} ${pintar(simbolos.barraMarca, "cinza")} ${" ".repeat(coluna)}${pintar(sublinhado, corSeveridade)}`,
      );
    }

    linhas.push(`    ${recuoNumero} ${rotulo}`);
  } else {
    // O caminho já costuma conter o nome da skill; só prefixamos quando não contém.
    const prefixo = problema.arquivo.includes(`/${nomeSkill}/`)
      ? ""
      : `${pintar(nomeSkill, "negrito")} ${simbolos.ponto} `;
    linhas.push(`  ${prefixo}${pintar(problema.arquivo, "ciano")}`);
    linhas.push(`    ${rotulo}`);
  }

  if (problema.detalhe) {
    linhas.push("");
    for (const parte of quebrarTexto(problema.detalhe, LARGURA - 4)) linhas.push(`    ${parte}`);
  }

  const correcao = quebrarTexto(problema.correcao, LARGURA - 6);
  linhas.push("");
  correcao.forEach((parte, indice) => {
    linhas.push(indice === 0 ? `    ${pintar(simbolos.seta, corSeveridade)} ${parte}` : `      ${parte}`);
  });

  return linhas;
}

function contarPor(problemas, severidade) {
  return problemas.filter((problema) => problema.severidade === severidade).length;
}

function pluralizar(quantidade, singular, plural) {
  return `${quantidade} ${quantidade === 1 ? singular : plural}`;
}

/**
 * Monta o relatório.
 *
 * Sucesso é uma linha: quem roda o comando dez vezes por dia quer que ele saia
 * do caminho. A evidência do que foi conferido fica atrás de `--detalhado`.
 */
export function formatarRelatorio(resultado, opcoes = {}) {
  const { detalhado = false, ascii = false, pintor = criarPintor() } = opcoes;
  const simbolos = ascii ? SIMBOLOS_ASCII : SIMBOLOS_UNICODE;
  const { pintar } = pintor;

  const totalSkills = resultado.skills.length;
  const reprovado = resultado.erros > 0;
  const partes = [`${pluralizar(totalSkills, "skill", "skills")}`, `${Object.keys(REGRAS).length} regras`];

  if (resultado.erros > 0) partes.push(pintar(pluralizar(resultado.erros, "erro", "erros"), "vermelho"));
  if (resultado.avisos > 0) partes.push(pintar(pluralizar(resultado.avisos, "aviso", "avisos"), "amarelo"));
  if (resultado.erros === 0 && resultado.avisos === 0) partes.push("nenhum achado");

  const simbolo = reprovado
    ? pintar(simbolos.reprovado, "vermelho", "negrito")
    : pintar(simbolos.aprovado, "verde", "negrito");
  const linhas = [`${simbolo} ${partes.join(` ${simbolos.ponto} `)}`];

  if (detalhado) {
    linhas.push("");
    for (const skill of resultado.skills) {
      const evidencias = skill.evidencias;
      linhas.push(`  ${pintar(skill.nome, "negrito")}`);
      linhas.push(
        pintar(
          `    ${evidencias.linhasCorpo} linhas de corpo ${simbolos.ponto} ${evidencias.arquivosDistribuidos} arquivos distribuídos`,
          "cinza",
        ),
      );
      linhas.push(
        pintar(
          `    ${evidencias.links} links ${simbolos.ponto} ${evidencias.comandos} comandos ${simbolos.ponto} ${evidencias.estruturados} arquivos estruturados`,
          "cinza",
        ),
      );
    }
  }

  const render = (severidade) =>
    resultado.skills.flatMap((skill) =>
      skill.problemas
        .filter((problema) => problema.severidade === severidade)
        .flatMap((problema) => ["", ...renderizarAchado(problema, { pintar, simbolos, nomeSkill: skill.nome })]),
    );

  linhas.push(...render(SEVERIDADE.ERRO));

  // No GitLab os avisos ficam dobrados: quem abre a pipeline vê o que reprovou
  // sem rolar por recomendação. Fora do GitLab, saem normalmente.
  const blocoAvisos = render(SEVERIDADE.AVISO);
  if (blocoAvisos.length > 0) {
    const cabecalho = pintar(
      `  ${pluralizar(resultado.avisos, "aviso", "avisos")} de qualidade`,
      "amarelo",
    );
    linhas.push(
      dobrarNoGitLab("avisos_conformidade", cabecalho, blocoAvisos.join("\n"), { ambiente: opcoes.ambiente }),
    );
  }

  if (reprovado) {
    linhas.push("");
    linhas.push(pintar(`  ${simbolos.separador.repeat(LARGURA - 2)}`, "cinza"));
    linhas.push(
      `  ${pintar("Reprovado", "vermelho", "negrito")} ${simbolos.ponto} ${pintar("docs/adicionar-nova-skill.md", "cinza")}`,
    );
  }

  return linhas.join("\n");
}

/**
 * Envolve um bloco em seção dobrável do GitLab.
 * Fora do GitLab, devolve o conteúdo intacto.
 */
export function dobrarNoGitLab(nome, cabecalho, conteudo, opcoes = {}) {
  const ambiente = opcoes.ambiente ?? processo.env;
  const agora = opcoes.agora;
  if (!ambiente.GITLAB_CI || !conteudo.trim()) return conteudo;
  const instante = agora ?? Math.floor(Date.now() / 1000);
  const abrir = `[0Ksection_start:${instante}:${nome}[collapsed=true]\r[0K${cabecalho}`;
  const fechar = `[0Ksection_end:${instante}:${nome}\r[0K`;
  return `${abrir}\n${conteudo}\n${fechar}`;
}

function exibirAjuda() {
  console.log(`Uso:
  node scripts/validar-skill.mjs [<nome>...] [--detalhado] [--ascii]

  <nome>           Analisa apenas as skills informadas. Também aceita --skill <nome>.
  --detalhado      Mostra o que foi conferido em cada skill.
  --ascii          Usa apenas caracteres ASCII no relatório.

Sem nome, analisa todas as skills do catálogo.
Erros reprovam a execução; avisos apenas aparecem no log.

Exemplos:
  npm run validar:skills
  npm run validar:skills -- qa-api
  npm run validar:skills -- qa-api --detalhado`);
}

/**
 * O nome da skill é aceito posicionalmente porque é o uso do dia a dia:
 * `npm run validar:skills -- qa-frontend`. A forma `--skill <nome>` continua
 * válida para quem já a usa em script.
 */
export function interpretarArgumentos(argumentos) {
  const opcoes = { apenas: [], detalhado: false, ascii: false, ajuda: false };

  for (let indice = 0; indice < argumentos.length; indice += 1) {
    const argumento = argumentos[indice];
    if (argumento === "--help" || argumento === "-h") opcoes.ajuda = true;
    else if (argumento === "--detalhado") opcoes.detalhado = true;
    else if (argumento === "--ascii") opcoes.ascii = true;
    else if (argumento === "--skill") {
      const valor = argumentos[indice + 1];
      if (!valor || valor.startsWith("--")) throw new Error("--skill exige o nome da skill.");
      opcoes.apenas.push(valor);
      indice += 1;
    } else if (argumento.startsWith("-")) {
      throw new Error(`Argumento inesperado: ${argumento}`);
    } else opcoes.apenas.push(argumento);
  }

  return opcoes;
}

async function executar() {
  const opcoes = interpretarArgumentos(processo.argv.slice(2));
  if (opcoes.ajuda) {
    exibirAjuda();
    return;
  }

  const resultado = await analisarRepositorio(raizRepositorio, {
    apenas: opcoes.apenas.length > 0 ? opcoes.apenas : null,
  });
  console.log(formatarRelatorio(resultado, { detalhado: opcoes.detalhado, ascii: opcoes.ascii }));
  if (resultado.erros > 0) processo.exitCode = 1;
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
