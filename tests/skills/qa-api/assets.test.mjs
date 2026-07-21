import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import Ajv from "ajv";
import addFormats from "ajv-formats";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = resolve(repoRoot, "skills", "qa-api");
const assetsRoot = resolve(skillRoot, "assets");
const templateRoot = resolve(assetsRoot, "cypress-base");
const cypressRoot = resolve(templateRoot, "cypress");

const lerJson = (path) => JSON.parse(readFileSync(path, "utf8"));

const listarArquivos = (root) =>
  readdirSync(root)
    .flatMap((nome) => {
      const path = resolve(root, nome);
      return statSync(path).isDirectory() ? listarArquivos(path) : [path];
    })
    .sort();

const caminhoRelativoAoTemplate = (path) =>
  path.slice(templateRoot.length + 1).replaceAll("\\", "/");

const nomesExportados = (source) => {
  const nomes = new Set();
  for (const match of source.matchAll(/\bexport\s+(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)/g)) {
    nomes.add(match[1]);
  }
  for (const match of source.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    match[1]
      .split(",")
      .map((item) => item.trim().split(/\s+as\s+/)[1] || item.trim().split(/\s+as\s+/)[0])
      .filter(Boolean)
      .forEach((nome) => nomes.add(nome));
  }
  return nomes;
};

const resolverImportLocal = (origem, specifier) => {
  const base = resolve(dirname(origem), specifier);
  const candidatos = [base, `${base}.js`, `${base}.json`, resolve(base, "index.js")];
  return candidatos.find((path) => {
    try {
      return statSync(path).isFile();
    } catch {
      return false;
    }
  });
};

const possuiCaminho = (objeto, caminho) =>
  String(caminho)
    .split(".")
    .every((parte, indice, partes) => {
      const pai = partes.slice(0, indice).reduce((atual, chave) => atual?.[chave], objeto);
      return pai !== null && pai !== undefined && Object.hasOwn(pai, parte);
    });

const nomePacote = (specifier) =>
  specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0];

const arquivosQueCasam = (padrao, arquivos) => {
  const regex = new RegExp(
    `^${padrao.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replaceAll("\\*", "[^/]*")}$`,
  );
  return arquivos.filter((arquivo) => regex.test(arquivo));
};

test("catálogo canônico preserva taxonomia, oráculos, fronteiras e tags equivalentes", async () => {
  const catalogo = lerJson(resolve(assetsRoot, "catalogo-testes.json"));
  const catalogoSchema = lerJson(resolve(assetsRoot, "catalogo-testes.schema.json"));
  const validarCatalogo = new Ajv({ allErrors: true, strict: true }).compile(catalogoSchema);

  assert.equal(
    validarCatalogo(catalogo),
    true,
    JSON.stringify(validarCatalogo.errors, null, 2),
  );
  assert.equal(catalogo.$schema, "./catalogo-testes.schema.json");
  assert.equal(catalogo.version, 1);
  assert.equal(catalogo.items.length, 18);
  assert.equal(catalogo.incorporatedChecks.length, 6);
  assert.equal(catalogo.topologies.length, 6);
  assert.ok(catalogo.boundaries.length >= 5);
  assert.deepEqual(catalogo.vocabulary.coverageStatuses, [
    "aplicavel",
    "nao-aplicavel",
    "nao-confirmado",
  ]);

  for (const campo of ["label", "tag", "constant"]) {
    assert.equal(new Set(catalogo.items.map((item) => item[campo])).size, 18, `${campo} deve ser único`);
  }
  const classificationIds = new Set(
    catalogo.vocabulary.classifications.map((entry) => entry.id),
  );
  const priorityIds = new Set(catalogo.vocabulary.priorities.map((entry) => entry.id));
  const oracleIds = new Set(catalogo.oracleTypes.map((entry) => entry.id));
  const incorporatedIds = new Set(catalogo.incorporatedChecks.map((entry) => entry.id));
  assert.equal(oracleIds.size, catalogo.oracleTypes.length, "ids de oráculo devem ser únicos");
  assert.deepEqual(incorporatedIds, new Set([
    "response-contract",
    "response-business-rule",
    "persistence-after-write",
    "absence-after-delete",
    "rejected-operation-integrity",
    "error-contract-no-leak",
  ]));
  catalogo.items.forEach((item) => {
    assert.deepEqual(Object.keys(item).sort(), [
      "appliesWhen",
      "classification",
      "constant",
      "coverage",
      "incorporates",
      "label",
      "oracleTypes",
      "priority",
      "tag",
    ]);
    assert.match(item.label, /\S/);
    assert.match(item.tag, /^@[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.match(item.constant, /^CatalogoTags\.[A-Z][A-Z0-9_]*$/);
    assert.ok(classificationIds.has(item.classification), `${item.tag}: classificação desconhecida`);
    assert.ok(priorityIds.has(item.priority), `${item.tag}: prioridade desconhecida`);
    item.oracleTypes.forEach((id) => assert.ok(oracleIds.has(id), `${item.tag}: oráculo ${id}`));
    item.incorporates.forEach((id) =>
      assert.ok(incorporatedIds.has(id), `${item.tag}: check incorporado ${id}`),
    );
  });
  catalogo.incorporatedChecks.forEach((item) => {
    assert.equal(Object.hasOwn(item, "tag"), false, `${item.id}: check incorporado não recebe tag`);
    assert.equal(Object.hasOwn(item, "constant"), false, `${item.id}: check incorporado não recebe constante`);
    assert.ok(classificationIds.has(item.classification), `${item.id}: classificação desconhecida`);
    assert.ok(priorityIds.has(item.priority), `${item.id}: prioridade desconhecida`);
    item.oracleTypes.forEach((id) => assert.ok(oracleIds.has(id), `${item.id}: oráculo ${id}`));
  });

  const tags = new Set(catalogo.items.map((item) => item.tag));
  catalogo.boundaries.forEach((boundary) => {
    boundary.between.forEach((tag) => assert.ok(tags.has(tag), `fronteira usa tag desconhecida: ${tag}`));
  });

  const universal = catalogo.oracleTypes.find((item) => item.id === "universal-robustness");
  assert.match(universal.proves, /sem 5xx/i);
  assert.match(universal.proves, /sem persistência parcial ou corrupção/i);
  assert.match(universal.never, /não inventar 4xx/i);
  const state = catalogo.oracleTypes.find((item) => item.id === "deterministic-state");
  assert.match(state.proves, /identificador ou chave única/i);
  assert.match(state.never, /página arbitrariamente grande/i);

  const byTag = Object.fromEntries(catalogo.items.map((item) => [item.tag, item]));
  assert.deepEqual(byTag["@regra-negocio"].oracleTypes, [
    "confirmed-contract",
    "deterministic-state",
  ]);
  assert.ok(byTag["@idempotencia"].oracleTypes.includes("universal-robustness"));
  assert.match(byTag["@valor-limite"].appliesWhen, /nao-confirmado/);
  assert.deepEqual(byTag["@rate-limit"].oracleTypes, ["confirmed-contract"]);

  const topologyIds = new Set(catalogo.topologies.map((item) => item.id));
  assert.deepEqual(topologyIds, new Set([
    "creatable-crud",
    "global-configuration",
    "limited-code-space",
    "dependent-resource",
    "paginated-collection",
    "permissioned-api",
  ]));
  assert.match(
    catalogo.topologies.find((item) => item.id === "creatable-crud").cleanup,
    /antes das assertions/i,
  );
  assert.match(
    catalogo.topologies.find((item) => item.id === "global-configuration").cleanup,
    /restaurar/i,
  );
  assert.match(
    catalogo.topologies.find((item) => item.id === "dependent-resource").cleanup,
    /ordem inversa/i,
  );

  const tagsPath = resolve(cypressRoot, "support", "tags.js");
  const { CatalogoTags } = await import(pathToFileURL(tagsPath));
  const esperado = Object.fromEntries(
    catalogo.items.map((item) => [item.constant.replace("CatalogoTags.", ""), item.tag]),
  );
  assert.deepEqual(CatalogoTags, esperado);
});

test("manifest cobre arquivos, condições, bindings e placeholders", async () => {
  const manifest = lerJson(resolve(templateRoot, "template-manifest.json"));
  assert.equal(manifest.version, 1);
  assert.equal(manifest.copyRoot, "cypress");
  assert.equal(manifest.catalogSource, "../catalogo-testes.json");
  assert.equal(manifest.runtimeRequirements.cypress, ">=15.10.0");
  assert.equal(manifest.runtimeRequirements.allowCypressEnv, false);

  const declarados = [
    ...manifest.preparationFiles,
    ...manifest.resourceCreationFiles,
    ...manifest.conditionalFiles.map((item) => item.path),
  ].sort();
  const copiaveis = listarArquivos(cypressRoot).map(caminhoRelativoAoTemplate);
  assert.deepEqual(declarados, copiaveis);
  assert.equal(
    new Set([...manifest.preparationFiles, ...manifest.resourceCreationFiles]).size,
    manifest.preparationFiles.length + manifest.resourceCreationFiles.length,
    "preparo e criação de recurso não devem possuir arquivos sobrepostos",
  );
  assert.ok(manifest.preparationFiles.every((path) => !path.includes("/e2e/apis/recurso/")));
  assert.ok(manifest.resourceCreationFiles.some((path) => path.includes("/e2e/apis/recurso/")));

  const arquivosDePreparo = new Set(manifest.preparationFiles);
  manifest.preparationFiles
    .filter((path) => path.endsWith(".js"))
    .forEach((path) => {
      const absoluto = resolve(templateRoot, path);
      const source = readFileSync(absoluto, "utf8");
      for (const match of source.matchAll(/\bimport\s+(?:[^;]+?\s+from\s+)?["'](\.[^"']+)["']/gs)) {
        const destino = resolverImportLocal(absoluto, match[1]);
        assert.ok(destino, `import de preparo não resolvido: ${match[1]} em ${path}`);
        assert.ok(
          arquivosDePreparo.has(caminhoRelativoAoTemplate(destino)),
          `${path} depende de arquivo fora de preparationFiles: ${caminhoRelativoAoTemplate(destino)}`,
        );
      }
    });

  manifest.conditionalFiles.forEach((item) => {
    assert.match(item.when, /\S/, `condição ausente para ${item.path}`);
    (item.dependsOn || []).forEach((dependencia) => {
      assert.ok(declarados.includes(dependencia), `dependência não declarada: ${dependencia}`);
    });
  });

  const profilePath = resolve(cypressRoot, "support", "api", "profile.js");
  const { apiProfile } = await import(pathToFileURL(profilePath));
  const grupos = manifest.profileConfirmationGroups;
  assert.ok(grupos.length > 0);
  const camposPerfil = grupos.flatMap((grupo) => {
    assert.match(grupo.when, /\S/);
    return grupo.fields;
  });
  assert.equal(new Set(camposPerfil).size, camposPerfil.length, "campos do perfil não devem repetir");
  camposPerfil.forEach((campo) => {
    assert.ok(possuiCaminho(apiProfile, campo), `campo de perfil inexistente: ${campo}`);
  });

  const conteudoCopiavel = copiaveis
    .map((path) => readFileSync(resolve(templateRoot, path), "utf8"))
    .join("\n");
  const encontrados = [...new Set(conteudoCopiavel.match(/__CONFIRMAR_[A-Z0-9_]+__/g) || [])].sort();
  assert.deepEqual(encontrados, [...manifest.requiredTextPlaceholders].sort());

  Object.entries(manifest.derivedFiles).forEach(([destino, fonte]) => {
    assert.ok(declarados.includes(destino), `derivado não declarado: ${destino}`);
    assert.ok(statSync(resolve(templateRoot, fonte)).isFile(), `fonte canônica ausente: ${fonte}`);
  });

  manifest.adaptationPoints.forEach((ponto) => {
    assert.match(ponto.mustAdapt, /\S/);
    ponto.files.forEach((padrao) => {
      assert.ok(arquivosQueCasam(padrao, copiaveis).length > 0, `ponto sem arquivo: ${padrao}`);
    });
  });

  manifest.conditionalScenarios.forEach((cenario) => {
    assert.ok(declarados.includes(cenario.file), `cenário aponta arquivo ausente: ${cenario.file}`);
    assert.match(cenario.scenario, /\S/);
    assert.match(cenario.when, /\S/);
  });

  manifest.contractBindings.forEach((binding) => {
    assert.ok(manifest.requiredTextPlaceholders.includes(binding.placeholder));
    assert.ok(possuiCaminho(apiProfile, binding.profileField), binding.profileField);
    binding.schemaFiles.forEach((schemaFile) => {
      assert.ok(declarados.includes(schemaFile));
      assert.match(readFileSync(resolve(templateRoot, schemaFile), "utf8"), new RegExp(binding.placeholder));
    });
  });
});

test("JavaScript possui sintaxe, imports e dependências externas consistentes", () => {
  const jsFiles = listarArquivos(cypressRoot).filter((path) => extname(path) === ".js");
  const manifest = lerJson(resolve(templateRoot, "template-manifest.json"));
  const exportsPorArquivo = new Map(
    jsFiles.map((path) => [path, nomesExportados(readFileSync(path, "utf8"))]),
  );
  const dependenciasExternas = new Set();

  for (const path of jsFiles) {
    const resultado = spawnSync(process.execPath, ["--check", path], { encoding: "utf8" });
    assert.equal(resultado.status, 0, `${path}\n${resultado.stderr}`);

    const source = readFileSync(path, "utf8");
    const importsEstaticos = [
      ...source.matchAll(/\bimport\s+([^;]+?)\s+from\s*["']([^"']+)["']\s*;/gs),
    ];
    const importsLaterais = [
      ...source.matchAll(/\bimport\s*["']([^"']+)["']\s*;/g),
    ].map((match) => ({ specifier: match[1] }));
    const importsDinamicos = [
      ...source.matchAll(/\bimport\s*\(\s*["']([^"']+)["']\s*\)/g),
    ].map((match) => ({ specifier: match[1] }));

    for (const match of importsEstaticos) {
      const clause = match[1].trim();
      const specifier = match[2];
      if (!specifier.startsWith(".")) {
        dependenciasExternas.add(nomePacote(specifier));
        continue;
      }

      const destino = resolverImportLocal(path, specifier);
      assert.ok(destino, `import local não resolvido: ${specifier} em ${path}`);
      const destinoSource = readFileSync(destino, "utf8");
      if (!clause.startsWith("{") && !clause.startsWith("*")) {
        assert.match(destinoSource, /\bexport\s+default\b/, `default ausente em ${destino}`);
      }
    }

    for (const { specifier } of [...importsLaterais, ...importsDinamicos]) {
      if (specifier.startsWith(".")) {
        assert.ok(resolverImportLocal(path, specifier), `import local não resolvido: ${specifier}`);
      } else {
        dependenciasExternas.add(nomePacote(specifier));
      }
    }

    for (const match of source.matchAll(/\bimport\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g)) {
      const destino = resolverImportLocal(path, match[2]);
      assert.ok(destino, `import local não resolvido: ${match[2]} em ${path}`);
      const disponiveis = exportsPorArquivo.get(destino);
      assert.ok(disponiveis, `destino local deve ser JavaScript: ${destino}`);

      const importados = match[1]
        .split(",")
        .map((item) => item.trim().split(/\s+as\s+/)[0])
        .filter(Boolean);
      importados.forEach((nome) => {
        assert.ok(disponiveis.has(nome), `${nome} não é exportado por ${destino}`);
      });
    }
  }

  assert.deepEqual([...dependenciasExternas].sort(), [...manifest.requiredDevDependencies].sort());
});

test("schemas são JSON Schema estrito e tratam additionalProperties como decisão explícita", () => {
  const schemaFiles = listarArquivos(resolve(cypressRoot, "fixtures", "schemas"));
  const ajv = new Ajv({ allErrors: true, strict: true, validateFormats: true });
  addFormats(ajv);

  schemaFiles.forEach((path) => {
    const schema = lerJson(path);
    assert.equal(typeof schema.additionalProperties, "boolean", `${path}: additionalProperties`);
    assert.match(schema.$comment, /additionalProperties/);
    assert.doesNotThrow(() => ajv.compile(schema), path);
  });

  const schemaHelper = readFileSync(resolve(cypressRoot, "support", "api", "schema.js"), "utf8");
  assert.match(schemaHelper, /strict:\s*true/);
  assert.match(schemaHelper, /addFormats\(ajv\)/);
  assert.match(schemaHelper, /carregamentosEmVoo/);
  assert.match(schemaHelper, /schema\.\$id\s*\?\s*ajv\.getSchema\(schema\.\$id\)/);
});

test("rastreador mantém tentativas sem ID e só promove ID correlacionado pela chave", async () => {
  const provenienciaPath = resolve(
    cypressRoot,
    "e2e",
    "apis",
    "recurso",
    "_support",
    "proveniencia.js",
  );
  const { criarRastreadorDeTentativas } = await import(pathToFileURL(provenienciaPath));
  const rastreador = criarRastreadorDeTentativas({
    chaveValida: (chave) => typeof chave === "string" && chave.startsWith("RUN-"),
  });

  const semId = rastreador.preparar("RUN-sem-id");
  rastreador.observar(semId, undefined);
  assert.deepEqual(rastreador.tentativasPendentes(), [semId]);
  assert.deepEqual(rastreador.candidatosDaTentativa(semId), []);
  assert.equal(rastreador.comprovar(semId, { id: "id-real-1", chave: "RUN-sem-id" }), true);
  assert.deepEqual(rastreador.recursosComprovados().map(({ id }) => id), ["id-real-1"]);
  rastreador.removerComprovado(semId, "id-real-1");

  const idErrado = rastreador.preparar("RUN-id-errado");
  rastreador.observar(idErrado, "id-correlacao");
  assert.equal(
    rastreador.comprovar(idErrado, { id: "id-real-2", chave: "RUN-id-errado" }),
    true,
  );
  assert.deepEqual(rastreador.candidatosDaTentativa(idErrado), ["id-real-2"]);
  assert.deepEqual(rastreador.recursosComprovados().map(({ id }) => id), ["id-real-2"]);
  rastreador.removerComprovado(idErrado, "id-real-2");

  const chaveDivergente = rastreador.preparar("RUN-divergente");
  rastreador.observar(chaveDivergente, "id-nao-confiavel");
  assert.equal(
    rastreador.comprovar(chaveDivergente, { id: "id-nao-confiavel", chave: "OUTRA" }),
    false,
  );
  assert.deepEqual(rastreador.recursosComprovados(), []);
  rastreador.concluirAusente(chaveDivergente);
  assert.deepEqual(rastreador.tentativasPendentes(), []);
});

test("perfil não inventa status e o logger mascara credenciais", async () => {
  const profilePath = resolve(cypressRoot, "support", "api", "profile.js");
  const {
    apiProfile,
    exigirTextoConfirmado,
    metodoHttpConfirmado,
    nomeHeaderConfirmado,
    paginacaoPorPaginaNumericaConfirmada,
    statusHttpConfirmado,
    urlAbsolutaConfirmada,
  } = await import(pathToFileURL(profilePath));
  Object.entries(apiProfile.status).forEach(([operacao, status]) => {
    assert.equal(status, null, `status.${operacao} deve começar não confirmado`);
  });
  assert.equal(apiProfile.paginacao.tipo, null, "tipo de paginação não pode possuir default");
  assert.throws(() => paginacaoPorPaginaNumericaConfirmada(), /paginacao\.tipo/);
  assert.throws(() => exigirTextoConfirmado("   ", "teste"), /texto|obrigatório/);
  assert.throws(() => exigirTextoConfirmado(123, "teste"), /texto/);
  assert.throws(() => statusHttpConfirmado("200", "status.teste"), /inteiro HTTP/);
  assert.throws(() => statusHttpConfirmado(99, "status.teste"), /inteiro HTTP/);
  assert.equal(statusHttpConfirmado(204, "status.teste"), 204);
  assert.throws(() => urlAbsolutaConfirmada("/relativa", "url"), /URL absoluta/);
  assert.throws(() => urlAbsolutaConfirmada("file:///tmp/a", "url"), /HTTP/);
  assert.equal(metodoHttpConfirmado("post", "método"), "POST");
  assert.throws(() => metodoHttpConfirmado("EXEC", "método"), /método HTTP/);
  assert.throws(() => nomeHeaderConfirmado("header inválido", "header"), /header HTTP/);

  const loggerPath = resolve(cypressRoot, "support", "api", "request-logger.api.js");
  const { camposSensiveisDoPerfil, mascararDadosSensiveis, resumirUrlParaLog } = await import(
    pathToFileURL(loggerPath)
  );
  const mascarado = mascararDadosSensiveis({
    headers: { Authorization: "Bearer segredo", cookie: "sessao=segredo" },
    body: { userLogin: "pessoa", password: "senha", nome: "visível" },
    qs: { api_key: "chave", client_secret: "segredo-cliente" },
    url: "https://api.test/recurso?access_token=segredo",
  });
  assert.deepEqual(mascarado.headers, { Authorization: "***", cookie: "***" });
  assert.deepEqual(mascarado.body, { userLogin: "***", password: "***", nome: "visível" });
  assert.deepEqual(mascarado.qs, { api_key: "***", client_secret: "***" });
  assert.equal(mascarado.url, "https://api.test/recurso?access_token=***");
  assert.equal(
    mascararDadosSensiveis("https://usuario:senha@api.test/recurso"),
    "https://***:***@api.test/recurso",
  );
  assert.equal(
    resumirUrlParaLog("https://usuario:senha@api.test/recurso?segredo=opaco#fragmento"),
    "https://api.test/***",
  );
  const jwtNoPath = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.assinatura";
  const urlResumida = resumirUrlParaLog(`https://api.test/reset/${jwtNoPath}`);
  assert.equal(urlResumida, "https://api.test/***");
  assert.doesNotMatch(urlResumida, /eyJ|assinatura|reset/);
  assert.equal(resumirUrlParaLog(`/reset/${jwtNoPath}`), "[URL REDACTED]");
  assert.equal(
    mascararDadosSensiveis(
      '{"client_secret":"segredo","jwt":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.assinatura"}',
    ),
    '{"client_secret":"***","jwt":"***"}',
  );

  const camposDoProduto = camposSensiveisDoPerfil({
    auth: {
      passwordField: "passcodeProduto",
      userField: "identificadorProduto",
      headerName: "X-Credencial-Produto",
      tokenBodyPath: "data.sessaoProduto",
    },
  });
  assert.deepEqual(
    mascararDadosSensiveis(
      {
        headers: { "X-Credencial-Produto": "segredo" },
        body: { passcodeProduto: "senha", identificadorProduto: "pessoa" },
        response: { data: { sessaoProduto: "jwt" } },
      },
      camposDoProduto,
    ),
    {
      headers: { "X-Credencial-Produto": "***" },
      body: { passcodeProduto: "***", identificadorProduto: "***" },
      response: { data: { sessaoProduto: "***" } },
    },
  );

  const requestPattern = /\bcy\s*(?:\.\s*request|\[\s*["']request["']\s*\])\s*\(/;
  const arquivosComRequest = listarArquivos(cypressRoot)
    .filter((path) => extname(path) === ".js")
    .filter((path) => requestPattern.test(readFileSync(path, "utf8")));
  assert.deepEqual(arquivosComRequest, [loggerPath]);
  const loggerSource = readFileSync(loggerPath, "utf8");
  assert.match(loggerSource, /log:\s*false/);
  const propsRequest = /consoleProps:\s*\(\)\s*=>\s*\(\{([\s\S]*?)\n\s*\}\),/.exec(
    loggerSource,
  )?.[1];
  assert.ok(propsRequest);
  assert.doesNotMatch(propsRequest, /\bbody\b|\bheaders\b|\bqs\b|\bquery\b|\burl\b/);
  assert.doesNotMatch(loggerSource, /message:\s*mascararTexto\([^\n]*nome/);

  const clientSource = readFileSync(resolve(cypressRoot, "support", "api", "client.js"), "utf8");
  assert.match(clientSource, /cy\.env\([\s\S]+headersAutenticados\(token\)/);
  const authSource = readFileSync(resolve(cypressRoot, "support", "api", "auth.api.js"), "utf8");
  assert.doesNotMatch(authSource, /expect\(token\s*,/);
  assert.match(authSource, /expect\(tokenValido\s*,/);
  const todosJs = listarArquivos(cypressRoot)
    .filter((path) => extname(path) === ".js")
    .map((path) => readFileSync(path, "utf8"))
    .join("\n");
  assert.doesNotMatch(todosJs, /\bCypress\.env\s*\(/);
  const chamadasCyEnv = [...todosJs.matchAll(/\bcy\s*\.\s*env\s*\(/g)];
  assert.ok(chamadasCyEnv.length > 0);
  chamadasCyEnv.forEach((match) => {
    const trecho = todosJs.slice(match.index, todosJs.indexOf(".then", match.index));
    assert.match(trecho, /\{\s*log:\s*false\s*\}/, "cy.env deve ocultar o command log");
  });
});

test("asserts, fixtures e specs preservam as invariantes corrigidas", async () => {
  const erroPath = resolve(cypressRoot, "support", "assertions", "error.assertions.js");
  const erro = readFileSync(
    erroPath,
    "utf8",
  );
  assert.match(erro, /credencialInvalida:\s*validarCredencialInvalida/);
  const blocoBloqueio = /const validarBloqueio\s*=\s*[^=]+=>\s*\{([\s\S]*?)\n\};/.exec(erro)?.[1];
  assert.ok(blocoBloqueio, "validarBloqueio deve possuir bloco explícito");
  assert.match(blocoBloqueio, /validarNaoVazaInterno\(response\)/);
  assert.match(erro, /headersProibidos/);
  assert.match(erro, /padroesSegredos/);
  assert.doesNotMatch(erro, /expect\s*\(\s*response(?:\?\.|\.)body/);
  assert.doesNotMatch(erro, /expect\s*\(\s*lerCaminho/);
  const assertsBaseSource = readFileSync(
    resolve(cypressRoot, "support", "api", "asserts.base.js"),
    "utf8",
  );
  assert.doesNotMatch(assertsBaseSource, /expect\s*\(\s*response(?:\?\.|\.)body\s*,/);
  assert.match(assertsBaseSource, /response\.body === "" \|\| response\.body === null/);

  const {
    contemChaveNormalizada,
    ehMediaTypeJson,
    normalizarChaveInterna,
    validarNaoVazaInterno,
  } = await import(pathToFileURL(erroPath));
  const { apiProfile } = await import(
    pathToFileURL(resolve(cypressRoot, "support", "api", "profile.js"))
  );
  assert.equal(ehMediaTypeJson("application/json"), true);
  assert.equal(ehMediaTypeJson("Application/Problem+JSON; charset=utf-8"), true);
  assert.equal(ehMediaTypeJson("application/vnd.empresa+json"), true);
  assert.equal(ehMediaTypeJson("text/html"), false);
  assert.equal(normalizarChaveInterna("stack_trace"), normalizarChaveInterna("stackTrace"));
  assert.equal(normalizarChaveInterna("inner_exception"), normalizarChaveInterna("innerException"));
  assert.equal(
    contemChaveNormalizada(
      JSON.parse('{"meta":{"items":[{"access_token":"segredo-canario"}]}}'),
      ["accessToken"],
    ),
    true,
  );
  for (const headers of [
    { Authorization: "segredo-canario" },
    { "X_API_KEY": "segredo-canario" },
    { "Set-Cookie": "sessao=segredo-canario" },
  ]) {
    assert.equal(
      contemChaveNormalizada(headers, apiProfile.vazamento.chavesSensiveis),
      true,
    );
  }

  const expectOriginal = globalThis.expect;
  globalThis.expect = (actual, message) => ({
    to: {
      be: {
        get true() {
          assert.equal(typeof actual, "boolean", "assertion de erro deve observar apenas boolean");
          if (!actual) throw new Error(message);
          return true;
        },
      },
    },
  });
  const capturarFalha = (executar) => {
    try {
      executar();
    } catch (error) {
      return error;
    }
    assert.fail("a validação deveria rejeitar o canário sensível");
  };
  try {
    for (const nomeHeader of ["Authorization", "X_API_KEY", "Set-Cookie"]) {
      const falha = capturarFalha(() =>
        validarNaoVazaInterno({ headers: { [nomeHeader]: "segredo-canario" }, body: "" }),
      );
      assert.doesNotMatch(falha.message, /segredo-canario/);
    }
    const falhaCorpo = capturarFalha(() =>
      validarNaoVazaInterno({
        headers: { "content-type": "application/problem+json" },
        body: { meta: [{ password: "segredo-canario" }] },
      }),
    );
    assert.doesNotMatch(falhaCorpo.message, /segredo-canario/);
  } finally {
    if (expectOriginal === undefined) delete globalThis.expect;
    else globalThis.expect = expectOriginal;
  }

  const asserts = readFileSync(
    resolve(cypressRoot, "e2e", "apis", "recurso", "_support", "asserts.js"),
    "utf8",
  );
  assert.match(asserts, /exclusaoConfirmada:\s*validarExclusaoEAusencia/);
  assert.doesNotMatch(asserts, /validarExclusaoConfirmada/);
  assert.match(asserts, /campoConfirmado\("recurso", "validationField"\)/);
  assert.match(asserts, /\[campoNegocio, campoValidacao\]\.forEach/);
  assert.match(
    asserts,
    /statusConfirmado\("buscar"\) === statusConfirmado\("recursoInexistente"\)/,
  );

  const helpers = readFileSync(
    resolve(cypressRoot, "e2e", "apis", "recurso", "_support", "helpers.js"),
    "utf8",
  );
  assert.doesNotMatch(helpers, /criacao\.body/);
  assert.doesNotMatch(helpers, /responseOuId/);
  assert.match(helpers, /typeof id === "string"[\s\S]+typeof id === "number"/);
  assert.match(helpers, /response\?\.body\?\.\[campoId\]/);
  assert.doesNotMatch(helpers, /response\.status === statusConfirmado\("criar"\)/);
  assert.doesNotMatch(helpers, /listarPaginado/);
  assert.match(helpers, /chave\.startsWith\(`\$\{PREFIXO_EXECUCAO\}-`\)/);
  assert.match(helpers, /rastreador\.tentativasPendentes\(\)/);
  assert.match(helpers, /buscarPorChaveDeterministica\(tentativa\.chave/);
  assert.match(helpers, /consultaComprovaTentativa/);
  const blocoObservar = helpers.slice(
    helpers.indexOf("const observarCandidato"),
    helpers.indexOf("const comprovarPorConsulta"),
  );
  assert.doesNotMatch(blocoObservar, /recursosComProveniencia\.set/);
  assert.match(helpers, /idRetornado === idEsperado/);
  const blocoCriarRegistro = helpers.slice(
    helpers.indexOf("export const criarRegistroDeTeste"),
    helpers.indexOf("export const confirmarNaoPersistiuPorChave"),
  );
  assert.match(blocoCriarRegistro, /RecursoApi\.buscarPorId\(id\)/);
  assert.match(blocoCriarRegistro, /comprovarPorConsulta\(tentativa, consulta, id\)/);
  assert.match(helpers, /Cleanup recusado/);
  assert.doesNotMatch(helpers, /cy\s*\.\s*wrap\([^)]*(?:candidatos|pendentes|recursos)/);
  assert.doesNotMatch(helpers, /export const registrarParaLimpeza\s*=\s*\(response/);
  assert.match(helpers, /statusConfirmado\("excluir"\)[\s\S]+statusConfirmado\("recursoInexistente"\)/);
  const inicioNaoPersistiu = helpers.indexOf("export const confirmarNaoPersistiuPorChave");
  const fimNaoPersistiu = helpers.indexOf("export const criarEAtualizar");
  const blocoNaoPersistiu = helpers.slice(inicioNaoPersistiu, fimNaoPersistiu);
  assert.match(blocoNaoPersistiu, /RecursoAssert\.ausenciaPorChave/);
  assert.match(blocoNaoPersistiu, /comprovarPorConsulta\(tentativa, consulta\)/);

  const inicioCriarEExcluir = helpers.indexOf("export const criarEExcluir");
  const fimCriarEExcluir = helpers.indexOf("const comprovarTentativasPendentesPorChave");
  const blocoCriarEExcluir = helpers.slice(inicioCriarEExcluir, fimCriarEExcluir);
  assert.match(blocoCriarEExcluir, /RecursoApi\.buscarPorId/);
  assert.match(blocoCriarEExcluir, /RecursoAssert\.exclusaoConfirmada/);
  assert.ok(
    blocoCriarEExcluir.indexOf("exclusaoConfirmada") <
      blocoCriarEExcluir.indexOf("removerDaListaDeLimpeza"),
    "criarEExcluir só pode remover o cleanup após confirmar ausência",
  );

  const payloadSource = readFileSync(
    resolve(cypressRoot, "e2e", "apis", "recurso", "_support", "payload.js"),
    "utf8",
  );
  assert.match(payloadSource, /Cypress\.spec\?\.(?:relative|name)/);
  assert.match(payloadSource, /randomUUID/);

  const validacoesSource = readFileSync(
    resolve(cypressRoot, "e2e", "apis", "recurso", "validacoes.cy.js"),
    "utf8",
  );
  assert.match(validacoesSource, /confirmarNaoPersistiuPorChave/);
  assert.match(validacoesSource, /prepararTentativaDeCriacao/);

  const erroSchemaSource = readFileSync(
    resolve(cypressRoot, "fixtures", "schemas", "erro.schema.json"),
    "utf8",
  );
  assert.doesNotMatch(erroSchemaSource, /"timestamp"|"date-time"/);

  const paginacaoSource = readFileSync(
    resolve(cypressRoot, "support", "assertions", "pagination.assertions.js"),
    "utf8",
  );
  assert.match(paginacaoSource, /paginacaoPorPaginaNumericaConfirmada\(\)/);

  const specs = listarArquivos(resolve(cypressRoot, "e2e", "apis", "recurso")).filter((path) =>
    path.endsWith(".cy.js"),
  );
  const catalogo = lerJson(resolve(assetsRoot, "catalogo-testes.json"));
  const constantesConhecidas = new Set(
    catalogo.items.map((item) => item.constant.replace("CatalogoTags.", "")),
  );
  specs.forEach((path) => {
    const source = readFileSync(path, "utf8");
    assert.doesNotMatch(
      source,
      /@bug\b|\b(?:describe|context|it)\.(?:skip|only)\s*\(/,
    );
    const quantidadeIts = (source.match(/\bit\s*\(/g) || []).length;
    const arraysDeTags = [...source.matchAll(/\btags\s*:\s*\[([^\]]*)\]/g)].map(
      (match) => match[1],
    );
    assert.equal(quantidadeIts, arraysDeTags.length, `${path}: cada it deve declarar tags`);
    arraysDeTags.forEach((tags) => {
      const primarias = [...tags.matchAll(/CatalogoTags\.([A-Z0-9_]+)/g)].map(
        (match) => match[1],
      );
      assert.equal(primarias.length, 1, `${path}: exatamente uma tag primária por it`);
      assert.ok(constantesConhecidas.has(primarias[0]), `${path}: tag desconhecida ${primarias[0]}`);
    });
  });

  const crudSource = readFileSync(
    resolve(cypressRoot, "e2e", "apis", "recurso", "crud.cy.js"),
    "utf8",
  );
  assert.match(crudSource, /@api GET \/__CONFIRMAR_ROTA_LISTAGEM__/);
});
