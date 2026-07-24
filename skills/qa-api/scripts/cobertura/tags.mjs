// Parser das tags de rastreabilidade declaradas nos specs, imediatamente acima de cada it:
//   // @endpoint POST /recursos  @cat CAT-01  @alvo criacao-persistida
//
// Fonte unica: tanto o gerador de relatorio (qa-cobertura) quanto o gate estrutural
// (validar-suite-gerada, check QAAPI-020) leem as tags por aqui, evitando divergencia
// entre dois parsers.

import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

// Detecta chamadas de it/it.only/it.skip com o titulo comecando por aspa ou crase.
const IT_RE = /(?<![.\w$])it(?:\.(?:only|skip))?\s*\(\s*(["'`])/g;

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

// Extrai endpoint, lista de cats e alvo de uma linha de tag.
export function parseTagString(texto) {
  const endpointMatch = /@endpoint\s+(.*?)(?=\s+@|\s*$)/.exec(texto);
  const alvoMatch = /@alvo\s+(\S+)/.exec(texto);
  const cats = [];
  const catRe = /@cat\s+(CAT-\d{2})/g;
  let match;
  while ((match = catRe.exec(texto)) !== null) {
    if (!cats.includes(match[1])) cats.push(match[1]);
  }
  const endpoint = endpointMatch ? endpointMatch[1].trim() : null;
  const alvo = alvoMatch ? alvoMatch[1] : null;
  return { endpoint, cats, alvo, temTag: endpoint !== null || cats.length > 0 };
}

// Procura, no bloco de comentarios // contiguo imediatamente acima do it, a
// primeira linha que carrega uma tag. Uma linha em branco ou de codigo encerra
// o bloco (respeitando "imediatamente acima").
function lerTagAcima(linhas, linhaDoIt) {
  for (let indice = linhaDoIt - 1; indice >= 0; indice -= 1) {
    const bruto = linhas[indice].trim();
    if (!bruto.startsWith("//")) break;
    const conteudo = bruto.replace(/^\/\/+\s?/, "");
    if (/@endpoint|@cat|@alvo/.test(conteudo)) return parseTagString(conteudo);
  }
  return { endpoint: null, cats: [], alvo: null, temTag: false };
}

// Extrai uma entrada por it encontrado no source, com titulo e tags associadas.
export function extrairTags(source, arquivo = "") {
  const linhas = String(source).split(/\r?\n/);
  const entradas = [];
  for (let indice = 0; indice < linhas.length; indice += 1) {
    const linha = linhas[indice];
    IT_RE.lastIndex = 0;
    let match;
    while ((match = IT_RE.exec(linha)) !== null) {
      const aspa = match[1];
      const colunaAspa = match.index + match[0].length - 1;
      const titulo = lerTitulo(linhas, indice, colunaAspa, aspa);
      const tag = lerTagAcima(linhas, indice);
      entradas.push({
        arquivo,
        linha: indice + 1,
        titulo,
        endpoint: tag.endpoint,
        cats: tag.cats,
        alvo: tag.alvo,
        semTag: !tag.temTag,
      });
    }
  }
  return entradas;
}

// Percorre um diretorio recursivamente e extrai as tags de todos os *.cy.js.
// Devolve tambem, para cada it, o arquivo relativo ao diretorio de origem.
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
