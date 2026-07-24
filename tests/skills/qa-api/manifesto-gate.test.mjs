import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";

import { validarManifesto } from "../../../skills/qa-api/scripts/cobertura/manifesto.mjs";
import { lerGraph, cruzarComManifesto } from "../../../skills/qa-api/scripts/cobertura/inventario.mjs";
import { validateSuite } from "../../../skills/qa-api/scripts/validar-suite-gerada.mjs";

// Endpoint que contabiliza as 12: CAT-01 esperada, CAT-02..12 em naoAplica com justificativa.
function endpointCompleto(endpoint, cats = ["CAT-01"]) {
  const naoAplica = {};
  for (let n = 1; n <= 12; n += 1) {
    const cat = `CAT-${String(n).padStart(2, "0")}`;
    if (!cats.includes(cat)) {
      naoAplica[cat] = `nao se aplica a ${endpoint} porque a capacidade ${cat} nao existe aqui`;
    }
  }
  return { endpoint, cats, naoAplica };
}

function manifestoCompleto() {
  return { recurso: "x", endpoints: [endpointCompleto("POST /x")] };
}

const codigos = (resultado) => resultado.errors.map((e) => e.code);

test("QAAPI-021: manifesto completo (12 contabilizadas) passa sem erro", () => {
  const resultado = validarManifesto(manifestoCompleto());
  assert.deepEqual(resultado.errors, []);
});

test("QAAPI-021: categoria nao contabilizada e reportada", () => {
  const dados = { recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01", "CAT-02"] }] };
  const resultado = validarManifesto(dados);
  assert.ok(codigos(resultado).includes("QAAPI-021"));
  assert.match(resultado.errors[0].message, /nao contabilizada/);
});

test("QAAPI-021: sobreposicao entre cats e naoAplica e reportada", () => {
  const ep = endpointCompleto("POST /x", ["CAT-01"]);
  ep.cats.push("CAT-02");
  ep.naoAplica["CAT-02"] = "justificativa longa o suficiente para nao ser fraca";
  const resultado = validarManifesto({ recurso: "x", endpoints: [ep] });
  assert.ok(resultado.errors.some((e) => e.code === "QAAPI-021" && /ao mesmo tempo/.test(e.message)));
});

test("QAAPI-022: justificativa vazia ou generica e rejeitada", () => {
  const ep = endpointCompleto("POST /x");
  ep.naoAplica["CAT-05"] = "n/a";
  ep.naoAplica["CAT-06"] = "";
  const resultado = validarManifesto({ recurso: "x", endpoints: [ep] });
  const qaapi022 = resultado.errors.filter((e) => e.code === "QAAPI-022");
  assert.equal(qaapi022.length, 2);
});

test("QAAPI-022: modo estrito exige evidencia; sem ela reprova, com ela passa", () => {
  const semEvidencia = endpointCompleto("POST /x");
  // justificativas longas mas sem citacao de evidencia
  for (const cat of Object.keys(semEvidencia.naoAplica)) {
    semEvidencia.naoAplica[cat] = "essa categoria simplesmente nao ocorre neste endpoint ilustrativo";
  }
  const estrito = validarManifesto({ recurso: "x", endpoints: [semEvidencia] }, { estrito: true });
  assert.ok(estrito.errors.some((e) => e.code === "QAAPI-022"));

  const comEvidencia = endpointCompleto("POST /x");
  for (const cat of Object.keys(comEvidencia.naoAplica)) {
    comEvidencia.naoAplica[cat] = `coberto por servico.ts:42 e pela regra CAT-01 do proprio endpoint`;
  }
  const ok = validarManifesto({ recurso: "x", endpoints: [comEvidencia] }, { estrito: true });
  assert.ok(!ok.errors.some((e) => e.code === "QAAPI-022"));
});

test("QAAPI-024: recurso ausente, cat invalida e endpoint duplicado sao reportados", () => {
  const dados = {
    endpoints: [
      { endpoint: "POST /x", cats: ["CAT-99"], naoAplica: {} },
      endpointCompleto("POST /x"),
    ],
  };
  const resultado = validarManifesto(dados);
  const cods = codigos(resultado);
  assert.ok(cods.includes("QAAPI-024"), "esperava QAAPI-024");
  assert.ok(resultado.errors.some((e) => /recurso/.test(e.message)));
  assert.ok(resultado.errors.some((e) => /cat invalida/i.test(e.message)));
  assert.ok(resultado.errors.some((e) => /duplicado/.test(e.message)));
});

test("linha da justificativa e apontada quando ha rawText", () => {
  const dados = { recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01"] }] };
  const rawText = JSON.stringify(dados, null, 2);
  const resultado = validarManifesto(dados, { arquivo: "cobertura.json", rawText });
  assert.ok(resultado.errors[0].line >= 1);
  assert.equal(resultado.errors[0].file, "cobertura.json");
});

// ---------------------------------------------------------------------------
// Integracao com o gate (validateSuite)
// ---------------------------------------------------------------------------

function criarRecurso(manifesto) {
  const root = mkdtempSync(join(tmpdir(), "qa-api-gate-"));
  if (manifesto !== undefined) {
    const destino = join(root, "_support", "cobertura.json");
    mkdirSync(dirname(destino), { recursive: true });
    writeFileSync(destino, JSON.stringify(manifesto, null, 2), "utf8");
  }
  return root;
}

test("--so-manifesto: manifesto completo e valido; incompleto reprova", (context) => {
  const bom = criarRecurso(manifestoCompleto());
  const ruim = criarRecurso({ recurso: "x", endpoints: [{ endpoint: "POST /x", cats: ["CAT-01"] }] });
  context.after(() => {
    rmSync(bom, { recursive: true, force: true });
    rmSync(ruim, { recursive: true, force: true });
  });

  const rBom = validateSuite(bom, { manifestOnly: true, requireManifest: true });
  assert.equal(rBom.valid, true, JSON.stringify(rBom.errors));
  assert.equal(rBom.manifestOnly, true);

  const rRuim = validateSuite(ruim, { manifestOnly: true, requireManifest: true });
  assert.equal(rRuim.valid, false);
  assert.ok(rRuim.errors.some((e) => e.code === "QAAPI-021"));
});

test("--exigir-manifesto: manifesto ausente reprova com QAAPI-021", (context) => {
  const semManifesto = criarRecurso(undefined);
  context.after(() => rmSync(semManifesto, { recursive: true, force: true }));
  const r = validateSuite(semManifesto, { manifestOnly: true, requireManifest: true });
  assert.equal(r.valid, false);
  assert.ok(r.errors.some((e) => e.code === "QAAPI-021" && /ausente/.test(e.message)));
});

// ---------------------------------------------------------------------------
// QAAPI-023: cruzamento com graph.json
// ---------------------------------------------------------------------------

test("lerGraph tolera graph vazio/desconhecido sem quebrar", (context) => {
  const dir = mkdtempSync(join(tmpdir(), "qa-api-graph-"));
  context.after(() => rmSync(dir, { recursive: true, force: true }));
  const vazio = join(dir, "graph.json");
  writeFileSync(vazio, JSON.stringify({ nodes: [], edges: [] }), "utf8");
  const g = lerGraph(vazio);
  assert.equal(g.existe, true);
  assert.equal(g.reconhecido, false);
  assert.equal(lerGraph(join(dir, "inexistente.json")).existe, false);
});

test("cruzarComManifesto avisa sobre rota fora do manifesto e endpoint sem rota", () => {
  const rotas = [
    { method: "GET", path: "/x" },
    { method: "POST", path: "/x" },
  ];
  const endpoints = ["POST /x", "DELETE /x/:id"];
  const { warnings } = cruzarComManifesto(rotas, endpoints);
  assert.ok(warnings.some((w) => /GET \/x/.test(w.message)), "GET /x deveria ser sinalizada");
  assert.ok(warnings.some((w) => /DELETE \/x\/:id/.test(w.message)), "endpoint sem rota deveria avisar");
  assert.ok(warnings.every((w) => w.code === "QAAPI-023"));
});
