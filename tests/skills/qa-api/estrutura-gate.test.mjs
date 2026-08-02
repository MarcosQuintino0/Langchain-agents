import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import {
  caminhoDaRota,
  rotaPertence,
  validarEstrutura,
} from "../../../skills/qa-api/scripts/cobertura/estrutura.mjs";
import { alertasDeIntegridade } from "../../../skills/qa-api/scripts/cobertura/integridade.mjs";

const codigos = (resultado) => resultado.errors.map((erro) => erro.code);
const mensagens = (resultado) => resultado.errors.map((erro) => erro.message).join(" | ");

function manifesto(subDominios, endpoints = ["POST /crm/reason/insert"]) {
  return {
    recurso: "reason",
    ...(subDominios ? { subDominios } : {}),
    endpoints: endpoints.map((endpoint) => ({ endpoint })),
  };
}

// ---------------------------------------------------------------------------
// Casamento de rota
// ---------------------------------------------------------------------------

test("rotaPertence respeita limite de segmento (/crm/reason nao engole /crm/reason2)", () => {
  assert.equal(caminhoDaRota("POST /crm/reason/insert"), "/crm/reason/insert");
  assert.equal(rotaPertence("/crm/reason/insert", ["/crm/reason"]), true);
  assert.equal(rotaPertence("/crm/reason", ["/crm/reason"]), true);
  assert.equal(
    rotaPertence("/crm/reason2/findCombobox", ["/crm/reason"]),
    false,
    "reason2 e outra superficie de rota, nao um filho de reason",
  );
  assert.equal(rotaPertence("/crm/categoryReason/all", ["/crm/reason"]), false);
});

// ---------------------------------------------------------------------------
// QAAPI-028
// ---------------------------------------------------------------------------

test("recurso plano (sem subpastas) nao precisa declarar estrutura", () => {
  const resultado = validarEstrutura(manifesto(undefined), { pastasComSpecs: [] });
  assert.deepEqual(resultado.errors, []);
});

test("recurso com subpastas e sem declaracao reprova", () => {
  const resultado = validarEstrutura(manifesto(undefined), {
    pastasComSpecs: ["motivo", "categoria"],
  });
  assert.ok(codigos(resultado).includes("QAAPI-028"));
  assert.match(mensagens(resultado), /nao declara "subDominios"/);
});

test("agrupamento sem motivo real reprova: a decisao precisa ficar registrada", () => {
  const semMotivo = validarEstrutura(
    manifesto({
      motivo: { rotas: ["/crm/reason", "/crm/reason2"], motivo: "principal do recurso motivo" },
      categoria: { rotas: ["/crm/categoryReason"] },
    }),
    { pastasComSpecs: ["motivo", "categoria"] },
  );
  assert.ok(codigos(semMotivo).includes("QAAPI-028"));
  assert.match(mensagens(semMotivo), /sem "motivo" real/);

  const motivoGenerico = validarEstrutura(
    manifesto({
      motivo: { rotas: ["/crm/reason", "/crm/reason2"], motivo: "principal do recurso motivo" },
      categoria: { rotas: ["/crm/categoryReason"], motivo: "n/a" },
    }),
    { pastasComSpecs: ["motivo", "categoria"] },
  );
  assert.match(mensagens(motivoGenerico), /sem "motivo" real/);
});

test("declaracao completa e coerente com o disco passa", () => {
  const resultado = validarEstrutura(
    manifesto(
      {
        motivo: {
          rotas: ["/crm/reason", "/crm/reason2"],
          motivo: "mesma entidade Reason; reason2 e o controller Spring do combobox",
        },
        categoria: {
          rotas: ["/crm/categoryReason"],
          motivo: "vinculo cuja PK e o COD_MOTIVO: nao existe sem um Reason (massa inseparavel)",
        },
      },
      ["POST /crm/reason/insert", "POST /crm/reason2/findCombobox", "GET /crm/categoryReason/all"],
    ),
    { pastasComSpecs: ["motivo", "categoria"] },
  );
  assert.deepEqual(resultado.errors, [], mensagens(resultado));
});

test("pasta em disco nao declarada e declaracao sem pasta sao reportadas", () => {
  const resultado = validarEstrutura(
    manifesto({
      motivo: { rotas: ["/crm/reason"], motivo: "superficie principal do recurso Reason" },
      fantasma: { rotas: ["/crm/x"], motivo: "declarado mas nao existe em disco nenhum" },
    }),
    { pastasComSpecs: ["motivo", "categoria"] },
  );
  assert.match(mensagens(resultado), /"categoria" existe em disco e nao esta declarado/);
  assert.match(mensagens(resultado), /"fantasma" declarado .* nao existe como pasta/);
});

test("endpoint fora das rotas declaradas fica orfao", () => {
  const resultado = validarEstrutura(
    manifesto(
      { motivo: { rotas: ["/crm/reason"], motivo: "superficie principal do recurso Reason" } },
      ["POST /crm/reason/insert", "GET /crm/categoryReason/all"],
    ),
    { pastasComSpecs: ["motivo"] },
  );
  assert.match(mensagens(resultado), /fora das rotas declaradas/);
  assert.match(mensagens(resultado), /categoryReason/);
});

// ---------------------------------------------------------------------------
// Alerta BALANCO
// ---------------------------------------------------------------------------

function recursoComSpecs(context, tamanhos) {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-balanco-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));
  const its = [];
  tamanhos.forEach((linhas, indice) => {
    const nome = `spec${indice}.cy.js`;
    const destino = join(raiz, nome);
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, "// linha\n".repeat(linhas), "utf8");
    its.push({ arquivo: nome, linha: 1, titulo: `teste ${indice}` });
  });
  return { raiz, its };
}

test("BALANCO dispara no spec desproporcional e cala quando o recurso e equilibrado", (context) => {
  // Perfil real do Reason: mediana 517, maior 1125 (2,18x) -> alerta.
  const desequilibrado = recursoComSpecs(context, [177, 198, 262, 367, 667, 749, 765, 1125]);
  const comAlerta = alertasDeIntegridade({
    dir: desequilibrado.raiz,
    its: desequilibrado.its,
  });
  const balanco = comAlerta.alertas.find((a) => a.codigo === "BALANCO");
  assert.ok(balanco, "spec com 2,18x a mediana precisa alertar");
  assert.match(balanco.detalhe, /spec8\.cy\.js|spec7\.cy\.js/);

  // Perfil real do SubReason: maior em 1,95x -> silencio.
  const equilibrado = recursoComSpecs(context, [64, 174, 210, 251, 310, 480, 482, 565, 646, 771]);
  const semAlerta = alertasDeIntegridade({ dir: equilibrado.raiz, its: equilibrado.its });
  assert.equal(
    semAlerta.alertas.some((a) => a.codigo === "BALANCO"),
    false,
    "1,95x fica abaixo do corte e nao deve alertar",
  );
});

test("BALANCO exige amostra minima para a mediana significar algo", (context) => {
  const poucos = recursoComSpecs(context, [50, 1000]);
  const resultado = alertasDeIntegridade({ dir: poucos.raiz, its: poucos.its });
  assert.equal(
    resultado.alertas.some((a) => a.codigo === "BALANCO"),
    false,
    "com 2 specs a mediana nao sustenta conclusao",
  );
});

// ---------------------------------------------------------------------------
// QAAPI-030 — massa preexistente lida do ambiente
// ---------------------------------------------------------------------------

test("QAAPI-030: Cypress.env na factory reprova e aponta o destino correto", async () => {
  const { validarMassaDeAmbiente } = await import(
    "../../../skills/qa-api/scripts/cobertura/estrutura.mjs"
  );

  const comEnv = validarMassaDeAmbiente([
    {
      caminho: "_support/factories.js",
      conteudo: `const dependencias = () => ({
        enterpriseId: Number(Cypress.env("departmentEnterpriseId")),
        memberId: Number(Cypress.env("departmentMemberId")),
      });`,
    },
  ]);
  assert.equal(comEnv.errors.length, 1);
  assert.equal(comEnv.errors[0].code, "QAAPI-030");
  assert.match(comEnv.errors[0].message, /departmentEnterpriseId/);
  assert.match(comEnv.errors[0].message, /departmentMemberId/);
  assert.match(comEnv.errors[0].message, /fixtures\/massas|comentario de procedencia/);

  // O padrao correto — constante nomeada com procedencia — passa.
  const comConstante = validarMassaDeAmbiente([
    {
      caminho: "_support/factories.js",
      conteudo: `// Empresa da sessao, confirmada por POST /crm/reason2/findCombobox.
      export const ENTERPRISE_SESSAO = 1;`,
    },
  ]);
  assert.deepEqual(comConstante.errors, []);

  // Config de ambiente fora da factory nao e alvo deste check.
  const noClient = validarMassaDeAmbiente([
    { caminho: "_support/api.js", conteudo: `const base = Cypress.env("apiBaseUrl");` },
    { caminho: "_support/helpers.js", conteudo: `const on = Cypress.env("allowMutation");` },
  ]);
  assert.deepEqual(noClient.errors, []);
});

// ---------------------------------------------------------------------------
// Profundidade por recurso
// ---------------------------------------------------------------------------

test("profundidade contrato cobra so CAT-03 por campo e exige handlerCobertoPor", async () => {
  const { categoriasAplicaveis } = await import(
    "../../../skills/qa-api/scripts/cobertura/campos/regras.mjs"
  );
  const campoTexto = { tipos: ["string"], temEnum: false, temConst: false };

  assert.deepEqual(categoriasAplicaveis(campoTexto, "completa"), ["CAT-02", "CAT-03", "CAT-04"]);
  assert.deepEqual(
    categoriasAplicaveis(campoTexto, "contrato"),
    ["CAT-03"],
    "o que varia entre entidades e o contrato do campo; ausencia e limite sao do handler",
  );

  const { reconciliarCampos } = await import(
    "../../../skills/qa-api/scripts/cobertura/campos/index.mjs"
  );
  const semReferencia = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x" }],
    its: [],
    profundidade: "contrato",
    verificarCobertura: false,
  });
  assert.ok(
    semReferencia.errors.some((e) => e.code === "QAAPI-031"),
    "reduzir profundidade sem dizer onde a completa mora e apagar a exigencia",
  );

  const comReferencia = reconciliarCampos({
    endpoints: [{ endpoint: "POST /x" }],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "reason",
    verificarCobertura: false,
  });
  assert.equal(
    comReferencia.errors.some((e) => e.code === "QAAPI-031"),
    false,
  );
});
