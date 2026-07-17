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
  calcularImpactoDosCaminhos,
  carregarCatalogo,
  raizRepositorio,
  resolverSkills,
  sincronizarSkills,
  validarRepositorio,
  verificarSincronizacao,
} from "../scripts/sincronizar-skills.mjs";

async function criarRepositorioTemporario() {
  return sistemaArquivos.mkdtemp(caminho.join(raizRepositorio, ".tmp-test-"));
}

async function escreverConfiguracao(raizProjeto, skillsSolicitadas) {
  const caminhoConfiguracao = caminho.join(
    raizProjeto,
    ".agents",
    "skills.config.json",
  );
  await sistemaArquivos.mkdir(caminho.dirname(caminhoConfiguracao), { recursive: true });
  await sistemaArquivos.writeFile(
    caminhoConfiguracao,
    `${JSON.stringify(
      {
        schemaVersion: 1,
        catalogProject: "nexdom/tecnologia/qualidade/agentes/qa-agent-skills",
        requestedSkills: skillsSolicitadas,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  return caminhoConfiguracao;
}

teste("valida o catálogo e as skills reais", async () => {
  const resultado = await validarRepositorio();
  verificar.deepEqual(resultado.skills, ["graphify", "qa-api", "qa-api-fuzz"]);
  verificar.equal(resultado.consumidores, 1);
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

teste("sincroniza somente o conjunto selecionado e preserva skill não gerenciada", async () => {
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

    const caminhoConfiguracao = await escreverConfiguracao(raizProjeto, ["qa-api"]);
    const primeiraSincronizacao = await sincronizarSkills({
      caminhoConfiguracao,
      raizProjeto,
      versao: "v1.0.0",
      commit: "abc",
    });
    verificar.deepEqual(
      primeiraSincronizacao.installed.map((item) => item.name),
      ["graphify", "qa-api"],
    );
    verificar.equal(
      await sistemaArquivos.readFile(caminho.join(skillNaoGerenciada, "SKILL.md"), "utf8"),
      "local",
    );
    verificar.equal(
      await sistemaArquivos
        .stat(caminho.join(raizProjeto, ".agents", "skills", "qa-api-fuzz"))
        .catch(() => null),
      null,
    );

    const caminhoLock = caminho.join(raizProjeto, ".agents", "skills.lock.json");
    const primeiroLock = await sistemaArquivos.readFile(caminhoLock, "utf8");
    await sincronizarSkills({
      caminhoConfiguracao,
      raizProjeto,
      versao: "v1.0.0",
      commit: "abc",
    });
    const segundoLock = await sistemaArquivos.readFile(caminhoLock, "utf8");
    verificar.equal(segundoLock, primeiroLock);
    await verificarSincronizacao({ caminhoConfiguracao, raizProjeto });
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("detecta alteração manual em skill sincronizada", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    const caminhoConfiguracao = await escreverConfiguracao(raizProjeto, ["qa-api"]);
    await sincronizarSkills({ caminhoConfiguracao, raizProjeto });
    await sistemaArquivos.appendFile(
      caminho.join(raizProjeto, ".agents", "skills", "qa-api", "SKILL.md"),
      "\nalterado\n",
    );
    await verificar.rejects(
      () => verificarSincronizacao({ caminhoConfiguracao, raizProjeto }),
      /fora da sincronização/,
    );
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
  }
});

teste("rejeita nome inseguro adulterado no lock", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    const caminhoConfiguracao = await escreverConfiguracao(raizProjeto, ["qa-api"]);
    await sincronizarSkills({ caminhoConfiguracao, raizProjeto });
    const caminhoLock = caminho.join(raizProjeto, ".agents", "skills.lock.json");
    const lock = JSON.parse(await sistemaArquivos.readFile(caminhoLock, "utf8"));
    lock.installed[0].name = "../../fora";
    await sistemaArquivos.writeFile(
      caminhoLock,
      `${JSON.stringify(lock, null, 2)}\n`,
      "utf8",
    );
    await verificar.rejects(
      () => verificarSincronizacao({ caminhoConfiguracao, raizProjeto }),
      /inválido/,
    );
  } finally {
    await sistemaArquivos.rm(raizProjeto, { recursive: true, force: true });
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

teste("a suíte qa-api-fuzz passa no layout de consumidor", async () => {
  const raizProjeto = await criarRepositorioTemporario();
  try {
    const caminhoConfiguracao = await escreverConfiguracao(raizProjeto, ["qa-api-fuzz"]);
    await sincronizarSkills({ caminhoConfiguracao, raizProjeto });
    const arquivoDeTeste = caminho.join(
      raizProjeto,
      ".agents",
      "skills",
      "qa-api-fuzz",
      "tests",
      "qa-fuzz.test.mjs",
    );
    const resultado = executarProcessoSincrono(processo.execPath, ["--test", arquivoDeTeste], {
      cwd: raizProjeto,
      encoding: "utf8",
      timeout: 120000,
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
