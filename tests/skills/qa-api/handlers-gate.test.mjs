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
// QAAPI-036 — "contrato" reduz por campo, nao dispensa a categoria no endpoint
// ---------------------------------------------------------------------------

test("QAAPI-036: contrato nao autoriza CAT-02/CAT-04 em naoAplica no endpoint", async () => {
  const { reconciliarCampos } = await import(
    "../../../skills/qa-api/scripts/cobertura/campos/index.mjs"
  );

  const comDispensaIndevida = reconciliarCampos({
    endpoints: [
      {
        endpoint: "POST /recursos",
        schemaEntrada: "recurso/entrada",
        naoAplica: {
          "CAT-02": "profundidade contrato: comportamento do handler ja provado no campeao",
          "CAT-04": "profundidade contrato: idem",
        },
      },
    ],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "campeao",
    verificarCobertura: false,
  });
  const codigos = comDispensaIndevida.errors.map((erro) => erro.code);
  assert.equal(codigos.filter((codigo) => codigo === "QAAPI-036").length, 2, "uma por categoria");
  assert.match(
    comDispensaIndevida.errors.find((erro) => erro.code === "QAAPI-036").message,
    /fatos da entidade, nao do handler|fatos da entidade/,
  );

  // Sem a dispensa indevida, a reducao automatica por campo continua valendo sem erro.
  const correto = reconciliarCampos({
    endpoints: [{ endpoint: "POST /recursos", schemaEntrada: "recurso/entrada" }],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "campeao",
    verificarCobertura: false,
  });
  assert.equal(
    correto.errors.some((erro) => erro.code === "QAAPI-036"),
    false,
  );

  // Dispensa por motivo REAL nao pode ser confundida com o abuso: tipo sem magnitude e
  // reuso comprovado dentro do proprio recurso continuam legitimos sob "contrato".
  const motivoLegitimo = reconciliarCampos({
    endpoints: [
      {
        endpoint: "POST /recursos/filtro",
        schemaEntrada: "recurso/filtro",
        naoAplica: {
          "CAT-04": "junction e enum fechado (AND/OR) e childs e arvore de condicoes, sem fronteira numerica",
          "CAT-02": "mesma arvore Node de POST /recursos/buscar, desserializada pelo mesmo parser ja exercitado la",
        },
      },
    ],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "campeao",
    verificarCobertura: false,
  });
  assert.equal(
    motivoLegitimo.errors.some((erro) => erro.code === "QAAPI-036"),
    false,
    "dispensa por tipo sem magnitude ou por reuso no proprio recurso nao e o abuso perseguido",
  );

  // Colisao de palavra: "contrato" como contrato da API e "profundidade" como profundidade
  // da arvore de filtro sao usos legitimos e reais neste corpus — nao podem disparar.
  const colisaoDePalavra = reconciliarCampos({
    endpoints: [
      {
        endpoint: "POST /recursos/filtro",
        schemaEntrada: "recurso/filtro",
        naoAplica: {
          "CAT-04": "junction e enum fechado e childs e a arvore de condicoes, sem fronteira numerica no contrato",
          "CAT-02": "a fronteira de profundidade/tamanho de Node depende de dependencia sem fonte",
        },
      },
    ],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "campeao",
    verificarCobertura: false,
  });
  assert.equal(
    colisaoDePalavra.errors.some((erro) => erro.code === "QAAPI-036"),
    false,
    '"no contrato" e "profundidade de Node" nao invocam a reducao de profundidade',
  );

  // Endpoint sem superficie de entrada nao tem campo: a dispensa ali e legitima.
  const semEntrada = reconciliarCampos({
    endpoints: [{ endpoint: "GET /recursos", naoAplica: { "CAT-02": "leitura sem corpo" } }],
    its: [],
    profundidade: "contrato",
    handlerCobertoPor: "campeao",
    verificarCobertura: false,
  });
  assert.equal(
    semEntrada.errors.some((erro) => erro.code === "QAAPI-036"),
    false,
  );

  // Em profundidade completa a regra nao se aplica.
  const completa = reconciliarCampos({
    endpoints: [
      { endpoint: "POST /recursos", schemaEntrada: "recurso/entrada", naoAplica: { "CAT-02": "x" } },
    ],
    its: [],
    profundidade: "completa",
    verificarCobertura: false,
  });
  assert.equal(
    completa.errors.some((erro) => erro.code === "QAAPI-036"),
    false,
  );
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
