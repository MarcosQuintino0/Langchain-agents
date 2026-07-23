import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import test from "node:test";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = join(repoRoot, "skills", "qa-api");
const assetRoot = join(skillRoot, "assets", "cypress-api-base");
const patternsReference = join(skillRoot, "references", "padroes-de-codigo-cypress.md");
const organizationReference = join(skillRoot, "references", "organizar-codigo.md");
const generatedSuiteValidator = join(skillRoot, "scripts", "validar-suite-gerada.mjs");

const requiredAssets = [
  ".prettierignore",
  ".prettierrc.json",
  "cypress.config.js",
  "eslint.config.js",
  "package.json",
  "cypress/fixtures/schemas/recurso/arquivo.schema.json",
  "cypress/fixtures/schemas/recurso/erro.schema.json",
  "cypress/fixtures/schemas/recurso/lista.schema.json",
  "cypress/fixtures/schemas/recurso/recurso.schema.json",
  "cypress/e2e/apis/recurso/arquivos.cy.js",
  "cypress/e2e/apis/recurso/crud.cy.js",
  "cypress/e2e/apis/recurso/seguranca.cy.js",
  "cypress/e2e/apis/recurso/validacoes.cy.js",
  "cypress/e2e/apis/recurso/_support/api.js",
  "cypress/e2e/apis/recurso/_support/asserts.js",
  "cypress/e2e/apis/recurso/_support/factories.js",
  "cypress/e2e/apis/recurso/_support/helpers.js",
  "cypress/support/e2e.js",
  "cypress/support/api/asserts.base.js",
  "cypress/support/api/auth.js",
  "cypress/support/api/client.js",
  "cypress/support/api/config.js",
  "cypress/support/api/rotas.js",
  "cypress/support/api/schema.js",
];

function filesUnder(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesUnder(path) : [path];
  });
}

function relativeToAsset(path) {
  return relative(assetRoot, path).replaceAll("\\", "/");
}

function read(path) {
  return readFileSync(path, "utf8");
}

function installGlobals(values) {
  const previous = new Map();
  for (const [name, value] of Object.entries(values)) {
    previous.set(name, globalThis[name]);
    globalThis[name] = value;
  }
  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) delete globalThis[name];
      else globalThis[name] = value;
    }
  };
}

test("fase 2.1 inclui um scaffold Cypress modular com schemas reutilizáveis", () => {
  const assets = filesUnder(assetRoot).map(relativeToAsset);
  for (const expected of requiredAssets) {
    assert.ok(assets.includes(expected), `asset obrigatório ausente: ${expected}`);
  }
  assert.equal(
    assets.includes("cypress/e2e/apis/recurso/_support/contrato.js"),
    false,
    "o scaffold novo não deve criar contrato.js como depósito genérico",
  );
  assert.equal(
    assets.includes("cypress/e2e/apis/recurso/_support/payload.js"),
    false,
    "o scaffold novo deve nomear factories de entrada explicitamente",
  );

  const allAssets = filesUnder(join(skillRoot, "assets")).map((path) =>
    relative(join(skillRoot, "assets"), path).replaceAll("\\", "/"),
  );
  assert.equal(
    allAssets.some((path) => path.startsWith("cypress-patterns/")),
    false,
    "os quatro templates isolados não devem coexistir com o scaffold",
  );
});

test("scaffold inclui preparação executável com Cypress, ESLint e Prettier", () => {
  const manifest = JSON.parse(read(join(assetRoot, "package.json")));
  assert.equal(manifest.private, true);
  assert.equal(manifest.type, "module");

  for (const script of [
    "cy:open",
    "cy:run",
    "test:api",
    "lint",
    "lint:fix",
    "format",
    "format:check",
    "qa:check",
  ]) {
    assert.equal(typeof manifest.scripts?.[script], "string", `script ausente: ${script}`);
  }

  for (const dependency of [
    "cypress",
    "ajv",
    "ajv-formats",
    "eslint",
    "eslint-plugin-cypress",
    "@eslint/js",
    "globals",
    "prettier",
  ]) {
    assert.equal(
      typeof manifest.devDependencies?.[dependency],
      "string",
      `devDependency ausente: ${dependency}`,
    );
  }

  const eslint = read(join(assetRoot, "eslint.config.js"));
  assert.match(eslint, /eslint-plugin-cypress/);
  assert.match(eslint, /cy[\s\S]*request/);
  assert.match(eslint, /it[\s\S]*only/);
  assert.match(eslint, /factories\.js/);

  const cypressConfig = read(join(assetRoot, "cypress.config.js"));
  assert.match(cypressConfig, /API_ALLOWED_BASE_URLS/);
  assert.match(cypressConfig, /apiAllowedBaseUrls/);
  assert.match(cypressConfig, /cypress\/e2e\/apis\/\*\*\/\*\.cy\.js/);
});

test("scaffold oficial passa pelo gate estrutural distribuído", () => {
  const resource = join(assetRoot, "cypress", "e2e", "apis", "recurso");
  const validation = spawnSync(process.execPath, [generatedSuiteValidator, resource], {
    encoding: "utf8",
    windowsHide: true,
  });
  assert.equal(
    validation.status,
    0,
    `gate estrutural rejeitou o scaffold:\n${validation.stderr || validation.stdout}`,
  );
  assert.match(validation.stdout, /SUITE VALIDA/);
});

test("JavaScript do scaffold tem sintaxe válida, imports resolvidos e specs registráveis", async () => {
  const javascript = filesUnder(assetRoot).filter((path) => extname(path) === ".js");
  const relativeImport = /(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?["'](\.[^"']+)["']/g;

  for (const path of javascript) {
    const syntax = spawnSync(process.execPath, ["--check", path], {
      encoding: "utf8",
      windowsHide: true,
    });
    assert.equal(
      syntax.status,
      0,
      `${relativeToAsset(path)} não é JavaScript válido:\n${syntax.stderr || syntax.stdout}`,
    );

    const content = read(path);
    for (const match of content.matchAll(relativeImport)) {
      const specifier = match[1];
      assert.equal(
        extname(specifier),
        ".js",
        `${relativeToAsset(path)} deve usar extensão .js no import ${specifier}`,
      );
      const destination = resolve(dirname(path), specifier);
      assert.ok(
        destination.startsWith(assetRoot),
        `${relativeToAsset(path)} possui import que escapa do scaffold: ${specifier}`,
      );
      assert.ok(
        existsSync(destination),
        `${relativeToAsset(path)} importa arquivo inexistente: ${specifier}`,
      );
    }
  }

  const titles = [];
  const restore = installGlobals({
    Cypress: {
      Buffer,
      _: { random: () => 123456 },
      env: () => "token-de-teste",
    },
    cy: {},
    beforeEach: () => {},
    afterEach: () => {},
    describe: (_title, callback) => callback(),
    context: (_title, callback) => callback(),
    it: (title) => titles.push(title),
  });

  try {
    const specs = javascript.filter((path) => path.endsWith(".cy.js"));
    for (const [index, spec] of specs.entries()) {
      const before = titles.length;
      await import(`${pathToFileURL(spec).href}?spec-registration=${index}`);
      assert.ok(titles.length > before, `${relativeToAsset(spec)} não registra nenhum it`);
    }
  } finally {
    restore();
  }

  assert.ok(titles.length >= 10, "o scaffold precisa demonstrar cenários representativos");
  assert.ok(titles.every((title) => title.startsWith("deve ")), "todo it deve começar com deve");
  assert.equal(new Set(titles).size, titles.length, "títulos resolvidos dos specs devem ser únicos");
});

test("scaffold separa requests, factories, helpers, assertions e specs", () => {
  const javascript = filesUnder(assetRoot).filter((path) => extname(path) === ".js");
  const entries = javascript.map((path) => ({ path, name: relativeToAsset(path), content: read(path) }));
  const requestOwners = entries.filter(({ content }) => /\bcy\.request\s*\(/.test(content));

  assert.deepEqual(
    requestOwners.map(({ name }) => name),
    ["cypress/support/api/client.js"],
    "cy.request deve existir somente no client compartilhado",
  );

  for (const { name, content } of entries) {
    const isSpec = name.endsWith(".cy.js");
    const isResourceApi = name.endsWith("/_support/api.js");
    const isFactory = name.endsWith("/_support/factories.js");
    const isHelpers = name.endsWith("/_support/helpers.js");
    const isAssertions = name.endsWith("/_support/asserts.js") || name.endsWith("/asserts.base.js");

    if (isSpec) assert.doesNotMatch(content, /\bcy\.request\s*\(/, `${name} usa cy.request direto`);
    if (isSpec) {
      assert.match(
        content,
        /^\/\*\*[\s\S]*?\*\/\s*(?:import|const)/,
        `${name} deve começar com uma descrição curta`,
      );
      assert.doesNotMatch(
        content,
        /\bexpect\s*\(\s*[^,\n()]+\s*\)/,
        `${name} contém expect simples sem mensagem diagnóstica`,
      );
      for (const stage of ["Arrange", "Act", "Assert"]) {
        assert.match(
          content,
          new RegExp(`\\/\\/ ${stage}:`),
          `${name} deve demonstrar comentário ${stage} em seus fluxos complexos`,
        );
      }
    }
    if (isResourceApi || isFactory) {
      assert.doesNotMatch(
        content,
        /\bexpect\s*\(|\bassert\.|\.should\s*\(/,
        `${name} mistura assertion com sua responsabilidade`,
      );
    }
    if (isResourceApi) {
      assert.match(content, /apiRequest/);
      assert.match(content, /RotasApi/);
      assert.doesNotMatch(content, /\b(?:path|url)\s*:\s*["']\//, `${name} contém path literal`);
    }
    if (isFactory) {
      assert.doesNotMatch(content, /from\s+["'][^"']*(?:client|api)\.js["']/, `${name} importa API`);
    }
    if (isHelpers) {
      assert.doesNotMatch(content, /\bcy\.request\s*\(|\bapiRequest\s*\(/, `${name} contorna api.js`);
    }
    if (isAssertions) {
      assert.doesNotMatch(
        content,
        /\bcy\.request\s*\(|\bapiRequest\s*\(|from\s+["'][^"']*(?:client|_support\/api)\.js["']/,
        `${name} executa ou importa request`,
      );
    }

    const forbidden = [
      ["import fictício", /adaptar-ao-projeto/i],
      ["placeholder legado", /__CONFIRMAR_/],
      ["teste ignorado ou exclusivo", /\.(?:skip|only)\s*\(/],
      ["espera fixa", /\bcy\.wait\s*\(\s*\d/],
      ["status flexível", /\bstatus\b[^\n;]{0,100}\b(?:lessThan|below|within|oneOf|satisfy)\s*\(/i],
      ["comparação flexível de status", /\bstatus\b\s*(?:<=|>=|<|>)\s*\d/i],
      [
        "assertion superficial de existência do body",
        /expect\s*\(\s*[^\n)]*\.body\s*\)\s*\.to(?:\.not)?(?:\.be)?\.(?:exist|exists|ok|empty|null|undefined)\b/i,
      ],
      [
        "should superficial de existência do body",
        /\.body\s*\.should\s*\(\s*["'](?:exist|exists|be\.ok|not\.be\.empty)["']/i,
      ],
      ["possível bearer real", /Bearer\s+[A-Za-z0-9._-]{20,}/],
      ["router harness", /router[- ]harness/i],
      ["serviço em memória", /services?\.js|serviço em memória/i],
      ["pasta de doubles", /(?:^|[/\\])doubles?(?:[/\\]|$)/i],
      ["perfis fictícios do asset", /\bPerfisApi\b/],
    ];
    for (const [label, pattern] of forbidden) {
      assert.doesNotMatch(content, pattern, `${name} contém ${label}`);
    }
  }
});

test("interfaces consumidas pelos specs existem", async () => {
  const support = join(assetRoot, "cypress", "e2e", "apis", "recurso", "_support");
  const [{ RecursoApi }, { RecursoFactory }, { RecursoAssert }, helpers, { BaseAssert }] = await Promise.all([
    import(pathToFileURL(join(support, "api.js"))),
    import(pathToFileURL(join(support, "factories.js"))),
    import(pathToFileURL(join(support, "asserts.js"))),
    import(pathToFileURL(join(support, "helpers.js"))),
    import(pathToFileURL(join(assetRoot, "cypress", "support", "api", "asserts.base.js"))),
  ]);

  for (const name of [
    "criar",
    "listar",
    "buscarPorId",
    "atualizar",
    "excluir",
    "enviarArquivo",
    "baixarArquivo",
    "excluirArquivo",
  ]) {
    assert.equal(typeof RecursoApi[name], "function", `RecursoApi.${name} ausente`);
  }
  for (const name of ["valido", "semCampo", "comCampo", "textoComTamanho", "arquivoTexto"]) {
    assert.equal(typeof RecursoFactory[name], "function", `RecursoFactory.${name} ausente`);
  }
  for (const name of [
    "criacaoPersistida",
    "atualizacaoPersistida",
    "preservouOriginal",
    "exclusaoConfirmada",
    "nomeObrigatorio",
    "corpoInvalido",
    "semAutenticacao",
    "semPermissao",
    "listaContemRecurso",
    "consultaAutorizada",
    "uploadAceito",
    "downloadIntegro",
  ]) {
    assert.equal(typeof RecursoAssert[name], "function", `RecursoAssert.${name} ausente`);
  }
  for (const name of [
    "setupHooks",
    "registrarParaLimpeza",
    "registrarArquivoParaLimpeza",
    "criarRecursoDeTeste",
    "criarRecursoRegistrando",
    "tokenDeSeguranca",
  ]) {
    assert.equal(typeof helpers[name], "function", `${name} ausente em helpers.js`);
  }

  const specs = filesUnder(assetRoot)
    .filter((path) => path.endsWith(".cy.js"))
    .map(read)
    .join("\n");
  for (const [label, object, pattern] of [
    ["RecursoApi", RecursoApi, /\bRecursoApi\.([A-Za-z_$][\w$]*)/g],
    ["RecursoFactory", RecursoFactory, /\bRecursoFactory\.([A-Za-z_$][\w$]*)/g],
    ["RecursoAssert", RecursoAssert, /\bRecursoAssert\.([A-Za-z_$][\w$]*)/g],
    ["BaseAssert", BaseAssert, /\bBaseAssert\.([A-Za-z_$][\w$]*)/g],
  ]) {
    for (const match of specs.matchAll(pattern)) {
      assert.equal(typeof object[match[1]], "function", `${label}.${match[1]} usado pelo spec não existe`);
    }
  }
});

test("asserts do recurso combinam schema, valores enviados e estado relido", async () => {
  const support = join(assetRoot, "cypress", "e2e", "apis", "recurso", "_support");
  const { RecursoAssert } = await import(pathToFileURL(join(support, "asserts.js")));
  const restore = installGlobals({
    cy: {
      fixture: (fixture) =>
        Promise.resolve(
          JSON.parse(read(join(assetRoot, "cypress", "fixtures", fixture))),
        ),
    },
    expect: (actual, label) => ({
      to: {
        equal: (expected) => assert.equal(actual, expected, label),
        deep: {
          equal: (expected) => assert.deepEqual(actual, expected, label),
        },
        not: {
          match: (pattern) => assert.doesNotMatch(actual, pattern, label),
        },
      },
    }),
  });

  const enviado = { nome: "Nome esperado", descricao: "Descrição esperada" };
  const entidade = { id: "recurso-1", ...enviado };

  try {
    await RecursoAssert.criacaoPersistida({
      resposta: { status: 201, body: entidade },
      consulta: { status: 200, body: entidade },
      enviado,
    });

    await assert.rejects(
      RecursoAssert.criacaoPersistida({
        resposta: { status: 201, body: entidade },
        consulta: {
          status: 200,
          body: { ...entidade, nome: "Nome incorreto" },
        },
        enviado,
      }),
      /consulta após criação deve refletir o valor persistido de nome/,
      "assert deve falhar quando a releitura divergir do valor enviado",
    );
  } finally {
    restore();
  }
});

test("schema AJV aceita schemas do asset, schema booleano e formatos conhecidos", async () => {
  const schemaPath = join(assetRoot, "cypress", "support", "api", "schema.js");
  const { validarContraSchema, validarFixtureContraSchema } = await import(
    pathToFileURL(schemaPath)
  );
  const restore = installGlobals({
    cy: {
      fixture: (fixture) =>
        Promise.resolve(
          JSON.parse(read(join(assetRoot, "cypress", "fixtures", fixture))),
        ),
    },
    expect: (actual, label) => ({
      to: {
        equal: (expected) => assert.equal(actual, expected, label),
      },
    }),
  });

  try {
    validarContraSchema(true, { qualquer: "valor" }, "schema booleano");
    validarContraSchema(
      { type: "string", format: "date-time" },
      "2026-07-22T12:00:00Z",
      "data ISO",
    );
    const schemas = filesUnder(join(assetRoot, "cypress", "fixtures", "schemas"));
    assert.ok(schemas.length >= 4, "asset deve demonstrar schemas por recurso");
    for (const path of schemas) {
      const schema = JSON.parse(read(path));
      assert.doesNotMatch(
        JSON.stringify(schema),
        /"additionalProperties":false/,
        `${relativeToAsset(path)} fecha o contrato sem necessidade demonstrada`,
      );
      validarContraSchema(schema, exemploValidoParaSchema(basename(path)), basename(path));
    }
    await validarFixtureContraSchema({
      fixture: "schemas/recurso/recurso.schema.json",
      valor: { id: "recurso-1", nome: "Nome", descricao: "Descrição" },
      nome: "resposta carregada da fixture",
    });
  } finally {
    restore();
  }
});

function exemploValidoParaSchema(name) {
  if (name === "lista.schema.json") {
    return {
      items: [{ id: "recurso-1", nome: "Nome", descricao: "Descrição" }],
    };
  }
  if (name === "erro.schema.json") {
    return { code: "RESOURCE_NOT_FOUND", message: "recurso não encontrado" };
  }
  if (name === "arquivo.schema.json") {
    return { id: "arquivo-1", nome: "arquivo.txt", mediaType: "text/plain" };
  }
  return { id: "recurso-1", nome: "Nome", descricao: "Descrição" };
}

test("client preserva o transporte e helpers executam cleanup real", async () => {
  const beforeCallbacks = [];
  const afterCallbacks = [];
  const requests = [];
  const deleteStatuses = new Map();
  let currentBaseUrl = "http://localhost:3000";

  class FakeChain {
    constructor(value) {
      this.value = value;
    }

    then(callback) {
      const result = callback(this.value);
      if (result instanceof FakeChain) return result;
      return new FakeChain(result === undefined ? this.value : result);
    }

    each(callback) {
      for (const item of this.value) callback(item);
      return this;
    }
  }

  const cy = {
    wrap: (value) => new FakeChain(value),
    request: (options) => {
      requests.push(options);
      if (options.method === "POST" && options.url === "/recursos") {
        const body = typeof options.body === "string" ? JSON.parse(options.body) : options.body;
        return new FakeChain({ status: 201, body: { id: "novo-1", ...body } });
      }
      return new FakeChain({ status: deleteStatuses.get(options.url) ?? 204, body: "" });
    },
  };

  const restore = installGlobals({
    Cypress: {
      Buffer,
      _: { random: () => 123456 },
      config: (name) => (name === "baseUrl" ? currentBaseUrl : undefined),
      env: (name) => {
        if (name === "apiToken") return "token-de-teste";
        if (name === "apiAllowedBaseUrls") return ["http://localhost:3000"];
        return {};
      },
    },
    cy,
    beforeEach: (callback) => beforeCallbacks.push(callback),
    afterEach: (callback) => afterCallbacks.push(callback),
  });

  try {
    const helpersPath = join(
      assetRoot,
      "cypress",
      "e2e",
      "apis",
      "recurso",
      "_support",
      "helpers.js",
    );
    const helpers = await import(pathToFileURL(helpersPath));
    const { RecursoApi } = await import(pathToFileURL(join(dirname(helpersPath), "api.js")));
    helpers.setupHooks();
    assert.equal(beforeCallbacks.length, 1);
    assert.equal(afterCallbacks.length, 1);

    beforeCallbacks[0]();
    helpers.registrarParaLimpeza("r1");
    helpers.registrarParaLimpeza("r1");
    helpers.registrarArquivoParaLimpeza({ recursoId: "r1", arquivoId: "a1" });
    afterCallbacks[0]();

    assert.deepEqual(
      requests.filter(({ method }) => method === "DELETE").map(({ url }) => url),
      ["/recursos/r1/arquivos/a1", "/recursos/r1"],
      "cleanup deve excluir arquivo antes do recurso e deduplicar ids",
    );

    const afterFirstCleanup = requests.length;
    afterCallbacks[0]();
    assert.equal(requests.length, afterFirstCleanup, "fila de cleanup deve ser esvaziada");

    beforeCallbacks[0]();
    helpers.registrarParaLimpeza("r-falha");
    helpers.registrarParaLimpeza("r-ok");
    deleteStatuses.set("/recursos/r-falha", 500);
    assert.throws(() => afterCallbacks[0](), /Cleanup incompleto: recurso r-falha: status 500/);
    assert.ok(
      requests.some(({ url }) => url === "/recursos/r-ok"),
      "cleanup deve continuar tentando os demais recursos após um status inesperado",
    );
    deleteStatuses.set("/recursos/r-falha", 204);
    const callsBeforeRetry = requests.filter(({ url }) => url === "/recursos/r-falha").length;
    beforeCallbacks[0]();
    assert.equal(
      requests.filter(({ url }) => url === "/recursos/r-falha").length,
      callsBeforeRetry + 1,
      "beforeEach deve reconciliar item que permaneceu na fila",
    );

    helpers.registrarParaLimpeza("r-perfil", { token: "token-do-criador" });
    afterCallbacks[0]();
    const cleanupComIdentidade = requests.find(({ url }) => url === "/recursos/r-perfil");
    assert.equal(
      cleanupComIdentidade.headers.Authorization,
      "Bearer token-do-criador",
      "cleanup deve preservar a identidade necessária para excluir a massa",
    );

    beforeCallbacks[0]();
    const creation = helpers.criarRecursoDeTeste({ nome: "massa-controlada" });
    assert.equal(creation.value.id, "novo-1");
    assert.equal(creation.value.payload.nome, "massa-controlada");
    afterCallbacks[0]();
    assert.ok(
      requests.some(({ method, url }) => method === "DELETE" && url === "/recursos/novo-1"),
      "criarRecursoDeTeste deve registrar automaticamente o id para cleanup",
    );

    RecursoApi.atualizar("r-json", null);
    assert.equal(requests.at(-1).body, "null", "body null deve ser JSON válido, não ausência de body");
    RecursoApi.atualizar("r-json", "nome inválido");
    assert.equal(requests.at(-1).body, '"nome inválido"', "string deve ser serializada como JSON escalar");
    RecursoApi.atualizar("r-json", "{malformado", { serializarJson: false });
    assert.equal(requests.at(-1).body, "{malformado", "modo raw deve preservar JSON malformado");

    currentBaseUrl = "https://api.producao.example";
    assert.throws(
      () => RecursoApi.buscarPorId("r1"),
      /Destino de API não autorizado/,
      "client deve bloquear qualquer destino fora da allowlist",
    );
  } finally {
    restore();
  }
});

test("referências tornam a arquitetura-base e os helpers operacionais", () => {
  const patterns = read(patternsReference);
  const organization = read(organizationReference);
  const securitySpec = read(
    join(assetRoot, "cypress", "e2e", "apis", "recurso", "seguranca.cy.js"),
  );
  const helpers = read(
    join(assetRoot, "cypress", "e2e", "apis", "recurso", "_support", "helpers.js"),
  );

  for (const stage of ["Arrange", "Act", "Assert"]) assert.match(patterns, new RegExp(`\\b${stage}\\b`));
  assert.match(patterns, /assets\/cypress-api-base\//);
  assert.match(patterns, /ação principal[\s\S]*visível|mostrando a[\s\S]*operação principal/i);
  assert.match(organization, /_support\/api\.js/);
  assert.match(organization, /_support\/factories\.js/);
  assert.match(organization, /_support\/helpers\.js/);
  assert.match(organization, /_support\/asserts\.js/);
  assert.match(organization, /Criar `helpers\.js` quando houver/i);
  assert.match(organization, /asserts\.js`[^\n]*nunca[^\n]*request/i);
  assert.match(organization, /imports?[^\n]*(?:existe|resolvid)/i);
  assert.match(organization, /Não criar `router-harness\.js`/i);
  assert.match(organization, /Factories constroem|gerar somente entradas/i);
  assert.match(organization, /Não criar `contrato\.js`/i);
  assert.match(organization, /Não criar `perfis\.js`/i);
  assert.match(organization, /arquitetura-base\s+obrigatória/i);
  assert.match(organization, /specs-base são obrigatórios/i);
  assert.match(organization, /Ao\s+omitir um\s+módulo, remover também seus imports, exports e chamadas/i);
  assert.match(patterns, /Todo spec possui cabeçalho curto|Iniciar cada arquivo `\*\.cy\.js`/i);
  assert.match(patterns, /todo `expect` possui mensagem diagnóstica|Mensagens de assertion/i);
  assert.match(securitySpec, /mesmo principal\/tenant/);
  assert.match(securitySpec, /cleanup: \{ token: tokenPreparacao \}/);
  assert.match(helpers, /variar somente nas permissões/);
});

test("motores antigos de cobertura não retornaram", () => {
  const forbiddenFiles = new Set([
    "qa-core.mjs",
    "qa-obligations.mjs",
    "qa-coverage.mjs",
    "qa-report.mjs",
  ]);
  const returned = filesUnder(skillRoot)
    .filter((path) => forbiddenFiles.has(basename(path)))
    .map((path) => relative(skillRoot, path).replaceAll("\\", "/"));
  assert.deepEqual(returned, []);
});
