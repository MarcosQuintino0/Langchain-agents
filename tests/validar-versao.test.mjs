/**
 * Testes do gate de versão no Merge Request.
 *
 * A lógica é pura de propósito — nenhum cenário monta repositório Git. O que
 * importa aqui é a decisão: quais mudanças obrigam a subir a versão e qual
 * mensagem a pessoa recebe quando esquece.
 */

import verificar from "node:assert/strict";
import teste from "node:test";

import { avaliarVersao, exigeBump, formatarVeredito } from "../scripts/validar-versao.mjs";

const TAGS = ["v1.0.0", "v1.2.1", "v1.3.0"];

// --- Quais mudanças exigem release ------------------------------------------

teste("alteração em skills/ ou catalog.json exige versão nova", () => {
  verificar.deepEqual(exigeBump(["skills/minha-skill/SKILL.md"]), ["skills/minha-skill/SKILL.md"]);
  verificar.deepEqual(exigeBump(["catalog.json"]), ["catalog.json"]);
});

teste("documentação da plataforma e ferramentas centrais não exigem versão", () => {
  const alterados = [
    "docs/guia-pratico.md",
    "mkdocs.yml",
    "tests/validar-versao.test.mjs",
    "scripts/validar-skill.mjs",
    "README.md",
  ];

  verificar.deepEqual(
    exigeBump(alterados),
    [],
    "cobrar release por mudança que não chega ao consumidor treinaria o time a ignorar o gate",
  );
});

teste("caminho com barra invertida do Windows é reconhecido", () => {
  verificar.deepEqual(exigeBump(["skills\\minha-skill\\SKILL.md"]), ["skills/minha-skill/SKILL.md"]);
});

// --- Veredito ---------------------------------------------------------------

teste("aprova quando nada distribuído mudou, mesmo sem subir a versão", () => {
  const veredito = avaliarVersao({
    versao: "1.3.0",
    versaoLock: "1.3.0",
    tags: TAGS,
    caminhosAlterados: ["docs/index.md"],
  });

  verificar.equal(veredito.ok, true);
  verificar.match(formatarVeredito(veredito), /Nenhuma alteração distribuída/);
});

teste("reprova quando a skill mudou e a versão continua igual à última release", () => {
  const veredito = avaliarVersao({
    versao: "1.3.0",
    versaoLock: "1.3.0",
    tags: TAGS,
    caminhosAlterados: ["skills/minha-skill/SKILL.md"],
  });

  verificar.equal(veredito.ok, false);
  verificar.equal(veredito.motivo, "versao-nao-incrementada");

  const relatorio = formatarVeredito(veredito);
  verificar.match(relatorio, /não foi incrementada/);
  verificar.match(relatorio, /npm run versao:minor/, "a mensagem precisa trazer a saída");
  verificar.match(relatorio, /skills\/minha-skill/, "e apontar o que foi alterado");
});

teste("reprova versão menor que a última release", () => {
  const veredito = avaliarVersao({
    versao: "1.2.0",
    versaoLock: "1.2.0",
    tags: TAGS,
    caminhosAlterados: ["catalog.json"],
  });

  verificar.equal(veredito.ok, false);
  verificar.equal(veredito.motivo, "versao-nao-incrementada");
});

teste("aprova quando a versão foi incrementada junto com a skill", () => {
  const veredito = avaliarVersao({
    versao: "1.4.0",
    versaoLock: "1.4.0",
    tags: TAGS,
    caminhosAlterados: ["skills/minha-skill/SKILL.md"],
  });

  verificar.equal(veredito.ok, true);
  verificar.match(formatarVeredito(veredito), /1\.4\.0 é maior que a última release v1\.3\.0/);
});

teste("reprova manifests divergentes antes de qualquer outra conferência", () => {
  const veredito = avaliarVersao({
    versao: "1.4.0",
    versaoLock: "1.3.0",
    tags: TAGS,
    caminhosAlterados: ["docs/index.md"],
  });

  verificar.equal(veredito.ok, false);
  verificar.equal(veredito.motivo, "manifests-divergentes");
  verificar.match(
    formatarVeredito(veredito),
    /divergem/,
    "essa falha hoje só aparece depois do merge; aqui ela aparece no MR",
  );
});

teste("primeira release do catálogo não é bloqueada por falta de tag anterior", () => {
  const veredito = avaliarVersao({
    versao: "1.0.0",
    versaoLock: "1.0.0",
    tags: [],
    caminhosAlterados: ["skills/minha-skill/SKILL.md"],
  });

  verificar.equal(veredito.ok, true);
});
