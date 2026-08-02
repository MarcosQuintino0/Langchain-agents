// Alertas de integridade da rodada — o "lacre" que denuncia, sem barrar, qualquer coisa
// que torne o relatorio suspeito. No fluxo autonomo (sem revisao humana no meio) sao eles
// que transformam um descuido ou uma adulteracao em algo visivel na revisao final.
//
// Checagens:
//   ORDEM     manifesto COMMITADO depois do spec mais novo (gabarito ajustado no fim?).
//             Usa o historico do git; se os arquivos nao estiverem versionados, e pulada,
//             para nunca disparar por mtime de checkout/edicao (evita falso positivo).
//   FRESCOR   report.json mais antigo que o spec mais novo (execucao desatualizada).
//   DUPLICADO dois it com o mesmo titulo (o casamento com o report e por titulo; duplicata
//             pode contaminar o verde de um pelo resultado do outro).
//   CAMPOS    campos do schema sem cobertura declarada, ou adiados como pendente/bloqueada.
//             Impede que "0 lacunas" por categoria seja lido como "todos os campos testados".
//   BALANCO   spec desproporcional aos vizinhos do mesmo recurso. Nao e limite de linhas —
//             organizar-codigo.md proibe dividir por contagem arbitraria e esta certo. O que
//             se mede e o DESEQUILIBRIO: um arquivo com o dobro da mediana do proprio recurso
//             concentrou responsabilidade enquanto os vizinhos ficaram magros. E o "sinal para
//             reavaliar a divisao" que a referencia pede, agora instrumentado.

import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

// Um spec com mais que o dobro da mediana do recurso concentrou responsabilidade demais.
// Calibrado contra suites reais: 2,18x (desequilibrado) dispara, 1,95x e 1,38x nao.
const FATOR_DESEQUILIBRIO = 2;
const MINIMO_SPECS_PARA_BALANCO = 4;

function contarLinhas(caminho) {
  try {
    return readFileSync(caminho, "utf8").split(/\r?\n/).length;
  } catch {
    return undefined;
  }
}

function mtime(caminho) {
  try {
    return statSync(caminho).mtimeMs;
  } catch {
    return undefined;
  }
}

function mtimeMaisNova(caminhos) {
  let maior;
  for (const caminho of caminhos) {
    const valor = mtime(caminho);
    if (valor !== undefined && (maior === undefined || valor > maior)) maior = valor;
  }
  return maior;
}

// Timestamp (ms) do ultimo commit que tocou o arquivo, ou undefined se nao versionado
// / fora de repo / git indisponivel. Silencioso por design.
function ultimoCommitMs(arquivoAbs, cwd) {
  try {
    const saida = execFileSync("git", ["log", "-1", "--format=%ct", "--", arquivoAbs], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return saida ? Number(saida) * 1000 : undefined;
  } catch {
    return undefined;
  }
}

function commitMaisNovo(caminhos, cwd) {
  let maior;
  for (const caminho of caminhos) {
    const valor = ultimoCommitMs(caminho, cwd);
    if (valor !== undefined && (maior === undefined || valor > maior)) maior = valor;
  }
  return maior;
}

// Retorna { alertas: [{codigo, nivel, titulo, detalhe}] }.
//   dir            diretorio de specs analisado
//   its            saida de percorrerSpecs (cada it com arquivo relativo, linha, titulo)
//   manifestoAbs   caminhos absolutos dos manifestos usados
//   reportPath     caminho do report.json (ou undefined)
//   campos         saida de reconciliarRecursos (ou undefined quando nao ha essa dimensao)
export function alertasDeIntegridade({
  dir,
  its,
  manifestoAbs = [],
  reportPath,
  campos,
} = {}) {
  const alertas = [];
  const specsAbs = [...new Set(its.map((it) => resolve(join(dir, it.arquivo))))];

  // ORDEM: manifesto commitado depois dos specs (somente com git; senao, pulado).
  if (manifestoAbs.length > 0 && specsAbs.length > 0) {
    const cwd = dirname(resolve(dir));
    const manifestoCommit = commitMaisNovo(manifestoAbs, cwd);
    const specCommit = commitMaisNovo(specsAbs, cwd);
    if (
      manifestoCommit !== undefined &&
      specCommit !== undefined &&
      manifestoCommit > specCommit
    ) {
      alertas.push({
        codigo: "ORDEM",
        nivel: "aviso",
        titulo: "manifesto commitado após os specs",
        detalhe:
          "o gabarito (_support/cobertura.json) foi commitado depois do spec mais novo. No fluxo correto ele é escrito antes dos testes — revise o diff para garantir que não foi ajustado para esconder lacunas.",
      });
    }
  }

  // FRESCOR: report mais antigo que os specs.
  if (reportPath) {
    const reportM = mtime(reportPath);
    const specMaisNovo = mtimeMaisNova(specsAbs);
    if (reportM !== undefined && specMaisNovo !== undefined && reportM < specMaisNovo) {
      alertas.push({
        codigo: "FRESCOR",
        nivel: "aviso",
        titulo: "execução possivelmente desatualizada",
        detalhe:
          "o report.json é mais antigo que o spec mais novo; os verdes/vermelhos podem não refletir o código atual. Rode a suíte de novo antes de confiar na execução.",
      });
    }
  }

  // DUPLICADO: titulos de it repetidos.
  const porTitulo = new Map();
  for (const it of its) {
    if (!it.titulo) continue;
    if (!porTitulo.has(it.titulo)) porTitulo.set(it.titulo, []);
    porTitulo.get(it.titulo).push(it);
  }
  const duplicados = [...porTitulo.entries()].filter(([, ocorrencias]) => ocorrencias.length > 1);
  if (duplicados.length > 0) {
    const exemplos = duplicados
      .slice(0, 5)
      .map(([titulo, ocorrencias]) => `"${titulo}" (${ocorrencias.length}x)`)
      .join("; ");
    alertas.push({
      codigo: "DUPLICADO",
      nivel: "aviso",
      titulo: `${duplicados.length} título(s) de it repetido(s)`,
      detalhe: `o casamento com o report é por título; títulos iguais podem contaminar o status um do outro. Ex.: ${exemplos}. Torne cada título único.`,
    });
  }

  // DINAMICO: titulos com ${...} nao casam o report (o report tem o texto ja resolvido).
  const dinamicos = its.filter((it) => it.titulo && it.titulo.includes("${"));
  if (dinamicos.length > 0) {
    alertas.push({
      codigo: "DINAMICO",
      nivel: "aviso",
      titulo: `${dinamicos.length} teste(s) com título dinâmico não resolvido`,
      detalhe:
        "títulos interpolados só casam com o report.json quando o relatório consegue resolvê-los, e isso exige um `[...].forEach(...)` com array literal no próprio arquivo. Estes ficaram sem resolução — array vindo de import, montado por `.filter(...)`/`.map(...)` ou template com expressão — então a execução deles não é rastreável e a célula fica 'declarada' mesmo passando. Declare o array literalmente no spec ou use título estável.",
    });
  }

  // BALANCO: spec com mais que FATOR_DESEQUILIBRIO x a mediana dos specs do mesmo recurso.
  // Precisa de pelo menos 4 specs para a mediana significar alguma coisa.
  const linhasPorSpec = new Map();
  for (const caminho of specsAbs) {
    const total = contarLinhas(caminho);
    if (total !== undefined) linhasPorSpec.set(caminho, total);
  }
  if (linhasPorSpec.size >= MINIMO_SPECS_PARA_BALANCO) {
    const ordenados = [...linhasPorSpec.values()].sort((a, b) => a - b);
    const meio = Math.floor(ordenados.length / 2);
    const mediana =
      ordenados.length % 2 === 1
        ? ordenados[meio]
        : (ordenados[meio - 1] + ordenados[meio]) / 2;
    const limite = mediana * FATOR_DESEQUILIBRIO;
    const desproporcionais = [...linhasPorSpec.entries()]
      .filter(([, total]) => total > limite)
      .sort((esquerda, direita) => direita[1] - esquerda[1]);
    if (desproporcionais.length > 0) {
      const exemplos = desproporcionais
        .slice(0, 3)
        .map(
          ([caminho, total]) =>
            `${relative(dir, caminho).replaceAll("\\", "/")} (${total} linhas, ${(total / mediana).toFixed(1)}x)`,
        )
        .join("; ");
      alertas.push({
        codigo: "BALANCO",
        nivel: "aviso",
        titulo: `${desproporcionais.length} spec(s) desproporcional(is) ao recurso`,
        detalhe: `a mediana dos specs deste recurso é ${mediana} linhas e estes passam de ${FATOR_DESEQUILIBRIO}x: ${exemplos}. Não é limite de linhas — é sinal de que a divisão por sub-domínio ficou desequilibrada. Reavalie se uma família de endpoints dentro desse arquivo merece sub-domínio próprio.`,
      });
    }
  }

  // CAMPOS: a contabilidade por categoria pode fechar em "0 lacunas" enquanto campos
  // inteiros nunca foram exercitados. Este alerta impede essa leitura otimista.
  const resumoCampos = campos?.resumo;
  if (resumoCampos && resumoCampos.campos > 0) {
    const adiados = resumoCampos.pendentes + resumoCampos.bloqueadas;
    if (resumoCampos.lacunas > 0 || adiados > 0) {
      const partes = [];
      if (resumoCampos.lacunas > 0) {
        partes.push(`${resumoCampos.lacunas} celula(s) campo x categoria sem teste nem excecao`);
      }
      if (adiados > 0) partes.push(`${adiados} adiada(s) como pendente/bloqueada`);
      alertas.push({
        codigo: "CAMPOS",
        nivel: "aviso",
        titulo: `cobertura por campo incompleta (${resumoCampos.cobertas}/${resumoCampos.celulas} celulas cobertas)`,
        detalhe: `${partes.join("; ")}. A cobertura por categoria pode estar completa e ainda assim deixar campos inteiros sem exercicio — confira a seção por campo antes de concluir "cobertura implementada completa".`,
      });
    }
  }

  return { alertas };
}
