#!/usr/bin/env node

// Prepara o material do juiz cego: copia os gabaritos para pastas neutras G1..Gn com a
// ordem embaralhada por uma permutacao fornecida, e RECUSA qualquer arquivo que ainda
// carregue vestigio do braco (caminho do worktree, palavra "dossie", nome do arquivo de
// dossie). Vazar o rotulo destruiria a cegueira sem deixar rastro.

import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const VESTIGIOS = [/dossi[eê]/i, /\bwt[\\/](A|B)\d\b/i, /\b(bra[çc]o|arm)\s*(A|B)\b/i];

// Fisher-Yates com semente inteira: embaralhamento reproduzivel e auditavel depois.
function embaralhar(itens, semente) {
  const copia = [...itens];
  let estado = semente >>> 0;
  const proximo = () => {
    estado = (estado * 1664525 + 1013904223) >>> 0;
    return estado / 4294967296;
  };
  for (let i = copia.length - 1; i > 0; i -= 1) {
    const j = Math.floor(proximo() * (i + 1));
    [copia[i], copia[j]] = [copia[j], copia[i]];
  }
  return copia;
}

const [destino, semente, ...entradas] = process.argv.slice(2);
if (!destino || !semente || entradas.length === 0) {
  process.stderr.write("Uso: node preparar-juiz-cego.mjs <destino> <semente> <rotulo=caminho> [...]\n");
  process.exit(2);
}

const itens = entradas.map((entrada) => {
  const separador = entrada.indexOf("=");
  return { rotulo: entrada.slice(0, separador), caminho: entrada.slice(separador + 1) };
});

rmSync(destino, { recursive: true, force: true });
mkdirSync(destino, { recursive: true });

const ordem = embaralhar(itens, Number(semente));
const mapeamento = [];

ordem.forEach((item, indice) => {
  const nome = `G${indice + 1}`;
  const conteudo = readFileSync(item.caminho, "utf8");
  for (const vestigio of VESTIGIOS) {
    if (vestigio.test(conteudo)) {
      process.stderr.write(`RECUSADO: ${item.caminho} carrega vestigio do braco (${vestigio}).\n`);
      process.exit(1);
    }
  }
  mkdirSync(join(destino, nome), { recursive: true });
  copyFileSync(item.caminho, join(destino, nome, "cobertura.json"));
  mapeamento.push({ neutro: nome, rotulo: item.rotulo, origem: item.caminho });
});

// O mapeamento fica FORA da pasta entregue ao juiz.
writeFileSync(`${destino}-mapeamento.json`, `${JSON.stringify({ semente: Number(semente), mapeamento }, null, 2)}\n`, "utf8");
process.stdout.write(`${ordem.length} gabaritos anonimizados em ${destino}\n`);
process.stdout.write(`mapeamento guardado em ${destino}-mapeamento.json (nao entregar ao juiz)\n`);
