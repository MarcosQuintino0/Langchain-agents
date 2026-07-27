/**
 * Gate de conformidade das skills reais do catálogo.
 *
 * Enquanto `regras.test.mjs` prova que cada regra funciona, este arquivo prova
 * que o catálogo publicado hoje está em conformidade. É o teste que reprova a
 * pipeline quando alguém abre um MR com uma skill fora do padrão.
 *
 * Os avisos aparecem no log e não reprovam: eles indicam qualidade a melhorar,
 * não pacote corrompido.
 */

import verificar from "node:assert/strict";
import teste from "node:test";

import {
  analisarRepositorio,
  criarPintor,
  formatarRelatorio,
  interpretarArgumentos,
  REGRAS,
  SEVERIDADE,
} from "../../scripts/validar-skill.mjs";
import { carregarCatalogo } from "../../scripts/sincronizar-skills.mjs";

teste("nenhuma skill do catálogo viola uma regra de erro", async () => {
  const resultado = await analisarRepositorio();

  const erros = resultado.skills.flatMap((skill) =>
    skill.problemas
      .filter((problema) => problema.severidade === SEVERIDADE.ERRO)
      .map((problema) => `${skill.nome}: ${problema.regra} ${problema.titulo} (${problema.arquivo})`),
  );

  verificar.deepEqual(erros, [], `Conformidade reprovada:\n${erros.join("\n")}`);
});

teste("toda skill do catálogo é analisada", async () => {
  const catalogo = await carregarCatalogo();
  const resultado = await analisarRepositorio();

  verificar.deepEqual(
    resultado.skills.map((skill) => skill.nome),
    Object.keys(catalogo.skills).sort(),
    "uma skill nova precisa entrar no relatório sem ninguém cadastrar nada",
  );
});

teste("o filtro por skill analisa apenas o que foi pedido", async () => {
  const resultado = await analisarRepositorio(undefined, { apenas: ["qa-api"] });

  verificar.deepEqual(resultado.skills.map((skill) => skill.nome), ["qa-api"]);
  await verificar.rejects(
    () => analisarRepositorio(undefined, { apenas: ["qa-inexistente"] }),
    /não encontrada no catálogo/,
  );
});

teste("o nome da skill é aceito posicionalmente e por --skill", () => {
  verificar.deepEqual(interpretarArgumentos(["qa-api"]).apenas, ["qa-api"]);
  verificar.deepEqual(interpretarArgumentos(["--skill", "qa-api"]).apenas, ["qa-api"]);
  verificar.deepEqual(interpretarArgumentos(["qa-api", "graphify"]).apenas, ["qa-api", "graphify"]);

  const comFlag = interpretarArgumentos(["qa-api", "--detalhado"]);
  verificar.deepEqual(comFlag.apenas, ["qa-api"]);
  verificar.equal(comFlag.detalhado, true);

  verificar.throws(() => interpretarArgumentos(["--invalido"]), /Argumento inesperado/);
});

teste("todo problema relatado cita uma regra documentada e como corrigir", async () => {
  const resultado = await analisarRepositorio();

  for (const skill of resultado.skills) {
    for (const problema of skill.problemas) {
      verificar.ok(REGRAS[problema.regra], `Regra não catalogada: ${problema.regra}`);
      verificar.ok(problema.titulo?.length > 0, `${problema.regra} sem título`);
      verificar.ok(problema.arquivo?.length > 0, `${problema.regra} sem arquivo`);
      verificar.ok(problema.correcao?.length > 0, `${problema.regra} sem instrução de correção`);
    }
  }
});

teste("o relatório resume o resultado na primeira linha", async () => {
  const resultado = await analisarRepositorio();
  const semCor = { pintor: criarPintor({ ambiente: { NO_COLOR: "1" }, terminal: false }) };
  const primeiraLinha = formatarRelatorio(resultado, semCor).split("\n")[0];

  verificar.match(primeiraLinha, /skills? · \d+ regras/);
  verificar.match(primeiraLinha, resultado.erros === 0 ? /^✓/ : /^✗/);
});

teste("o modo detalhado mostra o que foi conferido em cada skill", async () => {
  const resultado = await analisarRepositorio(undefined, { apenas: ["qa-api"] });
  const semCor = { pintor: criarPintor({ ambiente: { NO_COLOR: "1" }, terminal: false }) };
  const relatorio = formatarRelatorio(resultado, { ...semCor, detalhado: true });

  verificar.match(relatorio, /linhas de corpo/);
  verificar.match(relatorio, /links · \d+ comandos/);
});

teste("o modo ascii não emite caractere fora do conjunto básico", async () => {
  const resultado = await analisarRepositorio();
  const relatorio = formatarRelatorio(resultado, {
    ascii: true,
    pintor: criarPintor({ ambiente: { NO_COLOR: "1" }, terminal: false }),
  });

  for (const simbolo of ["✓", "✗", "│", "╵", "─", "→", "…"]) {
    verificar.equal(relatorio.includes(simbolo), false, `o modo ascii não deve emitir '${simbolo}'`);
  }
});
