#!/usr/bin/env node

// Analisa transcripts de subagente (.jsonl) para responder UMA pergunta: onde os turnos
// estao sendo gastos na descoberta.
//
// Por que script e nao leitura: o transcript de uma rodada tem ~1 MB. Ler seis no contexto
// custaria mais tokens do que a economia inteira que estamos investigando. Aqui, so o
// resumo agregado sai.

import { readFileSync } from "node:fs";
import { basename } from "node:path";

// Uma "leva" e uma mensagem do assistente: as ferramentas nela rodam em paralelo.
// Leva de tamanho 1 e uma ida e volta inteira gasta com uma unica operacao.
function analisar(caminho, rotulo) {
  const linhas = readFileSync(caminho, "utf8").split(/\r?\n/).filter(Boolean);
  const levas = [];
  const porFerramenta = new Map();
  const arquivosLidos = new Map(); // caminho -> vezes
  const buscas = [];
  let totalChamadas = 0;

  for (const linha of linhas) {
    let evento;
    try {
      evento = JSON.parse(linha);
    } catch {
      continue;
    }
    const mensagem = evento?.message ?? evento;
    if (mensagem?.role !== "assistant") continue;
    const conteudo = Array.isArray(mensagem.content) ? mensagem.content : [];
    const usos = conteudo.filter((parte) => parte?.type === "tool_use");
    if (usos.length === 0) continue;

    levas.push(usos.length);
    totalChamadas += usos.length;
    for (const uso of usos) {
      porFerramenta.set(uso.name, (porFerramenta.get(uso.name) ?? 0) + 1);
      const entrada = uso.input ?? {};
      const alvo = entrada.file_path ?? entrada.path ?? entrada.notebook_path;
      if (uso.name === "Read" && alvo) {
        const chave = String(alvo).replaceAll("\\", "/");
        arquivosLidos.set(chave, (arquivosLidos.get(chave) ?? 0) + 1);
      }
      if (uso.name === "Grep" || uso.name === "Glob") {
        buscas.push(entrada.pattern ?? "(sem padrao)");
      }
      if (uso.name === "Bash" || uso.name === "PowerShell") {
        const comando = String(entrada.command ?? "");
        if (/\b(grep|rg|findstr|Select-String|dir |ls |Get-ChildItem)\b/i.test(comando)) {
          buscas.push(`shell: ${comando.slice(0, 60)}`);
        }
      }
    }
  }

  const sozinhas = levas.filter((n) => n === 1).length;
  const relidos = [...arquivosLidos.entries()].filter(([, n]) => n > 1);
  return {
    rotulo,
    arquivo: basename(caminho),
    levas: levas.length,
    totalChamadas,
    levasSozinhas: sozinhas,
    maiorLeva: Math.max(0, ...levas),
    mediaPorLeva: levas.length ? totalChamadas / levas.length : 0,
    porFerramenta: [...porFerramenta.entries()].sort((a, b) => b[1] - a[1]),
    arquivosDistintos: arquivosLidos.size,
    leiturasTotais: [...arquivosLidos.values()].reduce((t, n) => t + n, 0),
    relidos,
    buscas: buscas.length,
  };
}

const entradas = process.argv.slice(2).map((par) => {
  const separador = par.indexOf("=");
  return { rotulo: par.slice(0, separador), caminho: par.slice(separador + 1) };
});

const resultados = entradas.map(({ rotulo, caminho }) => analisar(caminho, rotulo));

process.stdout.write("=== Levas (mensagens do assistente com ferramentas) ===\n");
process.stdout.write(
  `${"rodada".padEnd(8)}${"levas".padStart(7)}${"chamadas".padStart(10)}${"por leva".padStart(10)}${"levas de 1".padStart(12)}${"% sozinhas".padStart(12)}${"maior".padStart(7)}\n`,
);
for (const r of resultados) {
  const pct = r.levas ? (r.levasSozinhas / r.levas) * 100 : 0;
  process.stdout.write(
    `${r.rotulo.padEnd(8)}${String(r.levas).padStart(7)}${String(r.totalChamadas).padStart(10)}${r.mediaPorLeva.toFixed(2).padStart(10)}${String(r.levasSozinhas).padStart(12)}${`${pct.toFixed(0)}%`.padStart(12)}${String(r.maiorLeva).padStart(7)}\n`,
  );
}

process.stdout.write("\n=== Leitura de arquivos e buscas ===\n");
process.stdout.write(
  `${"rodada".padEnd(8)}${"distintos".padStart(11)}${"leituras".padStart(10)}${"relidos".padStart(9)}${"buscas".padStart(8)}\n`,
);
for (const r of resultados) {
  process.stdout.write(
    `${r.rotulo.padEnd(8)}${String(r.arquivosDistintos).padStart(11)}${String(r.leiturasTotais).padStart(10)}${String(r.relidos.length).padStart(9)}${String(r.buscas).padStart(8)}\n`,
  );
}

process.stdout.write("\n=== Ferramentas mais usadas (agregado) ===\n");
const agregado = new Map();
for (const r of resultados) {
  for (const [nome, n] of r.porFerramenta) agregado.set(nome, (agregado.get(nome) ?? 0) + n);
}
for (const [nome, n] of [...agregado].sort((a, b) => b[1] - a[1])) {
  process.stdout.write(`  ${nome.padEnd(16)} ${String(n).padStart(5)}\n`);
}

process.stdout.write("\n=== Arquivos relidos (mesma rodada abriu 2+ vezes) ===\n");
for (const r of resultados) {
  if (r.relidos.length === 0) continue;
  process.stdout.write(`${r.rotulo}:\n`);
  for (const [arquivo, n] of r.relidos.slice(0, 6)) {
    process.stdout.write(`  ${n}x  ${arquivo.split("/").slice(-2).join("/")}\n`);
  }
}
process.stdout.write("\n");
