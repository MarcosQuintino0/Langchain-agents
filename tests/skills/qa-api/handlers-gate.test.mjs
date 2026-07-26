import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  CAMINHO_REGISTRO,
  localizarRegistro,
  validarHandlers,
  validarProfundidadeDeclarada,
  validarRegistro,
} from "../../../skills/qa-api/scripts/cobertura/handlers.mjs";

const mensagens = (resultado) => resultado.errors.map((erro) => erro.message).join(" | ");
const codigos = (resultado) => resultado.errors.map((erro) => erro.code);

const registroReason = new Map([
  [
    "ServiceControllerAbstract",
    {
      handler: "ServiceControllerAbstract",
      cobertoPor: "reason",
      provaEm: "cypress/e2e/apis/reason",
    },
  ],
]);

// ---------------------------------------------------------------------------
// Formato do registro
// ---------------------------------------------------------------------------

test("registro malformado reprova alto: e ele que autoriza reducoes em todos os recursos", () => {
  assert.ok(codigos(validarRegistro(null)).includes("QAAPI-032"));
  assert.ok(codigos(validarRegistro({ handlers: [] })).includes("QAAPI-032"));

  const semCampeao = validarRegistro({ handlers: { ServiceControllerAbstract: {} } });
  assert.match(mensagens(semCampeao), /sem "cobertoPor"/);

  const semProva = validarRegistro({
    handlers: { ServiceControllerAbstract: { cobertoPor: "reason" } },
  });
  assert.match(mensagens(semProva), /sem "provaEm"/);

  const valido = validarRegistro({
    handlers: {
      ServiceControllerAbstract: { cobertoPor: "reason", provaEm: "cypress/e2e/apis/reason" },
    },
  });
  assert.deepEqual(valido.errors, [], mensagens(valido));
  assert.equal(valido.handlers.get("ServiceControllerAbstract").cobertoPor, "reason");
});

// ---------------------------------------------------------------------------
// Reconciliacao manifesto <-> registro
// ---------------------------------------------------------------------------

test("recurso sem handler declarado e sem reducao nao e afetado pelo registro", () => {
  const resultado = validarProfundidadeDeclarada({
    manifesto: { recurso: "pedidos", profundidade: "completa" },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.deepEqual(resultado.errors, [], mensagens(resultado));
});

test("contrato sem handlerCompartilhado reprova: a reducao precisa dizer qual handler foi reduzido", () => {
  const resultado = validarProfundidadeDeclarada({
    manifesto: { recurso: "sub-reason", profundidade: "contrato", handlerCobertoPor: "reason" },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.ok(codigos(resultado).includes("QAAPI-032"));
  assert.match(mensagens(resultado), /handlerCompartilhado/);
});

test("contrato com campeao registrado passa; campeao divergente reprova", () => {
  const coerente = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "sub-reason",
      profundidade: "contrato",
      handlerCompartilhado: "ServiceControllerAbstract",
      handlerCobertoPor: "reason",
    },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.deepEqual(coerente.errors, [], mensagens(coerente));

  const divergente = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "sub-reason",
      profundidade: "contrato",
      handlerCompartilhado: "ServiceControllerAbstract",
      handlerCobertoPor: "category",
    },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.match(mensagens(divergente), /campeao do handler .* e "reason"/);
});

test("contrato sem campeao registrado reprova: nao existe prova para herdar", () => {
  const semRegistro = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "sub-reason",
      profundidade: "contrato",
      handlerCompartilhado: "ServiceControllerAbstract",
    },
    handlers: new Map(),
    registroExiste: false,
  });
  assert.ok(codigos(semRegistro).includes("QAAPI-032"));
  assert.match(mensagens(semRegistro), /nenhum recurso provou esse handler/);

  const registroSemEsseHandler = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "sub-reason",
      profundidade: "contrato",
      handlerCompartilhado: "OutroHandler",
    },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.match(mensagens(registroSemEsseHandler), /sem campeao registrado nao existe prova/);
});

test("campeao que declara contrato reprova: o campeao e quem faz a prova completa", () => {
  const resultado = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "reason",
      profundidade: "contrato",
      handlerCompartilhado: "ServiceControllerAbstract",
      handlerCobertoPor: "reason",
    },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.match(mensagens(resultado), /registrado como campeao .* declara profundidade "contrato"/);
});

test("prova completa duplicada reprova e aponta a saida", () => {
  const resultado = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "sub-reason",
      profundidade: "completa",
      handlerCompartilhado: "ServiceControllerAbstract",
    },
    handlers: registroReason,
    registroExiste: true,
  });
  assert.ok(codigos(resultado).includes("QAAPI-032"));
  assert.match(mensagens(resultado), /prova duplicada/);
  assert.match(mensagens(resultado), /"handlerCobertoPor": "reason"/);
});

test("campeao sem registro criado reprova com o modelo do arquivo na mensagem", () => {
  const resultado = validarProfundidadeDeclarada({
    manifesto: {
      recurso: "reason",
      profundidade: "completa",
      handlerCompartilhado: "ServiceControllerAbstract",
    },
    handlers: new Map(),
    registroExiste: false,
  });
  assert.ok(codigos(resultado).includes("QAAPI-032"));
  assert.match(mensagens(resultado), /crie .agents\/config\/qa-api\/handlers.json/);
  assert.match(mensagens(resultado), /"cobertoPor": "reason"/);
});

// ---------------------------------------------------------------------------
// Localizacao e fachada em disco
// ---------------------------------------------------------------------------

function projetoTemporario(context) {
  const raiz = mkdtempSync(join(tmpdir(), "qa-api-handlers-"));
  context.after(() => rmSync(raiz, { recursive: true, force: true }));
  return raiz;
}

test("localizarRegistro sobe do recurso ate a raiz do projeto", (context) => {
  const raiz = projetoTemporario(context);
  const recurso = join(raiz, "cypress", "e2e", "apis", "sub-reason");
  mkdirSync(recurso, { recursive: true });
  mkdirSync(join(raiz, ".agents", "config", "qa-api"), { recursive: true });
  writeFileSync(
    join(raiz, CAMINHO_REGISTRO),
    JSON.stringify({
      handlers: {
        ServiceControllerAbstract: { cobertoPor: "reason", provaEm: "cypress/e2e/apis/reason" },
      },
    }),
    "utf8",
  );

  const localizado = localizarRegistro(recurso);
  assert.equal(localizado.existe, true);
  assert.equal(localizado.raizProjeto, raiz);
});

test("validarHandlers integra leitura, formato, prova em disco e reconciliacao", (context) => {
  const raiz = projetoTemporario(context);
  const recurso = join(raiz, "cypress", "e2e", "apis", "sub-reason");
  mkdirSync(recurso, { recursive: true });
  mkdirSync(join(raiz, ".agents", "config", "qa-api"), { recursive: true });

  const manifesto = {
    recurso: "sub-reason",
    profundidade: "contrato",
    handlerCompartilhado: "ServiceControllerAbstract",
    handlerCobertoPor: "reason",
  };

  // provaEm apontando pasta inexistente: o registro autoriza reducao contra prova que nao esta la.
  writeFileSync(
    join(raiz, CAMINHO_REGISTRO),
    JSON.stringify({
      handlers: {
        ServiceControllerAbstract: { cobertoPor: "reason", provaEm: "cypress/e2e/apis/reason" },
      },
    }),
    "utf8",
  );
  const provaAusente = validarHandlers({ manifesto, dirRecurso: recurso });
  assert.ok(codigos(provaAusente).includes("QAAPI-032"));
  assert.match(mensagens(provaAusente), /"provaEm".*nao existe/);

  // Com a pasta do campeao criada, o conjunto inteiro passa.
  mkdirSync(join(raiz, "cypress", "e2e", "apis", "reason"), { recursive: true });
  const coerente = validarHandlers({ manifesto, dirRecurso: recurso });
  assert.deepEqual(coerente.errors, [], mensagens(coerente));

  // JSON invalido no registro reprova apontando o arquivo.
  writeFileSync(join(raiz, CAMINHO_REGISTRO), "{ invalido", "utf8");
  const quebrado = validarHandlers({ manifesto, dirRecurso: recurso });
  assert.ok(codigos(quebrado).includes("QAAPI-032"));
  assert.match(mensagens(quebrado), /JSON invalido/);
});

// ---------------------------------------------------------------------------
// QAAPI-033 — qualidade da prova do campeao
// ---------------------------------------------------------------------------

function projetoComCampeao(context, manifestoDoCampeao) {
  const raiz = projetoTemporario(context);
  const herdeiro = join(raiz, "cypress", "e2e", "apis", "sub-reason");
  const campeao = join(raiz, "cypress", "e2e", "apis", "reason");
  mkdirSync(herdeiro, { recursive: true });
  mkdirSync(join(campeao, "_support"), { recursive: true });
  mkdirSync(join(raiz, ".agents", "config", "qa-api"), { recursive: true });
  writeFileSync(
    join(raiz, CAMINHO_REGISTRO),
    JSON.stringify({
      handlers: {
        ServiceControllerAbstract: { cobertoPor: "reason", provaEm: "cypress/e2e/apis/reason" },
      },
    }),
    "utf8",
  );
  if (manifestoDoCampeao !== undefined) {
    writeFileSync(
      join(campeao, "_support", "cobertura.json"),
      JSON.stringify(manifestoDoCampeao),
      "utf8",
    );
  }
  return { raiz, herdeiro };
}

const MANIFESTO_HERDEIRO = {
  recurso: "sub-reason",
  profundidade: "contrato",
  handlerCompartilhado: "ServiceControllerAbstract",
  handlerCobertoPor: "reason",
};

test("QAAPI-033: campeao com CAT-02/CAT-04 pendente gera aviso ao herdeiro; estrito vira erro", (context) => {
  const { herdeiro } = projetoComCampeao(context, {
    recurso: "reason",
    profundidade: "completa",
    handlerCompartilhado: "ServiceControllerAbstract",
    endpoints: [
      {
        endpoint: "POST /crm/reason/insert",
        campos: {
          description: "pendente: fronteira exata depende do service-core sem fonte",
          sigla: { "CAT-04": "bloqueada: limite vive na dependencia compilada" },
          ordem: { "CAT-03": "pendente: enum nao confirmado" },
        },
      },
    ],
  });

  const aviso = validarHandlers({ manifesto: MANIFESTO_HERDEIRO, dirRecurso: herdeiro });
  assert.deepEqual(aviso.errors, [], mensagens(aviso));
  assert.equal(aviso.warnings.length, 1, "um aviso agregando as lacunas do campeao");
  assert.equal(aviso.warnings[0].code, "QAAPI-033");
  assert.match(aviso.warnings[0].message, /2 alvo\(s\)/, "CAT-03 pendente nao conta: nao e herdada");
  assert.match(aviso.warnings[0].message, /description/);

  const estrito = validarHandlers({
    manifesto: MANIFESTO_HERDEIRO,
    dirRecurso: herdeiro,
    estrito: true,
  });
  assert.ok(estrito.errors.some((erro) => erro.code === "QAAPI-033"));
});

test("QAAPI-033: campeao sem manifesto e campeao em contrato tambem avisam", (context) => {
  const semManifesto = projetoComCampeao(context, undefined);
  const avisoSemManifesto = validarHandlers({
    manifesto: MANIFESTO_HERDEIRO,
    dirRecurso: semManifesto.herdeiro,
  });
  assert.match(mensagens({ errors: avisoSemManifesto.warnings }), /sem manifesto/);

  const campeaoReduzido = projetoComCampeao(context, {
    recurso: "reason",
    profundidade: "contrato",
    endpoints: [{ endpoint: "POST /crm/reason/insert" }],
  });
  const avisoReduzido = validarHandlers({
    manifesto: MANIFESTO_HERDEIRO,
    dirRecurso: campeaoReduzido.herdeiro,
  });
  assert.match(
    mensagens({ errors: avisoReduzido.warnings }),
    /ninguem esta fazendo a prova completa/,
  );
});

test("QAAPI-033: campeao integro nao gera aviso nenhum", (context) => {
  const { herdeiro } = projetoComCampeao(context, {
    recurso: "reason",
    profundidade: "completa",
    handlerCompartilhado: "ServiceControllerAbstract",
    endpoints: [
      {
        endpoint: "POST /crm/reason/insert",
        campos: { description: { "CAT-04": "não se aplica: enum de conjunto fechado" } },
      },
    ],
  });
  const resultado = validarHandlers({ manifesto: MANIFESTO_HERDEIRO, dirRecurso: herdeiro });
  assert.deepEqual(resultado.errors, [], mensagens(resultado));
  assert.deepEqual(resultado.warnings, []);
});

test("validarHandlers ignora recurso que nao declara handler nem reducao", (context) => {
  const raiz = projetoTemporario(context);
  const recurso = join(raiz, "cypress", "e2e", "apis", "pedidos");
  mkdirSync(recurso, { recursive: true });
  const resultado = validarHandlers({
    manifesto: { recurso: "pedidos", profundidade: "completa" },
    dirRecurso: recurso,
  });
  assert.deepEqual(resultado.errors, []);
});
