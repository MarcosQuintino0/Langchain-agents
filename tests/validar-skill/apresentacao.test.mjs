/**
 * Testes da apresentação do relatório.
 *
 * A formatação tem regras que quebram em silêncio: cor ligada onde não devia,
 * linha de dois mil caracteres impressa inteira no log, sublinhado desalinhado
 * do trecho que ele deveria apontar. Cada uma tem um teste aqui.
 */

import verificar from "node:assert/strict";
import teste from "node:test";

import { criarPintor, dobrarNoGitLab, recortarLinha } from "../../scripts/validar-skill.mjs";

const ESC = "";

// --- Cor --------------------------------------------------------------------

teste("a cor liga em terminal interativo", () => {
  const { ligado, pintar } = criarPintor({ ambiente: {}, terminal: true });

  verificar.equal(ligado, true);
  verificar.equal(pintar("x", "vermelho"), `${ESC}[31mx${ESC}[0m`);
});

teste("a cor liga no GitLab mesmo sem terminal", () => {
  const { ligado } = criarPintor({ ambiente: { GITLAB_CI: "true" }, terminal: false });

  verificar.equal(ligado, true, "o log da job interpreta ANSI; sem cor erro e aviso se confundem");
});

teste("a cor desliga fora de terminal e sem CI", () => {
  const { ligado, pintar } = criarPintor({ ambiente: {}, terminal: false });

  verificar.equal(ligado, false);
  verificar.equal(pintar("x", "vermelho"), "x", "saída redirecionada não deve receber escapes");
});

teste("NO_COLOR vence qualquer outro sinal", () => {
  const ambiente = { NO_COLOR: "1", GITLAB_CI: "true", FORCE_COLOR: "1" };

  verificar.equal(criarPintor({ ambiente, terminal: true }).ligado, false);
});

teste("TERM=dumb desliga a cor", () => {
  verificar.equal(criarPintor({ ambiente: { TERM: "dumb" }, terminal: true }).ligado, false);
});

// --- Recorte de linha -------------------------------------------------------

teste("linha curta é impressa inteira e o trecho é localizado", () => {
  const { texto, coluna } = recortarLinha("Rode `node <skill>/x.mjs` agora.", "<skill>/x.mjs");

  verificar.equal(texto, "Rode `node <skill>/x.mjs` agora.");
  verificar.equal(texto.slice(coluna, coluna + "<skill>/x.mjs".length), "<skill>/x.mjs");
});

teste("linha longa é recortada em volta do trecho, que continua alinhado", () => {
  const trecho = "references/alvo.md";
  const linha = `${"prefixo ".repeat(200)}[link](${trecho}) ${"sufixo ".repeat(200)}`;
  const { texto, coluna } = recortarLinha(linha, trecho);

  verificar.ok(texto.length <= 76, `o recorte não pode estourar a largura do log: ${texto.length}`);
  verificar.equal(
    texto.slice(coluna, coluna + trecho.length),
    trecho,
    "a coluna precisa apontar o trecho dentro do texto já recortado",
  );
  verificar.ok(texto.startsWith("…") && texto.endsWith("…"), "o corte dos dois lados fica sinalizado");
});

teste("tabulação vira espaço para o sublinhado não desalinhar", () => {
  const { texto, coluna } = recortarLinha("\talvo aqui", "alvo");

  verificar.equal(texto, "  alvo aqui");
  verificar.equal(coluna, 2);
});

teste("trecho ausente na linha não quebra o recorte", () => {
  const { coluna } = recortarLinha("linha qualquer", "inexistente");

  verificar.equal(coluna, -1, "sem posição, o renderizador omite o sublinhado");
});

// --- Seções do GitLab -------------------------------------------------------

teste("os avisos viram seção dobrável no GitLab", () => {
  const saida = dobrarNoGitLab("avisos", "2 avisos", "corpo", {
    ambiente: { GITLAB_CI: "true" },
    agora: 1700000000,
  });

  verificar.match(saida, /section_start:1700000000:avisos\[collapsed=true\]/);
  verificar.match(saida, /section_end:1700000000:avisos/);
  verificar.ok(saida.includes("corpo"));
});

teste("fora do GitLab o conteúdo sai intacto", () => {
  verificar.equal(dobrarNoGitLab("avisos", "2 avisos", "corpo", { ambiente: {} }), "corpo");
});

teste("bloco vazio não gera seção", () => {
  verificar.equal(dobrarNoGitLab("avisos", "0 avisos", "   ", { ambiente: { GITLAB_CI: "true" } }), "   ");
});
