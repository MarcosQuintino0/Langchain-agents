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

import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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
export function alertasDeIntegridade({ dir, its, manifestoAbs = [], reportPath } = {}) {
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
      titulo: `${dinamicos.length} teste(s) com título dinâmico (\${...})`,
      detalhe:
        "títulos interpolados não casam com o report.json (que traz o texto já resolvido), então a execução desses testes não é rastreável e eles ficam como 'declarada' mesmo passando. Prefira títulos estáveis.",
    });
  }

  return { alertas };
}
