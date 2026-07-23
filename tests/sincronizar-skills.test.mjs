/**
 * Testes do sincronizador central.
 *
 * Os cenários de cópia usam projetos temporários. Assim, os testes exercitam o
 * mesmo layout de um consumidor sem modificar nenhum projeto de automação real.
 */

import verificar from "node:assert/strict";
import { spawnSync as executarProcessoSincrono } from "node:child_process";
import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import processo from "node:process";
import teste from "node:test";
import {
  calcularHashDiretorio,
  calcularConsumidoresAlterados,
  calcularImpactoDosCaminhos,
  carregarCatalogo,
  carregarConsumidores,
  caminhoExcluidoDaDistribuicao,
  obterExclusoesDistribuicao,
  raizRepositorio,
  resolverSkills,
  sincronizarSkills,
  validarRepositorio,
  verificarSincronizacao,
} from "../scripts/sincronizar-skills.mjs";

const projetoConsumidorCRM =
  "nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress";

async function criarRepositorioTemporario() {
  return sistemaArquivos.mkdtemp(caminho.join(raizRepositorio, ".tmp-test-"));
}

teste("valida o catálogo e as skills reais", async () => {
  const resultado = await validarRepositorio();
  const cadastroConsumidores = await carregarConsumidores();
  verificar.deepEqual(resultado.skills, ["graphify", "qa-api", "qa-api-fuzz"]);
  verificar.equal(resultado.consumidores, cadastroConsumidores.consumers.length);
  verificar.ok(
    cadastroConsumidores.consumers.some(
      (consumidor) =>
        consumidor.projectPath === projetoConsumidorCRM &&
        consumidor.defaultBranch === "develop" &&
        consumidor.skills.join(",") === "qa-api,qa-api-fuzz",
    ),
    "o consumidor CRM deve permanecer cadastrado para sincronização local",
  );
});

teste("resolve dependências em ordem estável", async () => {
  const catalogo = await carregarCatalogo();
  verificar.deepEqual(resolverSkills(catalogo, ["qa-api"]), ["graphify", "qa-api"]);
  verificar.deepEqual(resolverSkills(catalogo, ["qa-api-fuzz"]), [
    "graphify",
    "qa-api",
    "qa-api-fuzz",
  ]);
});

teste("valida uma linguagem pequena e segura de exclusões distribuídas", () => {
  verificar.deepEqual(
    obterExclusoesDistribuicao(
      { distribution: { exclude: ["evals/**", "development-only.txt"] } },
      "exemplo",
    ),
    ["evals/**", "development-only.txt"],
  );
  verificar.equal(caminhoExcluidoDaDistribuicao("evals/evals.json", ["evals/**"]), true);
  verificar.equal(caminhoExcluidoDaDistribuicao("evals", ["evals/**"]), true);
  verificar.equal(caminhoExcluidoDaDistribuicao("assets/template.js", ["evals/**"]), false);

  for (const padrao of ["../evals/**", "/evals/**", "evals\\**", "evals/*", "SKILL.md"]) {
    verificar.throws(
      () => obterExclusoesDistribuicao({ distribution: { exclude: [padrao] } }, "exemplo"),
      /distribution\.exclude|SKILL\.md/,
    );
  }
  verificar.throws(
    () => obterExclusoesDistribuicao({ distribution: { exclude: [], typo: true } }, "exemplo"),
    /campos desconhecidos/,
  );
});

teste("rejeita projeto que não está cadastrado como consumidor", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    await verificar.rejects(
      () =>
        sincronizarSkills({
          projetoConsumidor: "grupo/projeto-inexistente",
          raizProjeto,
        }),
      /não encontrado em consumers.json/,
    );
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("sincroniza as skills do consumidor e preserva skill não gerenciada", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    const skillNaoGerenciada = caminho.join(
      raizProjeto,
      ".agents",
      "skills",
      "local-only",
    );
    await sistemaArquivos.mkdir(skillNaoGerenciada, { recursive: true });
    await sistemaArquivos.writeFile(
      caminho.join(skillNaoGerenciada, "SKILL.md"),
      "local",
      "utf8",
    );
    const contextoLocal = caminho.join(
      raizProjeto,
      ".agents",
      "context",
      "qa-api.md",
    );
    await sistemaArquivos.mkdir(caminho.dirname(contextoLocal), { recursive: true });
    await sistemaArquivos.writeFile(contextoLocal, "contexto-do-produto\n", "utf8");

    const primeiraSincronizacao = await sincronizarSkills({
      projetoConsumidor: projetoConsumidorCRM,
      raizProjeto,
      versao: "v1.1.0",
      commit: "abc",
    });
    verificar.deepEqual(
      primeiraSincronizacao.installed.map((item) => item.name),
      ["graphify", "qa-api", "qa-api-fuzz"],
    );
    verificar.equal(
      await sistemaArquivos.readFile(caminho.join(skillNaoGerenciada, "SKILL.md"), "utf8"),
      "local",
    );
    verificar.equal(
      await sistemaArquivos.readFile(contextoLocal, "utf8"),
      "contexto-do-produto\n",
    );
    verificar.equal(primeiraSincronizacao.consumerProject, projetoConsumidorCRM);

    const qaApiInstalada = caminho.join(raizProjeto, ".agents", "skills", "qa-api");
    await verificar.rejects(
      () => sistemaArquivos.access(caminho.join(qaApiInstalada, "evals")),
      { code: "ENOENT" },
    );
    await sistemaArquivos.access(caminho.join(qaApiInstalada, "SKILL.md"));
    await sistemaArquivos.access(caminho.join(qaApiInstalada, "agents", "openai.yaml"));
    await sistemaArquivos.access(
      caminho.join(qaApiInstalada, "references", "catalogo-de-testes.md"),
    );
    await sistemaArquivos.access(caminho.join(qaApiInstalada, "references", "criar-testes.md"));
    await sistemaArquivos.access(caminho.join(qaApiInstalada, "scripts", "qa-reindex.mjs"));

    const qaApiNoLock = primeiraSincronizacao.installed.find((item) => item.name === "qa-api");
    verificar.deepEqual(qaApiNoLock.excluded, []);
    verificar.deepEqual(
      await calcularHashDiretorio(qaApiInstalada),
      await calcularHashDiretorio(caminho.join(raizRepositorio, "skills", "qa-api")),
    );

    const caminhoLock = caminho.join(raizProjeto, ".agents", "skills.lock.json");
    const primeiroLock = await sistemaArquivos.readFile(caminhoLock, "utf8");
    await sincronizarSkills({
      projetoConsumidor: projetoConsumidorCRM,
      raizProjeto,
      versao: "v1.1.0",
      commit: "abc",
    });
    const segundoLock = await sistemaArquivos.readFile(caminhoLock, "utf8");
    verificar.equal(segundoLock, primeiroLock);
    verificar.equal(
      await sistemaArquivos.readFile(contextoLocal, "utf8"),
      "contexto-do-produto\n",
    );
    await verificarSincronizacao({ projetoConsumidor: projetoConsumidorCRM, raizProjeto });
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("detecta alteração manual em skill sincronizada", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    await sincronizarSkills({ projetoConsumidor: projetoConsumidorCRM, raizProjeto });
    await sistemaArquivos.appendFile(
      caminho.join(raizProjeto, ".agents", "skills", "qa-api", "SKILL.md"),
      "\nalterado\n",
    );
    await verificar.rejects(
      () => verificarSincronizacao({ projetoConsumidor: projetoConsumidorCRM, raizProjeto }),
      /fora da sincronização/,
    );
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("rejeita nome inseguro adulterado no lock", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    await sincronizarSkills({ projetoConsumidor: projetoConsumidorCRM, raizProjeto });
    const caminhoLock = caminho.join(raizProjeto, ".agents", "skills.lock.json");
    const lock = JSON.parse(await sistemaArquivos.readFile(caminhoLock, "utf8"));
    lock.installed[0].name = "../../fora";
    await sistemaArquivos.writeFile(
      caminhoLock,
      `${JSON.stringify(lock, null, 2)}\n`,
      "utf8",
    );
    await verificar.rejects(
      () => verificarSincronizacao({ projetoConsumidor: projetoConsumidorCRM, raizProjeto }),
      /inválido/,
    );
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("gera o mesmo hash para arquivos de texto com LF e CRLF", async () => {
  const raizTemporaria = await criarRepositorioTemporario();
  const diretorioLf = caminho.join(raizTemporaria, "lf");
  const diretorioCrlf = caminho.join(raizTemporaria, "crlf");
  try {
    await sistemaArquivos.mkdir(diretorioLf);
    await sistemaArquivos.mkdir(diretorioCrlf);
    await sistemaArquivos.writeFile(
      caminho.join(diretorioLf, "exemplo.md"),
      "primeira linha\nsegunda linha\n",
      "utf8",
    );
    await sistemaArquivos.writeFile(
      caminho.join(diretorioCrlf, "exemplo.md"),
      "primeira linha\r\nsegunda linha\r\n",
      "utf8",
    );

    verificar.deepEqual(
      await calcularHashDiretorio(diretorioCrlf),
      await calcularHashDiretorio(diretorioLf),
    );
  } finally {
    await sistemaArquivos.rm(raizTemporaria, { recursive: true, force: true });
  }
});

teste("preserva cada byte ao calcular hash de arquivos binários", async () => {
  const raizTemporaria = await criarRepositorioTemporario();
  const primeiroDiretorio = caminho.join(raizTemporaria, "primeiro");
  const segundoDiretorio = caminho.join(raizTemporaria, "segundo");
  try {
    await sistemaArquivos.mkdir(primeiroDiretorio);
    await sistemaArquivos.mkdir(segundoDiretorio);
    await sistemaArquivos.writeFile(
      caminho.join(primeiroDiretorio, "arquivo.bin"),
      Buffer.from([0, 13, 10, 255]),
    );
    await sistemaArquivos.writeFile(
      caminho.join(segundoDiretorio, "arquivo.bin"),
      Buffer.from([0, 10, 255]),
    );

    verificar.notDeepEqual(
      await calcularHashDiretorio(primeiroDiretorio),
      await calcularHashDiretorio(segundoDiretorio),
    );
  } finally {
    await sistemaArquivos.rm(raizTemporaria, { recursive: true, force: true });
  }
});

teste("hash da distribuição ignora evals mas reage a arquivos operacionais", async () => {
  const raizTemporaria = await criarRepositorioTemporario();
  try {
    await sistemaArquivos.mkdir(caminho.join(raizTemporaria, "evals"), { recursive: true });
    await sistemaArquivos.mkdir(caminho.join(raizTemporaria, "assets"), { recursive: true });
    await sistemaArquivos.writeFile(
      caminho.join(raizTemporaria, "SKILL.md"),
      "---\nname: exemplo\ndescription: exemplo\n---\n",
      "utf8",
    );
    await sistemaArquivos.writeFile(caminho.join(raizTemporaria, "evals", "case.json"), "um\n", "utf8");
    await sistemaArquivos.writeFile(caminho.join(raizTemporaria, "assets", "template.js"), "um\n", "utf8");

    const inicial = await calcularHashDiretorio(raizTemporaria, { exclusoes: ["evals/**"] });
    await sistemaArquivos.writeFile(caminho.join(raizTemporaria, "evals", "case.json"), "dois\n", "utf8");
    verificar.deepEqual(
      await calcularHashDiretorio(raizTemporaria, { exclusoes: ["evals/**"] }),
      inicial,
    );

    await sistemaArquivos.writeFile(caminho.join(raizTemporaria, "assets", "template.js"), "dois\n", "utf8");
    verificar.notDeepEqual(
      await calcularHashDiretorio(raizTemporaria, { exclusoes: ["evals/**"] }),
      inicial,
    );
  } finally {
    await sistemaArquivos.rm(raizTemporaria, { recursive: true, force: true });
  }
});

teste("propaga impacto pelas dependências e ignora documentação", async () => {
  const catalogo = await carregarCatalogo();
  verificar.deepEqual(calcularImpactoDosCaminhos(catalogo, ["skills/graphify/SKILL.md"]), {
    afetaTodas: false,
    skillsAlteradas: ["graphify"],
    skillsImpactadas: ["graphify", "qa-api", "qa-api-fuzz"],
  });
  verificar.deepEqual(calcularImpactoDosCaminhos(catalogo, ["README.md"]), {
    afetaTodas: false,
    skillsAlteradas: [],
    skillsImpactadas: [],
  });
  verificar.deepEqual(
    calcularImpactoDosCaminhos(catalogo, ["skills/qa-api/references/catalogo-de-testes.md"]),
    {
      afetaTodas: false,
      skillsAlteradas: ["qa-api"],
      skillsImpactadas: ["qa-api", "qa-api-fuzz"],
    },
  );
});

teste("identifica somente consumidores novos ou modificados", () => {
  const anterior = {
    consumers: [
      { projectPath: "grupo/crm", defaultBranch: "master", skills: ["qa-api"] },
      { projectPath: "grupo/frontend", defaultBranch: "main", skills: ["qa-frontend"] },
    ],
  };
  const atual = {
    consumers: [
      { projectPath: "grupo/crm", defaultBranch: "develop", skills: ["qa-api"] },
      { projectPath: "grupo/frontend", defaultBranch: "main", skills: ["qa-frontend"] },
      { projectPath: "grupo/novo", defaultBranch: "develop", skills: ["qa-api"] },
    ],
  };

  verificar.deepEqual(calcularConsumidoresAlterados(anterior, atual), [
    "grupo/crm",
    "grupo/novo",
  ]);
});

teste("todos os scripts mjs possuem sintaxe válida", async () => {
  const diretorios = [
    caminho.join(raizRepositorio, "skills"),
    caminho.join(raizRepositorio, "scripts"),
  ];
  const arquivos = [];

  async function percorrer(diretorioAtual) {
    for (const item of await sistemaArquivos.readdir(diretorioAtual, {
      withFileTypes: true,
    })) {
      const caminhoAbsoluto = caminho.join(diretorioAtual, item.name);
      if (item.isDirectory()) await percorrer(caminhoAbsoluto);
      if (item.isFile() && item.name.endsWith(".mjs")) arquivos.push(caminhoAbsoluto);
    }
  }

  for (const diretorio of diretorios) await percorrer(diretorio);
  for (const arquivo of arquivos) {
    const resultado = executarProcessoSincrono(processo.execPath, ["--check", arquivo], {
      encoding: "utf8",
    });
    verificar.equal(resultado.status, 0, `${arquivo}\n${resultado.stderr}`);
  }
});

/**
 * A suíte da qa-api-fuzz possui um cenário que consome um relatório qa-api.
 * Criamos uma fixture mínima para que o teste central não dependa de dados de um
 * produto real nem de artefatos existentes na máquina do executor.
 */
async function prepararFixtureDeCobertura(raizProjeto) {
  const diretorioRelatorio = caminho.join(
    raizProjeto,
    ".agents",
    "state",
    "qa-api",
    "reports",
    "mensagem-rapida",
  );
  const diretorioSchemas = caminho.join(raizProjeto, "cypress", "fixtures", "schemas");
  const diretorioProfiles = caminho.join(
    raizProjeto,
    ".agents",
    "config",
    "qa-api-fuzz",
    "profiles",
  );
  await sistemaArquivos.mkdir(diretorioRelatorio, { recursive: true });
  await sistemaArquivos.mkdir(diretorioSchemas, { recursive: true });
  await sistemaArquivos.mkdir(diretorioProfiles, { recursive: true });

  const endpoint = "/crm/mensagem_rapida/cadastrar";
  const relatorio = {
    contract: {
      sourceFile: "fixture-central",
      endpoints: [`POST ${endpoint}`],
      fields: [
        {
          name: "titulo",
          type: "string",
          attributes: { required: "true", maxLength: "100" },
        },
      ],
      rules: [
        {
          id: "titulo-obrigatorio",
          endpoint,
          operation: "POST",
          field: "titulo",
          condition: "missing",
          status: 400,
        },
      ],
      permissions: [],
    },
    coverage: {
      coverageByEndpoint: [
        {
          endpoint: `POST ${endpoint}`,
          method: "POST",
          path: endpoint,
          confidence: "high",
          evidence: ["fixture central"],
        },
      ],
    },
  };
  const schema = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: { id: { type: "integer" }, titulo: { type: "string" } },
    required: ["id", "titulo"],
    additionalProperties: true,
  };
  const profile = JSON.parse(
    await sistemaArquivos.readFile(
      caminho.join(
        raizProjeto,
        ".agents",
        "skills",
        "qa-api-fuzz",
        "examples",
        "crud-stateful.profile.json",
      ),
      "utf8",
    ),
  );
  profile.api = "mensagem-rapida";

  await sistemaArquivos.writeFile(
    caminho.join(diretorioRelatorio, "coverage.json"),
    `${JSON.stringify(relatorio, null, 2)}\n`,
    "utf8",
  );
  await sistemaArquivos.writeFile(
    caminho.join(diretorioSchemas, "mensagem-rapida.schema.json"),
    `${JSON.stringify(schema, null, 2)}\n`,
    "utf8",
  );
  await sistemaArquivos.writeFile(
    caminho.join(diretorioProfiles, "mensagem-rapida.profile.json"),
    `${JSON.stringify(profile, null, 2)}\n`,
    "utf8",
  );
}

teste("a suíte qa-api-fuzz passa no layout de consumidor", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    await sincronizarSkills({ projetoConsumidor: projetoConsumidorCRM, raizProjeto });
    await prepararFixtureDeCobertura(raizProjeto);
    const arquivoDeTeste = caminho.join(
      raizProjeto,
      ".agents",
      "skills",
      "qa-api-fuzz",
      "tests",
      "qa-fuzz.test.mjs",
    );
    const ambiente = { ...processo.env };
    delete ambiente.NODE_TEST_CONTEXT;
    const resultado = executarProcessoSincrono(processo.execPath, ["--test", arquivoDeTeste], {
      cwd: raizProjeto,
      encoding: "utf8",
      timeout: 120000,
      env: ambiente,
    });
    verificar.equal(resultado.status, 0, `${resultado.stdout}\n${resultado.stderr}`);

    const hashDaOrigem = await calcularHashDiretorio(
      caminho.join(raizRepositorio, "skills", "qa-api-fuzz"),
    );
    const hashInstalado = await calcularHashDiretorio(
      caminho.join(raizProjeto, ".agents", "skills", "qa-api-fuzz"),
    );
    verificar.deepEqual(hashInstalado, hashDaOrigem);
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});
