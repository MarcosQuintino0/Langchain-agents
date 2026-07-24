// Parser das tags de rastreabilidade declaradas nos specs, imediatamente acima de cada it:
//   // @endpoint POST /recursos  @cat CAT-01  @alvo criacao-persistida
//
// Fonte unica: tanto o gerador de relatorio (qa-cobertura) quanto o gate estrutural
// (validar-suite-gerada, check QAAPI-020) leem as tags por aqui, evitando divergencia
// entre dois parsers. O mascaramento de codigo vem de ./codigo.mjs (o mesmo do gate),
// para que "o que e um teste real" seja decidido igual nos dois.

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

import { maskNonCode, stripComments } from "./codigo.mjs";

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

// Extrai endpoint, cats validas, cats invalidas e alvo de uma linha de tag.
export function parseTagString(texto) {
  const endpointMatch = /@endpoint\s+(.*?)(?=\s+@|\s*$)/.exec(texto);
  const alvoMatch = /@alvo\s+(\S+)/.exec(texto);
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
  return {
    endpoint,
    cats,
    catsInvalidas,
    alvo,
    temTag: endpoint !== null || cats.length > 0,
  };
}

// Procura, no bloco de comentarios // contiguo acima do it, a primeira linha que carrega
// uma tag. Linhas em branco sao puladas (igual ao gate); uma linha de codigo encerra o bloco.
function lerTagAcima(linhas, linhaDoIt) {
  for (let indice = linhaDoIt - 1; indice >= 0; indice -= 1) {
    const bruto = linhas[indice].trim();
    if (bruto === "") continue;
    if (!bruto.startsWith("//")) break;
    const conteudo = bruto.replace(/^\/\/+\s?/, "");
    if (/@endpoint|@cat|@alvo/.test(conteudo)) return parseTagString(conteudo);
  }
  return { endpoint: null, cats: [], catsInvalidas: [], alvo: null, temTag: false };
}

// Extrai uma entrada por it REAL (nao comentado, nao dentro de string) no source.
export function extrairTags(source, arquivo = "") {
  const semComentarios = stripComments(source); // comentarios viram espaco; strings preservadas
  const semCodigoMorto = maskNonCode(source); // strings/comentarios/regex viram espaco
  const linhasCodigo = semComentarios.split(/\r?\n/);
  const linhasOrig = source.split(/\r?\n/);
  const entradas = [];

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
    entradas.push({
      arquivo,
      linha: linhaIndice + 1,
      titulo,
      endpoint: tag.endpoint,
      cats: tag.cats,
      alvo: tag.alvo,
      semTag: !tag.temTag,
    });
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
