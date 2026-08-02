/**
 * Testes da criação de release.
 *
 * A versão não vem de arquivo nenhum: sai da última tag mais o tipo escolhido
 * no botão da pipeline. Os cenários abaixo cobrem o cálculo, as guardas e as
 * mensagens que quem publica vai ler quando algo bloquear.
 */

import verificar from "node:assert/strict";
import teste from "node:test";

import {
  calcularProximaVersao,
  compararVersoes,
  criarRelease,
  incrementarVersao,
  TIPOS_DE_RELEASE,
  ultimaRelease,
} from "../scripts/criar-release.mjs";

const AMBIENTE_VALIDO = {
  CI_COMMIT_BRANCH: "master",
  CI_DEFAULT_BRANCH: "master",
  CI_COMMIT_SHA: "sha-atual",
  CI_PROJECT_ID: "42",
  CI_API_V4_URL: "https://gitlab.example/api/v4",
  QA_SKILLS_BOT_TOKEN: "segredo",
};

/** Responde à API do GitLab: branch no commit esperado, tag ainda inexistente. */
function apiQuePermitePublicar(commit = "sha-atual") {
  return async (url, opcoes = {}) => {
    if (opcoes.method === "POST") return Response.json({ commit: { id: commit } });
    if (url.includes("/repository/tags/")) return new Response(null, { status: 404 });
    return Response.json({ commit: { id: commit } });
  };
}

// --- Cálculo da versão ------------------------------------------------------

teste("cada tipo incrementa a parte certa e zera as abaixo", () => {
  verificar.equal(incrementarVersao("1.3.5", "patch"), "1.3.6");
  verificar.equal(incrementarVersao("1.3.5", "minor"), "1.4.0", "minor zera o patch");
  verificar.equal(incrementarVersao("1.3.5", "major"), "2.0.0", "major zera minor e patch");
  verificar.equal(incrementarVersao("2.7.9", "patch"), "2.7.10", "não há 'vai um' entre as partes");
});

teste("a próxima versão sai da maior tag, não da ordem alfabética", () => {
  const tags = ["v1.0.0", "v1.10.0", "v1.9.0", "nao-e-tag", "v2.0.0-rc1"];

  verificar.equal(ultimaRelease(tags), "1.10.0");
  verificar.deepEqual(calcularProximaVersao(tags, "minor"), {
    versao: "1.11.0",
    tag: "v1.11.0",
    anterior: "1.10.0",
  });
});

teste("catálogo sem release parte do zero", () => {
  verificar.deepEqual(calcularProximaVersao([], "patch"), {
    versao: "0.0.1",
    tag: "v0.0.1",
    anterior: null,
  });
  verificar.equal(calcularProximaVersao([], "major").versao, "1.0.0");
});

teste("tipo desconhecido é recusado antes de qualquer efeito", () => {
  verificar.throws(() => incrementarVersao("1.0.0", "menor"), /Tipo de release inválido/);
  verificar.deepEqual(TIPOS_DE_RELEASE, ["patch", "minor", "major"]);
});

teste("comparação de versões trata as partes como número", () => {
  verificar.equal(compararVersoes("2.0.0", "1.9.9") > 0, true);
  verificar.equal(compararVersoes("1.10.0", "1.9.0") > 0, true, "10 é maior que 9");
});

// --- Publicação -------------------------------------------------------------

teste("publica calculando a versão a partir da última tag", async () => {
  const release = await criarRelease({
    tipo: "minor",
    ambiente: AMBIENTE_VALIDO,
    tagsExistentes: ["v1.2.1", "v1.3.0"],
    tagsDoCommit: [],
    fetchImpl: apiQuePermitePublicar(),
  });

  verificar.deepEqual(release, {
    tag: "v1.4.0",
    versao: "1.4.0",
    tipo: "minor",
    tagAnterior: "1.3.0",
    commit: "sha-atual",
  });
});

teste("recusa publicar duas vezes o mesmo commit", async () => {
  await verificar.rejects(
    () =>
      criarRelease({
        tipo: "patch",
        ambiente: AMBIENTE_VALIDO,
        tagsExistentes: ["v1.3.0", "v1.4.0"],
        tagsDoCommit: ["v1.4.0"],
        fetchImpl: async () => {
          throw new Error("a guarda precisa agir antes de chamar a API");
        },
      }),
    /já foi publicado como v1\.4\.0/,
  );
});

teste("recusa pipeline que não é da branch padrão", async () => {
  await verificar.rejects(
    () =>
      criarRelease({
        tipo: "patch",
        ambiente: { ...AMBIENTE_VALIDO, CI_COMMIT_BRANCH: "branch-de-trabalho" },
        tagsExistentes: [],
        tagsDoCommit: [],
        fetchImpl: async () => {
          throw new Error("não deveria chamar a API");
        },
      }),
    /não é da branch padrão/,
  );
});

teste("recusa pipeline antiga antes de criar a tag", async () => {
  await verificar.rejects(
    () =>
      criarRelease({
        tipo: "minor",
        ambiente: AMBIENTE_VALIDO,
        tagsExistentes: ["v1.3.0"],
        tagsDoCommit: [],
        fetchImpl: async () => Response.json({ commit: { id: "outro-sha" } }),
      }),
    /esta pipeline não é a mais recente/,
  );
});

teste("recusa quando a tag calculada já existe no projeto", async () => {
  await verificar.rejects(
    () =>
      criarRelease({
        tipo: "minor",
        ambiente: AMBIENTE_VALIDO,
        tagsExistentes: ["v1.3.0"],
        tagsDoCommit: [],
        fetchImpl: async (url, opcoes = {}) => {
          if (opcoes.method === "POST") throw new Error("não deveria criar a tag");
          if (url.includes("/repository/tags/")) return Response.json({ name: "v1.4.0" });
          return Response.json({ commit: { id: "sha-atual" } });
        },
      }),
    /a tag v1\.4\.0 já existe/,
  );
});

teste("exige tipo e token antes de qualquer chamada externa", async () => {
  await verificar.rejects(
    () => criarRelease({ ambiente: AMBIENTE_VALIDO, tagsExistentes: [], tagsDoCommit: [] }),
    /Tipo de release inválido/,
  );
  await verificar.rejects(
    () =>
      criarRelease({
        tipo: "patch",
        ambiente: { ...AMBIENTE_VALIDO, QA_SKILLS_BOT_TOKEN: "" },
        tagsExistentes: [],
        tagsDoCommit: [],
      }),
    /QA_SKILLS_BOT_TOKEN/,
  );
});
