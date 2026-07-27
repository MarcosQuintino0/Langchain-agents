// O gate nao enxerga o backend, entao nao ha como travar "o agente rodou affected?".
// O que da para travar e a CORRETUDE DO COMANDO DOCUMENTADO — e isso importa porque as duas
// formas erradas ja aconteceram de verdade neste projeto:
//   sem --graph            -> "graph file not found", e o agente volta pro grep (medido: 0 de 3
//                             rodadas usaram o grafo antes de a instrucao trazer o --graph)
//   --relation extends     -> "No affected nodes found" em grafo Java, porque a aresta chama
//                             "inherits". Vazio com cara de resposta legitima e pior que erro:
//                             le-se como "esse recurso nao tem dependente / nao tem herdeiro".

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const REFERENCIAS = path.join(REPOSITORY_ROOT, "skills", "qa-api", "references");

const COMANDOS_DE_GRAFO = /graphify\s+(query|affected|path|explain)\b[^\n`]*/g;

function markdownsDaSkill() {
  return fs
    .readdirSync(REFERENCIAS)
    .filter((nome) => nome.endsWith(".md"))
    .map((nome) => path.join(REFERENCIAS, nome));
}

// Citacao em prosa (`graphify query`) explica; bloco cercado e o que se copia e cola. So o
// segundo precisa da invocacao completa, entao a deteccao acompanha as cercas de verdade em
// vez de adivinhar pelo formato da linha.
function invocacoes() {
  const encontradas = [];
  for (const arquivo of markdownsDaSkill()) {
    const linhas = fs.readFileSync(arquivo, "utf8").split(/\r?\n/);
    let dentroDeCerca = false;
    linhas.forEach((linha, indice) => {
      if (/^\s*```/.test(linha)) {
        dentroDeCerca = !dentroDeCerca;
        return;
      }
      for (const match of linha.matchAll(COMANDOS_DE_GRAFO)) {
        encontradas.push({
          arquivo: path.relative(REPOSITORY_ROOT, arquivo),
          linha: indice + 1,
          comando: match[1],
          texto: match[0].trim(),
          emBlocoDeCodigo: dentroDeCerca,
        });
      }
    });
  }
  return encontradas;
}

test("todo comando de grafo copiável traz --graph", () => {
  const semGraph = invocacoes()
    .filter((item) => item.emBlocoDeCodigo)
    .filter((item) => !item.texto.includes("--graph"));

  assert.deepEqual(
    semGraph,
    [],
    "Sem --graph o Graphify procura em ./graphify-out a partir do diretorio atual e falha com " +
      '"graph file not found" — foi o motivo medido de a consulta nunca ter sido usada.\n' +
      semGraph.map((item) => `  - ${item.arquivo}:${item.linha} → ${item.texto}`).join("\n"),
  );
});

test("nenhuma referência recomenda filtrar affected por relação inexistente no grafo Java", () => {
  const comExtends = invocacoes().filter(
    (item) => item.comando === "affected" && /--relation\s+extends\b/.test(item.texto),
  );

  assert.deepEqual(
    comExtends,
    [],
    'Verificado no CLI 0.9.26: "--relation extends" devolve "No affected nodes found" num grafo ' +
      'Java, porque a heranca sai como "inherits". Use inherits, ou rode sem --relation.\n' +
      comExtends.map((item) => `  - ${item.arquivo}:${item.linha} → ${item.texto}`).join("\n"),
  );
});

test("a descoberta manda rodar affected sem filtro antes de filtrar", () => {
  const descobrir = fs.readFileSync(path.join(REFERENCIAS, "descobrir-backend.md"), "utf8");

  assert.match(descobrir, /graphify affected/, "descobrir-backend.md precisa trazer o comando");
  assert.match(
    descobrir,
    /sem `--relation` primeiro/i,
    "a regra que evita o vazio silencioso precisa estar escrita, nao subentendida",
  );
  assert.match(
    descobrir,
    /No affected nodes found/,
    "citar a saida exata do caso ruim: e o que permite reconhecer o falso negativo",
  );
});

test("a CAT-07 traz o comando junto da regra, não só a prosa", () => {
  const catalogo = fs.readFileSync(path.join(REFERENCIAS, "catalogo-de-testes.md"), "utf8");
  const cat07 = catalogo.slice(catalogo.indexOf("## 7."), catalogo.indexOf("## 8."));

  assert.match(
    cat07,
    /graphify affected/,
    "prosa generica teve 0 de 12 rodadas de aderencia; a regra da CAT-07 precisa do comando ao lado",
  );
  assert.match(
    cat07,
    /migra(ç|c)(ã|a)o/i,
    "o limite honesto precisa continuar: o grafo ve a referencia no codigo, a migracao diz se o banco bloqueia",
  );
});

// A skill afirmou por muito tempo que "campo cuja validacao o controller sobrescreve volta a
// exigir profundidade completa naquele campo". Isso e INEXEQUIVEL: categoriasAplicaveis recebe
// UMA profundidade por recurso, e as excecoes por campo (naoAplica/pendente/bloqueada) so fecham
// categorias — nenhuma reabre. Um agente que seguisse a regra teria o trabalho descartado em
// silencio: as celulas continuam "dispensada".
//
// Este guard trava as duas pontas: a regra inexequivel nao volta ao texto, e o codigo nao perde
// a propriedade que a torna inexequivel sem que a documentacao seja revista junto.
test("nenhuma referência promete profundidade completa por campo", () => {
  const arquivos = [
    path.join(REPOSITORY_ROOT, "skills", "qa-api", "SKILL.md"),
    ...markdownsDaSkill(),
  ];
  const promessas = [];

  for (const arquivo of arquivos) {
    const linhas = fs.readFileSync(arquivo, "utf8").split(/\r?\n/);
    linhas.forEach((linha, indice) => {
      // "profundidade completa naquele campo" / "completa nesse campo" e variantes.
      if (/profundidade\s+completa\s+n[ae]?(quele|sse|o)\s+campo/i.test(linha)) {
        promessas.push(`${path.relative(REPOSITORY_ROOT, arquivo)}:${indice + 1} → ${linha.trim()}`);
      }
    });
  }

  assert.deepEqual(
    promessas,
    [],
    "A profundidade é por recurso: o gate não tem como reabrir CAT-02/CAT-04 num campo isolado, " +
      "e a regra manda a IA fazer trabalho que o relatório descarta.\n" +
      "Use: recurso que reimplementa validação declara profundidade \"completa\" inteiro.\n" +
      promessas.join("\n"),
  );
});

test("o código continua sem suportar profundidade por campo", async () => {
  const regras = await import(
    "../../../skills/qa-api/scripts/cobertura/campos/regras.mjs"
  );
  const campo = { tipos: ["string"], maxLength: 255 };

  assert.deepEqual(
    regras.categoriasAplicaveis(campo, "contrato"),
    ["CAT-03"],
    "contrato dispensa CAT-02/CAT-04 em TODOS os campos",
  );
  assert.deepEqual(
    regras.ESTADOS_DE_EXCECAO,
    ["naoAplica", "pendente", "bloqueada"],
    "se um estado que REABRE categoria for adicionado, a regra por campo passa a ser possível " +
      "e a documentação precisa ser revista junto — este teste é o lembrete",
  );
});
