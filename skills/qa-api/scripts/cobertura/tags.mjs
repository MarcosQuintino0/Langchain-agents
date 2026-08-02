// Parser das tags de rastreabilidade declaradas nos specs, imediatamente acima de cada it:
//   // @endpoint POST /recursos  @cat CAT-01  @alvo criacao-persistida
//   // @endpoint POST /recursos  @cat CAT-04  @campo titulo  @alvo probe-comprimento
//
// A tag @bug marca um it vermelho por defeito CONFIRMADO do produto (nunca suspeita): ela
// separa "vermelho esperado" de "regressao nova", que hoje sao indistinguiveis no codigo.
// A descricao vive na linha // bug: logo abaixo da linha de tags.
//
// A tag @campo e a PROVA da cobertura por campo: um gate estatico nao consegue deduzir do
// corpo do teste qual campo foi exercitado, entao o autor carimba e o cruzamento com o
// schema (denominador) vira aritmetica verificavel. Aceita mais de um campo separado por
// virgula quando um mesmo cenario comprova todos eles.
//
// Fonte unica: tanto o gerador de relatorio (qa-cobertura) quanto o gate estrutural
// (validar-suite-gerada, check QAAPI-020) leem as tags por aqui, evitando divergencia
// entre dois parsers. O mascaramento de codigo vem de ./codigo.mjs (o mesmo do gate),
// para que "o que e um teste real" seja decidido igual nos dois.

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { maskNonCode, stripComments } from "./codigo.mjs";
import {
  bindingsDoBloco,
  blocoDoIt,
  blocosDataDriven,
  resolverTemplate,
} from "./dinamicos.mjs";

// Detecta chamadas de it/test/specify (e .only/.skip) com titulo em aspa ou crase.
// Captura o nome (grupo 1) e a aspa de abertura (grupo 2).
const IT_RE = /(?<![.\w$])(it|test|specify)(?:\.(?:only|skip))?\s*\(\s*(["'`])/g;

// Le o titulo do it a partir da aspa/crase de abertura, mantendo o texto bruto
// (inclusive ${...} de template literals) ate a aspa de fechamento nao escapada.
function lerTitulo(linhas, linhaInicial, colunaAspa, aspa) {
  let texto = "";
  let linha = linhaInicial;
  let coluna = colunaAspa + 1;
  while (linha < linhas.length) {
    const conteudo = linhas[linha];
    while (coluna < conteudo.length) {
      const caractere = conteudo[coluna];
      if (caractere === "\\") {
        texto += caractere + (conteudo[coluna + 1] ?? "");
        coluna += 2;
        continue;
      }
      if (caractere === aspa) return texto;
      texto += caractere;
      coluna += 1;
    }
    // string/template continuou na proxima linha
    texto += "\n";
    linha += 1;
    coluna = 0;
    if (linha - linhaInicial > 50) break; // guarda contra runaway
  }
  return texto;
}

// Extrai endpoint, cats validas, cats invalidas, campos e alvo de uma linha de tag.
export function parseTagString(texto) {
  const endpointMatch = /@endpoint\s+(.*?)(?=\s+@|\s*$)/.exec(texto);
  const alvoMatch = /@alvo\s+(\S+)/.exec(texto);
  const campos = [];
  // Aceita "@campo a", "@campo a,b" e repeticoes da tag. A forma entre aspas existe para
  // campo cujo nome comeca com @ (discriminador "@type" de filtro polimorfico): sem ela o
  // nome colidiria com o inicio de outra tag e o campo ficaria inexprimivel.
  const campoRe = /@campo\s+(?:"([^"]+)"|'([^']+)'|([^\s@]+))/g;
  let campoMatch;
  while ((campoMatch = campoRe.exec(texto)) !== null) {
    const bruto = campoMatch[1] ?? campoMatch[2] ?? campoMatch[3] ?? "";
    for (const parte of bruto.split(",")) {
      const nome = parte.trim();
      if (nome !== "" && !campos.includes(nome)) campos.push(nome);
    }
  }
  const cats = [];
  const catsInvalidas = [];
  // Captura CAT- seguido de digitos (guloso) para NAO confundir CAT-010 com CAT-01.
  const catRe = /@cat\s+(CAT-\d+)/g;
  let match;
  while ((match = catRe.exec(texto)) !== null) {
    const valor = match[1];
    if (/^CAT-(0[1-9]|1[0-2])$/.test(valor)) {
      if (!cats.includes(valor)) cats.push(valor);
    } else if (!catsInvalidas.includes(valor)) {
      catsInvalidas.push(valor);
    }
  }
  const endpoint = endpointMatch ? endpointMatch[1].trim() : null;
  const alvo = alvoMatch ? alvoMatch[1] : null;
  // @bug e um marcador sem valor: o motivo vai na linha "// bug:" seguinte, onde cabe prosa.
  const bug = /@bug\b/.test(texto);
  return {
    endpoint,
    cats,
    catsInvalidas,
    campos,
    alvo,
    bug,
    temTag: endpoint !== null || cats.length > 0 || campos.length > 0,
  };
}

// Procura, no bloco de comentarios // contiguo acima do it, a primeira linha que carrega
// uma tag. Linhas em branco sao puladas (igual ao gate); uma linha de codigo encerra o bloco.
// Devolve tambem o texto bruto da linha: e nele que uma tag dinamica carrega os ${...}.
function lerTagAcima(linhas, linhaDoIt) {
  for (let indice = linhaDoIt - 1; indice >= 0; indice -= 1) {
    const bruto = linhas[indice].trim();
    if (bruto === "") continue;
    if (!bruto.startsWith("//")) break;
    const conteudo = bruto.replace(/^\/\/+\s?/, "");
    if (/@endpoint|@cat|@campo|@alvo|@bug/.test(conteudo)) {
      return {
        ...parseTagString(conteudo),
        textoBruto: conteudo,
        motivoBug: lerMotivoBug(linhas, indice),
      };
    }
  }
  return {
    endpoint: null,
    cats: [],
    catsInvalidas: [],
    campos: [],
    alvo: null,
    bug: false,
    motivoBug: null,
    temTag: false,
    textoBruto: undefined,
  };
}

// Le a descricao do defeito na linha "// bug: ..." imediatamente abaixo da linha de tags.
// Fica separada da linha de tags porque e prosa: o que o contrato exige e o que a API faz.
function lerMotivoBug(linhas, linhaDaTag) {
  for (let indice = linhaDaTag + 1; indice < linhas.length; indice += 1) {
    const bruto = linhas[indice].trim();
    if (bruto === "") continue;
    if (!bruto.startsWith("//")) return null;
    const conteudo = bruto.replace(/^\/\/+\s?/, "");
    const motivo = /^bug:\s*(.+)$/i.exec(conteudo);
    if (motivo) return motivo[1].trim();
    if (/@endpoint|@cat|@campo|@alvo|@bug/.test(conteudo)) return null;
  }
  return null;
}

// Extrai uma entrada por it REAL (nao comentado, nao dentro de string) no source.
export function extrairTags(source, arquivo = "") {
  const semComentarios = stripComments(source); // comentarios viram espaco; strings preservadas
  const semCodigoMorto = maskNonCode(source); // strings/comentarios/regex viram espaco
  const linhasCodigo = semComentarios.split(/\r?\n/);
  const linhasOrig = source.split(/\r?\n/);
  const entradas = [];
  // Blocos data-driven do arquivo, calculados uma vez: um `it` com titulo template dentro de
  // um `[...].forEach(...)` literal vira uma entrada por caso, com o titulo ja resolvido —
  // que e o texto que o report.json realmente traz.
  const blocos = blocosDataDriven(source);

  let match;
  IT_RE.lastIndex = 0;
  while ((match = IT_RE.exec(semComentarios)) !== null) {
    const nome = match[1];
    // Confirma que o it/test/specify e codigo real: no source mascarado, o nome
    // continua la (nao virou espaco por estar dentro de string/comentario).
    if (semCodigoMorto.slice(match.index, match.index + nome.length) !== nome) continue;

    const aspa = match[2];
    const aspaIndex = match.index + match[0].length - 1;
    const antes = semComentarios.slice(0, aspaIndex);
    const linhaIndice = antes.split(/\r?\n/).length - 1;
    const colunaAspa = aspaIndex - (antes.lastIndexOf("\n") + 1);

    const titulo = lerTitulo(linhasCodigo, linhaIndice, colunaAspa, aspa);
    const tag = lerTagAcima(linhasOrig, linhaIndice);
    const base = {
      arquivo,
      linha: linhaIndice + 1,
      endpoint: tag.endpoint,
      cats: tag.cats,
      campos: tag.campos ?? [],
      alvo: tag.alvo,
      bug: tag.bug === true,
      motivoBug: tag.motivoBug ?? null,
      semTag: !tag.temTag,
    };
    const tagDinamica = typeof tag.textoBruto === "string" && tag.textoBruto.includes("${");

    // Resolucao data-driven: titulo e tag saem do MESMO binding, caso a caso, para a celula
    // do relatorio (endpoint x cat x campo) acompanhar a execucao que o Cypress produz.
    const bloco = blocoDoIt(match.index, blocos);
    const bindings = bloco && titulo.includes("${") ? bindingsDoBloco(bloco) : undefined;
    const titulos = bindings?.map((binding) => resolverTemplate(titulo, binding));
    const titulosValidos =
      titulos !== undefined &&
      titulos.every((resolvido) => resolvido !== undefined) &&
      new Set(titulos).size === titulos.length;

    if (titulosValidos) {
      for (let indice = 0; indice < titulos.length; indice += 1) {
        let tagDoCaso = tag;
        let tagNaoResolvida = false;
        if (tagDinamica) {
          const linhaResolvida = resolverTemplate(tag.textoBruto, bindings[indice]);
          if (linhaResolvida === undefined) tagNaoResolvida = true;
          else tagDoCaso = parseTagString(linhaResolvida);
        }
        entradas.push({
          ...base,
          endpoint: tagDoCaso.endpoint,
          cats: tagDoCaso.cats,
          campos: tagDoCaso.campos ?? [],
          alvo: tagDoCaso.alvo,
          bug: tagDoCaso.bug === true,
          motivoBug: tag.motivoBug ?? null,
          semTag: !tagDoCaso.temTag,
          titulo: titulos[indice],
          tituloTemplate: titulo,
          dataDriven: true,
          ...(tagNaoResolvida ? { tagDinamicaNaoResolvida: true } : {}),
        });
      }
      continue;
    }

    // Tag com ${...} fora de um bloco resolvivel nao rastreia celula nenhuma: o flag deixa
    // o gate reprovar em vez de aceitar uma tag que nunca casa com endpoint real.
    entradas.push({ ...base, titulo, ...(tagDinamica ? { tagDinamicaNaoResolvida: true } : {}) });
  }
  return entradas;
}

// Percorre um diretorio recursivamente e extrai as tags de todos os *.cy.js.
export function percorrerSpecs(dir) {
  const its = [];
  const visitar = (diretorio) => {
    let entradas;
    try {
      entradas = readdirSync(diretorio, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entrada of entradas) {
      const caminho = join(diretorio, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name === ".git") continue;
        visitar(caminho);
      } else if (entrada.isFile() && entrada.name.endsWith(".cy.js")) {
        const source = readFileSync(caminho, "utf8");
        const relativo = relative(dir, caminho).replaceAll("\\", "/");
        for (const it of extrairTags(source, relativo)) its.push(it);
      }
    }
  };
  visitar(dir);
  return its;
}
