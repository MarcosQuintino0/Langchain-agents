import verificar from "node:assert/strict";
import sistemaArquivos from "node:fs/promises";
import sistemaOperacional from "node:os";
import caminho from "node:path";
import teste from "node:test";
import {
  compararVersoes,
  criarRelease,
  extrairVersaoRelease,
  validarNovaVersao,
} from "../scripts/criar-release.mjs";

teste("extrai versão revisada e exige lock consistente", () => {
  verificar.deepEqual(
    extrairVersaoRelease(
      { version: "1.3.0" },
      { version: "1.3.0", packages: { "": { version: "1.3.0" } } },
    ),
    { versao: "1.3.0", tag: "v1.3.0" },
  );
  verificar.throws(
    () => extrairVersaoRelease({ version: "1.3.0" }, { version: "1.2.1" }),
    /package.json e package-lock.json divergem/,
  );
});

teste("aceita somente versão maior que as releases existentes", () => {
  verificar.equal(compararVersoes("2.0.0", "1.9.9") > 0, true);
  verificar.equal(validarNovaVersao("1.3.0", ["v1.0.0", "v1.2.1"]), "1.2.1");
  verificar.throws(
    () => validarNovaVersao("1.2.1", ["v1.2.1"]),
    /a versão não foi incrementada/,
  );
});

teste("cria tag no HEAD atual da branch padrão", async () => {
  const raiz = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-release-"),
  );
  try {
    await sistemaArquivos.writeFile(
      caminho.join(raiz, "package.json"),
      `${JSON.stringify({ version: "1.3.0" })}\n`,
      "utf8",
    );
    await sistemaArquivos.writeFile(
      caminho.join(raiz, "package-lock.json"),
      `${JSON.stringify({ version: "1.3.0", packages: { "": { version: "1.3.0" } } })}\n`,
      "utf8",
    );

    const requisicoes = [];
    const fetchImpl = async (url, opcoes) => {
      requisicoes.push({ url, opcoes });
      if (url.endsWith("/repository/branches/master")) {
        return Response.json({ commit: { id: "abc123" } });
      }
      if (url.endsWith("/repository/tags/v1.3.0")) {
        return new Response("", { status: 404 });
      }
      return Response.json({ name: "v1.3.0", commit: { id: "abc123" } }, { status: 201 });
    };

    const resultado = await criarRelease({
      raiz,
      tagsExistentes: ["v1.2.1"],
      fetchImpl,
      ambiente: {
        CI_COMMIT_BRANCH: "master",
        CI_DEFAULT_BRANCH: "master",
        CI_COMMIT_SHA: "abc123",
        CI_PROJECT_ID: "42",
        CI_API_V4_URL: "https://gitlab.example/api/v4",
        QA_SKILLS_BOT_TOKEN: "segredo",
      },
    });

    verificar.deepEqual(resultado, {
      tag: "v1.3.0",
      versao: "1.3.0",
      tagAnterior: "1.2.1",
      commit: "abc123",
    });
    verificar.equal(requisicoes.length, 3);
    verificar.equal(requisicoes[2].opcoes.method, "POST");
    verificar.deepEqual(JSON.parse(requisicoes[2].opcoes.body), {
      tag_name: "v1.3.0",
      ref: "abc123",
      message: "Release v1.3.0",
    });
  } finally {
    await sistemaArquivos.rm(raiz, { recursive: true, force: true });
  }
});

teste("rejeita pipeline antiga antes de criar a tag", async () => {
  const raiz = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-release-antiga-"),
  );
  try {
    await sistemaArquivos.writeFile(
      caminho.join(raiz, "package.json"),
      `${JSON.stringify({ version: "1.3.0" })}\n`,
      "utf8",
    );
    await sistemaArquivos.writeFile(
      caminho.join(raiz, "package-lock.json"),
      `${JSON.stringify({ version: "1.3.0", packages: { "": { version: "1.3.0" } } })}\n`,
      "utf8",
    );
    await verificar.rejects(
      () =>
        criarRelease({
          raiz,
          tagsExistentes: ["v1.2.1"],
          fetchImpl: async () => Response.json({ commit: { id: "novo-sha" } }),
          ambiente: {
            CI_COMMIT_BRANCH: "master",
            CI_DEFAULT_BRANCH: "master",
            CI_COMMIT_SHA: "sha-antigo",
            CI_PROJECT_ID: "42",
            CI_API_V4_URL: "https://gitlab.example/api/v4",
            QA_SKILLS_BOT_TOKEN: "segredo",
          },
        }),
      /esta pipeline não é a mais recente/,
    );
  } finally {
    await sistemaArquivos.rm(raiz, { recursive: true, force: true });
  }
});
