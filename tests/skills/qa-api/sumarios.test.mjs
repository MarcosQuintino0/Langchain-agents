// O Sumario de uma referencia e indice de navegacao: quando ele deriva das secoes reais, a IA
// procura por um titulo que nao existe ou nunca descobre uma secao que existe. Aconteceu em
// padroes-de-codigo-cypress.md, que perdeu duas entradas ("Data-driven e tags dinamicas" e
// "Nomear o contrato para leitura em portugues") conforme o arquivo cresceu.
//
// Mesma logica do guard de versao do Graphify: o que nao tem trava, deriva.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const REFERENCIAS = path.join(REPOSITORY_ROOT, "skills", "qa-api", "references");

// Sumario e titulo descrevem a mesma secao em formatos legitimamente diferentes:
//   titulo  "## 1. Fluxo principal e resposta (`CAT-01`)"
//   sumario "- `CAT-01` — Fluxo principal e resposta"
//   titulo  "## Usar o Graphify (obrigatório por padrão)"
//   sumario "- Usar o Graphify (obrigatório por padrão) — validar, consultar, ... e só então ler"
// Casar por igualdade ou por prefixo reprova os dois casos acima, que estao certos. A regra que
// funciona e comparar o CONJUNTO de palavras significativas, aceitando que um lado detalhe mais.
const IRRELEVANTES = new Set(["o", "a", "e", "de", "do", "da", "em", "por", "para", "com", "que", "só", "então"]);

function normalizar(texto) {
  return texto.replace(/`/g, "").replace(/\*\*/g, "").trim().toLowerCase();
}

function tokens(texto) {
  return new Set(
    normalizar(texto)
      .replace(/^\d+\.\s*/, "")
      .split(/[^0-9a-zà-ú-]+/i)
      .filter((palavra) => palavra && !IRRELEVANTES.has(palavra)),
  );
}

function contem(maior, menor) {
  for (const palavra of menor) if (!maior.has(palavra)) return false;
  return true;
}

function descrevemAmesmaSecao(titulo, item) {
  const a = tokens(titulo);
  const b = tokens(item);
  return contem(a, b) || contem(b, a);
}

function lerSecoesEsumario(arquivo) {
  const linhas = fs.readFileSync(arquivo, "utf8").split(/\r?\n/);
  const secoes = [];
  const sumario = [];
  let dentroDoSumario = false;
  let dentroDeCerca = false;

  for (const linha of linhas) {
    if (/^\s*```/.test(linha)) dentroDeCerca = !dentroDeCerca;
    if (dentroDeCerca) continue;

    const titulo = /^##\s+(.*)$/.exec(linha);
    if (titulo) {
      dentroDoSumario = normalizar(titulo[1]) === "sumário";
      if (!dentroDoSumario) secoes.push(titulo[1].trim());
      continue;
    }
    if (dentroDoSumario) {
      const item = /^\s*-\s+(.*)$/.exec(linha);
      if (item) sumario.push(item[1].trim());
    }
  }
  return { secoes, sumario };
}

function referenciasComSumario() {
  return fs
    .readdirSync(REFERENCIAS)
    .filter((nome) => nome.endsWith(".md"))
    .map((nome) => path.join(REFERENCIAS, nome))
    .filter((arquivo) => /^##\s+Sumário\s*$/m.test(fs.readFileSync(arquivo, "utf8")));
}

test("todo Sumário lista as seções que o arquivo realmente tem", () => {
  const problemas = [];

  for (const arquivo of referenciasComSumario()) {
    const { secoes, sumario } = lerSecoesEsumario(arquivo);
    const rel = path.relative(REPOSITORY_ROOT, arquivo);

    for (const secao of secoes) {
      if (!sumario.some((item) => descrevemAmesmaSecao(secao, item))) {
        problemas.push(`${rel}: seção "${secao}" existe e não está no Sumário`);
      }
    }

    for (const item of sumario) {
      if (!secoes.some((secao) => descrevemAmesmaSecao(secao, item))) {
        problemas.push(`${rel}: Sumário aponta "${item}", que não é seção do arquivo`);
      }
    }
  }

  assert.deepEqual(problemas, [], `Sumário fora de sincronia:\n${problemas.join("\n")}`);
});

test("padroes-de-codigo-cypress tem uma única seção data-driven", () => {
  const { secoes } = lerSecoesEsumario(path.join(REFERENCIAS, "padroes-de-codigo-cypress.md"));
  const dataDriven = secoes.filter((secao) => /data-driven/i.test(secao));

  assert.equal(
    dataDriven.length,
    1,
    `Duas seções sobre a mesma regra divergem com o tempo — foi o que aconteceu com a versão do ` +
      `Graphify em quatro arquivos. Encontradas: ${dataDriven.join(", ")}`,
  );
});

test("a fusão preservou as regras que só existiam na segunda seção", () => {
  // Sem a marcação de ênfase: o negrito pode envolver um recorte diferente da frase sem que
  // nenhuma regra tenha mudado.
  const conteudo = fs
    .readFileSync(path.join(REFERENCIAS, "padroes-de-codigo-cypress.md"), "utf8")
    .replace(/\*\*/g, "");

  // Markdown quebra linha no meio da frase, entao a busca precisa tolerar a quebra: exigir
  // tudo numa linha reprovaria texto presente e correto.
  const frase = (texto) => new RegExp(texto.split(/\s+/).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "i");

  // Cada uma destas vinha exclusivamente de "## Cenários data-driven", removida na fusão.
  const regras = [
    frase("entrada que exercita, a expectativa própria e texto suficiente para formar título único"),
    frase("não juntar regras, campos ou oráculos diferentes apenas para diminuir linhas"),
    frase("título resolvido de cada caso"),
  ];

  for (const regra of regras) {
    assert.match(conteudo, regra, `regra perdida na fusão: ${regra.source.slice(0, 70)}…`);
  }

  // Auditoria da fusao pegou este estreitamento: a exigencia era GERAL para qualquer loop
  // data-driven e ficou amarrada a "Em varredura por campo", o que permite ler que invariante
  // transversal (CAT-08) esta dispensada dela. O escopo geral precisa continuar explicito.
  assert.match(
    conteudo,
    frase("Em qualquer loop data-driven"),
    "a regra de entrada/expectativa/título único vale para todo data-driven, não só varredura por campo",
  );
});
