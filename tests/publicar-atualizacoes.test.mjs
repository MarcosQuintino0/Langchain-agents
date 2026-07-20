/** Testes locais do publicador. Nenhum cenário acessa o GitLab. */

import verificar from "node:assert/strict";
import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import sistemaOperacional from "node:os";
import caminho from "node:path";
import processo from "node:process";
import teste from "node:test";
import {
  criarPlanoDeSimulacao,
  gerarNomeBranch,
} from "../scripts/publicar-atualizacoes.mjs";
import {
  raizRepositorio,
  selecionarConsumidoresImpactados,
} from "../scripts/sincronizar-skills.mjs";

const catalogo = {
  skills: {
    graphify: { dependencies: [] },
    "qa-api": { dependencies: ["graphify"] },
    "qa-frontend": { dependencies: [] },
  },
};

const cadastro = {
  consumers: [
    {
      projectPath: "grupo/api-automation",
      defaultBranch: "master",
      skills: ["qa-api"],
    },
    {
      projectPath: "grupo/frontend-automation",
      defaultBranch: "main",
      skills: ["qa-frontend"],
    },
  ],
};

teste("seleciona somente consumidores de skills impactadas", () => {
  const selecionados = selecionarConsumidoresImpactados(catalogo, cadastro, {
    skillsImpactadas: ["graphify", "qa-api"],
  });
  verificar.deepEqual(
    selecionados.map((item) => item.projectPath),
    ["grupo/api-automation"],
  );
  verificar.deepEqual(selecionados[0].skillsRelacionadas, ["graphify", "qa-api"]);
  verificar.deepEqual(selecionados[0].motivos, ["skill-impactada"]);
});

teste("seleciona consumidor cuja configuração foi modificada", () => {
  const selecionados = selecionarConsumidoresImpactados(catalogo, cadastro, {
    skillsImpactadas: [],
    consumidoresImpactados: ["grupo/frontend-automation"],
  });
  verificar.deepEqual(
    selecionados.map((item) => item.projectPath),
    ["grupo/frontend-automation"],
  );
});

teste("gera branch determinística para uma release SemVer", () => {
  verificar.equal(gerarNomeBranch("v2.3.4"), "automation/qa-skills-v2.3.4");
  verificar.throws(() => gerarNomeBranch("latest"), /Versão inválida/);
  verificar.throws(() => gerarNomeBranch("v2.3.4", "../fora"), /Prefixo de branch inválido/);
});

teste("monta plano de simulação sem credenciais", () => {
  const plano = criarPlanoDeSimulacao({
    consumidores: cadastro.consumers,
    versao: "v2.0.0",
    commit: "abc",
    prefixoBranch: "automation/qa-skills-",
  });
  verificar.deepEqual(plano, [
    {
      projeto: "grupo/api-automation",
      branch: "automation/qa-skills-v2.0.0",
      destino: "master",
      skills: ["qa-api"],
      skillsRelacionadas: [],
      motivos: [],
    },
    {
      projeto: "grupo/frontend-automation",
      branch: "automation/qa-skills-v2.0.0",
      destino: "main",
      skills: ["qa-frontend"],
      skillsRelacionadas: [],
      motivos: [],
    },
  ]);
});

teste("CLI simula uma publicação sem token e sem rede", async () => {
  const diretorio = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-simulacao-"),
  );
  try {
    const caminhoPlano = caminho.join(diretorio, "plano.json");
    const caminhoSaida = caminho.join(diretorio, "resultado.json");
    await sistemaArquivos.writeFile(
      caminhoPlano,
      `${JSON.stringify(
        {
          skillsImpactadas: ["qa-api"],
          consumidoresSelecionados: [
            {
              projectPath:
                "nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress",
              defaultBranch: "develop",
              skills: ["qa-api", "qa-api-fuzz"],
              skillsRelacionadas: ["qa-api", "qa-api-fuzz"],
              motivos: ["skill-impactada"],
            },
          ],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const ambiente = { ...processo.env };
    delete ambiente.QA_SKILLS_BOT_TOKEN;
    delete ambiente.NODE_TEST_CONTEXT;
    const resultado = executarProcessoSincrono(
      processo.execPath,
      [
        caminho.join(raizRepositorio, "scripts", "publicar-atualizacoes.mjs"),
        "--plano",
        caminhoPlano,
        "--saida",
        caminhoSaida,
        "--versao",
        "v2.0.0",
        "--commit",
        "abc",
      ],
      { cwd: raizRepositorio, encoding: "utf8", env: ambiente },
    );
    verificar.equal(resultado.status, 0, resultado.stderr || resultado.stdout);
    const saida = JSON.parse(await sistemaArquivos.readFile(caminhoSaida, "utf8"));
    verificar.equal(saida.modo, "simulacao");
    verificar.equal(saida.consumidores.length, 1);
    verificar.equal(
      saida.consumidores[0].projeto,
      "nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress",
    );
  } finally {
    await sistemaArquivos.rm(diretorio, { recursive: true, force: true });
  }
});

teste("CLI rejeita consumidor do plano que não está cadastrado", async () => {
  const diretorio = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-plano-invalido-"),
  );
  try {
    const caminhoPlano = caminho.join(diretorio, "plano.json");
    await sistemaArquivos.writeFile(
      caminhoPlano,
      `${JSON.stringify(
        {
          skillsImpactadas: ["qa-api"],
          consumidoresSelecionados: [
            {
              projectPath: "grupo/projeto-nao-autorizado",
              defaultBranch: "main",
              skills: ["qa-api"],
              skillsRelacionadas: ["qa-api"],
              motivos: ["skill-impactada"],
            },
          ],
        },
        null,
        2,
      )}\n`,
      "utf8",
    );
    const ambiente = { ...processo.env };
    delete ambiente.NODE_TEST_CONTEXT;
    const resultado = executarProcessoSincrono(
      processo.execPath,
      [
        caminho.join(raizRepositorio, "scripts", "publicar-atualizacoes.mjs"),
        "--plano",
        caminhoPlano,
        "--versao",
        "v2.0.0",
        "--commit",
        "abc",
      ],
      { cwd: raizRepositorio, encoding: "utf8", env: ambiente },
    );
    verificar.equal(resultado.status, 1);
    verificar.match(resultado.stderr, /Consumidor do plano não está cadastrado/);
  } finally {
    await sistemaArquivos.rm(diretorio, { recursive: true, force: true });
  }
});

teste("modo de execução exige o token protegido antes de acessar a rede", async () => {
  const diretorio = await sistemaArquivos.mkdtemp(
    caminho.join(sistemaOperacional.tmpdir(), "qa-skills-sem-token-"),
  );
  try {
    const caminhoPlano = caminho.join(diretorio, "plano.json");
    await sistemaArquivos.writeFile(
      caminhoPlano,
      `${JSON.stringify({ skillsImpactadas: ["qa-api"] }, null, 2)}\n`,
      "utf8",
    );
    const ambiente = { ...processo.env };
    delete ambiente.QA_SKILLS_BOT_TOKEN;
    delete ambiente.NODE_TEST_CONTEXT;
    const resultado = executarProcessoSincrono(
      processo.execPath,
      [
        caminho.join(raizRepositorio, "scripts", "publicar-atualizacoes.mjs"),
        "--executar",
        "--plano",
        caminhoPlano,
        "--versao",
        "v2.0.0",
        "--commit",
        "abc",
      ],
      { cwd: raizRepositorio, encoding: "utf8", env: ambiente },
    );
    verificar.equal(resultado.status, 1);
    verificar.match(resultado.stderr, /QA_SKILLS_BOT_TOKEN não configurada/);
  } finally {
    await sistemaArquivos.rm(diretorio, { recursive: true, force: true });
  }
});
