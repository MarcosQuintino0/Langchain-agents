// Congela o contrato de resolução de símbolo do Graphify — o comportamento em que a
// descoberta se apoia para fazer a pergunta inversa ("quem depende deste símbolo").
//
// Por que congelar: a referência instrui o agente a NÃO ler `No unique node match` como
// "não há dependente" e a NÃO usar `explain` para desambiguar. Essas duas instruções só
// fazem sentido enquanto o resolvedor se comportar assim. Se uma versão futura tornar o
// `explain` estrito, ou fizer o `affected` escolher no empate, estes testes quebram e a
// referência precisa ser reavaliada — em vez de seguir alertando sobre um risco extinto,
// ou pior, calando sobre um risco novo.
//
// Os grafos são sintéticos e mínimos: `affected`/`explain` só carregam o JSON, não exigem
// extração. Quando o CLI não está instalado (CI sem o Graphify), a parte de comportamento
// é pulada e a de documentação continua valendo.

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const DESCOBRIR = path.join(REPOSITORY_ROOT, "skills", "qa-api", "references", "descobrir-backend.md");

function no(id, label, arquivo, linha) {
  return { id, label, source_file: arquivo, source_location: linha, file_type: "code" };
}

// Dois nós com o MESMO rótulo: o empate que a referência descreve.
const GRAFO_AMBIGUO = {
  directed: true,
  nodes: [
    no("a_contact", "Contact", "src/entity/Contact.java", "L2"),
    no("b_contact", "Contact", "src/dto/Contact.java", "L3"),
    no("c_ticket", "Ticket", "src/entity/Ticket.java", "L4"),
  ],
  edges: [
    {
      source: "c_ticket",
      target: "a_contact",
      relation: "references",
      source_file: "src/entity/Ticket.java",
      source_location: "L4",
    },
  ],
};

// Nenhum nó chamado "Contact": só um vizinho de nome parecido.
const GRAFO_APROXIMADO = {
  directed: true,
  nodes: [
    no("a_contactform", "ContactForm", "src/entity/ContactForm.java", "L2"),
    no("c_ticket", "Ticket", "src/entity/Ticket.java", "L4"),
  ],
  edges: [
    {
      source: "c_ticket",
      target: "a_contactform",
      relation: "references",
      source_file: "src/entity/Ticket.java",
      source_location: "L4",
    },
  ],
};

function graphifyDisponivel() {
  try {
    execFileSync("graphify", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    return true;
  } catch {
    return false;
  }
}

function comGrafo(grafo, executar) {
  const dir = mkdtempSync(path.join(tmpdir(), "qa-resolucao-"));
  try {
    const caminho = path.join(dir, "graph.json");
    writeFileSync(caminho, JSON.stringify(grafo), "utf8");
    return executar(caminho);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function rodar(args) {
  try {
    return execFileSync("graphify", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return String(error.stdout ?? "") + String(error.stderr ?? "");
  }
}

const DISPONIVEL = graphifyDisponivel();
const pular = DISPONIVEL ? undefined : "graphify não instalado neste ambiente";

test("no empate, affected recusa escolher em vez de chutar", { skip: pular }, () => {
  const saida = comGrafo(GRAFO_AMBIGUO, (grafo) => rodar(["affected", "Contact", "--graph", grafo]));

  assert.match(
    saida,
    /No unique node match/,
    'com dois nós "Contact" o comando precisa recusar: é essa recusa que a referência manda ' +
      'NÃO ler como "não há dependente".',
  );
  assert.doesNotMatch(
    saida,
    /Affected nodes for/,
    "recusar e responder são estados excludentes; responder no empate significaria escolher um dos dois em silêncio.",
  );
});

test("no empate, explain escolhe um candidato sem avisar", { skip: pular }, () => {
  const saida = comGrafo(GRAFO_AMBIGUO, (grafo) => rodar(["explain", "Contact", "--graph", grafo]));

  assert.match(
    saida,
    /^Node:/m,
    "explain resolve onde affected recusa — é exatamente por isso que a referência proíbe usá-lo para desambiguar.",
  );
  assert.doesNotMatch(
    saida,
    /amb[ií]gu|ambiguous|No unique node match/i,
    "se explain passar a sinalizar a ambiguidade, a proibição na referência perde a razão de ser e deve ser revista.",
  );
});

test("sem correspondência exata, a resolução é por aproximação e o nome resolvido aparece no cabeçalho", { skip: pular }, () => {
  const saida = comGrafo(GRAFO_APROXIMADO, (grafo) => rodar(["affected", "Contact", "--graph", grafo]));

  assert.match(
    saida,
    /Affected nodes for ContactForm/,
    'pedir "Contact" num grafo que só tem "ContactForm" devolve os dependentes de OUTRA classe; ' +
      "o cabeçalho com o nome resolvido é o único aviso, e a referência manda conferi-lo.",
  );
});

test("a referência ensina a distinguir recusa, vazio e resolução aproximada", () => {
  const conteudo = readFileSync(DESCOBRIR, "utf8");

  assert.match(
    conteudo,
    /No unique node match/,
    "a recusa por ambiguidade precisa estar nomeada na referência, senão o agente a lê como ausência de dependente",
  );
  assert.match(
    conteudo,
    /No affected nodes found/,
    "o vazio real precisa aparecer ao lado da recusa: são respostas opostas com aparência parecida",
  );
  assert.match(
    conteudo,
    /cabe[çc]alho/i,
    "conferir o nome resolvido no cabeçalho é o que protege contra a resolução por aproximação",
  );
  assert.match(
    conteudo,
    /N[ãa]o usar `graphify explain` para desambiguar/,
    "a proibição precisa ser explícita: explain é mais barato e parece resolver, então o atalho é tentador",
  );
});

test("a referência avisa que query atravessa a herança perto de um controller abstrato", () => {
  const conteudo = readFileSync(DESCOBRIR, "utf8");

  assert.match(
    conteudo,
    /BFS em profundidade 2|profundidade 2/,
    "sem a mecânica explicada, o desvio do query parece aleatório em vez de previsível",
  );
  assert.match(
    conteudo,
    /irm[ãa]os/,
    "o sintoma é trazer os irmãos do recurso pelo hub da superclasse",
  );
});
