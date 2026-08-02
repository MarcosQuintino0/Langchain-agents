import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import YAML from "yaml";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = resolve(repoRoot, "skills", "qa-api");
const read = (path) => readFileSync(join(skillRoot, path), "utf8");

function filesUnder(directory) {
  const root = join(skillRoot, directory);
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory()
      ? filesUnder(relative(skillRoot, path))
      : [relative(skillRoot, path).replaceAll("\\", "/")];
  });
}

test("SKILL.md mantém metadata mínima e roteia as referências diretamente", () => {
  const content = read("SKILL.md");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  assert.ok(match, "frontmatter YAML ausente");
  const frontmatter = YAML.parse(match[1]);

  assert.deepEqual(Object.keys(frontmatter).sort(), ["description", "name"]);
  assert.equal(frontmatter.name, "qa-api");
  assert.match(frontmatter.description, /Cypress/);
  assert.match(frontmatter.description, /Graphify/);
  assert.match(frontmatter.description, /regressão integrada/);
  assert.match(frontmatter.description, /qa-api-fuzz/);
  assert.ok(content.split(/\r?\n/).length < 500, "SKILL.md excede 500 linhas");
  assert.match(content, /\.agents\/context\/qa-api\.md/);

  const references = filesUnder("references").filter((path) => path.endsWith(".md")).sort();
  assert.deepEqual(references, [
    "references/analisar-execucao.md",
    "references/auditar-cobertura.md",
    "references/catalogo-de-testes.md",
    "references/criar-testes.md",
    "references/descobrir-backend.md",
    "references/organizar-codigo.md",
    "references/padroes-de-codigo-cypress.md",
    "references/preparar-projeto.md",
    "references/reproduzir-falha.md",
    "references/revisar-testes.md",
    "references/seguranca-e-dados.md",
    "references/validar-respostas.md",
  ]);

  for (const path of references) {
    assert.match(
      content,
      new RegExp(path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
      `${path} não é ligado diretamente`,
    );
    const reference = read(path);
    if (reference.split(/\r?\n/).length > 100) {
      assert.match(reference, /^## Sumário$/m, `${path} precisa de sumário`);
    }
  }
});

test("catálogo em português preserva doze áreas e critérios explícitos", () => {
  const catalog = read("references/catalogo-de-testes.md");
  const sections = catalog.match(/^## \d+\. .+$/gm) ?? [];
  assert.equal(sections.length, 12);

  for (const title of [
    "Fluxo principal e resposta",
    "Ausência, nulidade e campos opcionais",
    "Tipo, formato e valores permitidos",
    "Limites",
    "Entrada e transporte inválidos",
    "Recurso ou relacionamento inexistente",
    "Regras de negócio e transições",
    "Autenticação, autorização e isolamento",
    "Campos controlados pelo servidor",
    "Listagem, filtros, ordenação e paginação",
    "Repetição, idempotência e concorrência funcional",
    "Upload e download",
  ]) {
    assert.ok(sections.some((section) => section.includes(title)), `categoria ausente: ${title}`);
  }

  assert.match(catalog, /Aplicar este catálogo inteiro a cada endpoint/);
  for (const id of Array.from({ length: 12 }, (_, index) => `CAT-${String(index + 1).padStart(2, "0")}`)) {
    assert.match(catalog, new RegExp(`\\b${id}\\b`), `identificador ausente: ${id}`);
  }
  assert.match(catalog, /Ausência e `null` não são equivalentes/);
  assert.match(catalog, /não considerar a categoria coberta por uma verificação genérica/);
  assert.match(catalog, /ausência de criação ou alteração parcial/);

  const cat05 = catalog.match(/## 5\.[\s\S]*?(?=\n## 6\.)/)?.[0] ?? "";
  const cat07 = catalog.match(/## 7\.[\s\S]*?(?=\n## 8\.)/)?.[0] ?? "";
  const cat09 = catalog.match(/## 9\.[\s\S]*?(?=\n## 10\.)/)?.[0] ?? "";
  const cat11 = catalog.match(/## 11\.[\s\S]*?(?=\n## 12\.)/)?.[0] ?? "";
  assert.match(cat05, /campo extra ou desconhecido/);
  assert.doesNotMatch(cat09, /campo desconhecido/);
  assert.match(cat07, /tentativa do cliente[\s\S]*`CAT-09`/);
  assert.doesNotMatch(cat11, /quando a mesma ação pode ser repetida/i);
  assert.match(cat11, /mutação repetida possui efeito observável/);
  assert.match(catalog, /body ausente, `null`, escalar/);
  assert.match(catalog, /identidade diferencial/);
  assert.match(catalog, /não prova sozinho que a rota exige `read` em vez de `write`/);
  assert.match(catalog, /massa não contiver todos os estados aplicáveis/);
});

test("oráculos e descoberta rejeitam cobertura superficial", () => {
  const skill = read("SKILL.md");
  const discovery = read("references/descobrir-backend.md");
  const oracles = read("references/validar-respostas.md");

  assert.match(skill, /Inventariar todos os endpoints do escopo antes de escrever testes/);
  assert.match(skill, /Não considerar uma categoria coberta quando houver apenas status flexível/);
  assert.match(discovery, /continuar pela leitura direta do backend/);
  assert.match(discovery, /Não parar no controller/);
  // Graphify obrigatório por padrão: check primeiro, gerar se preciso, fallback registrado,
  // e o mapa localiza mas não substitui a leitura do backend.
  assert.match(discovery, /Usar o Graphify \(obrigatório por padrão\)/);
  assert.match(discovery, /qa:reindex:check/);
  assert.match(discovery, /estreita a leitura, não a substitui/);
  assert.match(discovery, /fallback registrado, não a norma/);
  assert.match(skill, /Graphify \(obrigatório por padrão\)/);
  assert.match(oracles, /Status de sucesso não comprova persistência/);
  assert.match(oracles, /não encerra fluxo positivo/);
  assert.match(oracles, /Qual defeito este teste detecta/);
  assert.match(oracles, /preservar o validador equivalente[\s\S]+preferir `ajv`/i);
  assert.match(oracles, /`ajv-formats` somente quando o schema declarar formatos/i);
  assert.match(oracles, /schema não substitui comparação entre entrada e resposta/i);
  assert.match(oracles, /additionalProperties: false/);
  for (const field of [
    "Comportamento esperado",
    "Fonte",
    "Defeito detectado",
    "Prova da resposta",
    "Prova do estado",
    "Identidade da ação",
    "Identidade da verificação",
  ]) {
    assert.match(oracles, new RegExp(field), `gate semântico sem ${field}`);
  }
  assert.match(oracles, /controle positivo/i);
  assert.match(oracles, /pelo menos dois valores/i);
  assert.match(oracles, /não transformar a ausência de uma regra/i);
});

test("fase 2.1.1 torna layout, matriz compacta e gate estrutural verificáveis", () => {
  const skill = read("SKILL.md");
  const organization = read("references/organizar-codigo.md");
  const creation = read("references/criar-testes.md");
  const review = read("references/revisar-testes.md");
  const corpus = `${skill}\n${organization}\n${creation}\n${review}`;

  for (const spec of ["crud.cy.js", "validacoes.cy.js", "seguranca.cy.js"]) {
    assert.match(corpus, new RegExp(spec.replace(".", "\\.")), `spec-base ausente: ${spec}`);
  }
  for (const operation of [
    "criacao.cy.js",
    "listagem.cy.js",
    "consultas.cy.js",
    "atualizacao.cy.js",
    "atribuicao.cy.js",
    "respostas.cy.js",
    "cancelamento.cy.js",
  ]) {
    assert.match(corpus, new RegExp(operation.replace(".", "\\.")), `proibição ausente: ${operation}`);
  }
  assert.match(organization, /support global não importa specs nem módulos específicos de recurso/i);
  assert.match(organization, /não contêm assertions/i);
  assert.match(creation, /Montar a matriz compacta/);
  assert.match(creation, /qa-cobertura\.mjs/);
  assert.match(corpus, /validar-suite-gerada\.mjs/);
  assert.match(review, /expectativa sem fonte/i);
});

test("preparo reutiliza bibliotecas do consumidor e mantém instalações sob autorização", () => {
  const preparation = read("references/preparar-projeto.md");

  for (const dependency of [
    "ajv",
    "ajv-formats",
    "@faker-js/faker",
    "prettier",
    "eslint",
    "eslint-plugin-cypress",
    "@eslint/js",
    "globals",
  ]) {
    assert.match(preparation, new RegExp(dependency.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(preparation, /Não adicionar wrapper de AJV/);
  assert.match(preparation, /não estiver autorizada/i);
  assert.match(preparation, /Faker não deve controlar partições e fronteiras/);
  for (const script of ["cy:open", "cy:run", "test:api", "lint:fix", "format:check", "qa:check"]) {
    assert.match(preparation, new RegExp(script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.match(preparation, /mesclar sem remover scripts ou dependências existentes/i);
  assert.match(preparation, /Proibir `cy\.request` fora/i);
});

test("contrato exige API integrada, separa evidência e execução e rejeita backend falso", () => {
  const skill = read("SKILL.md");
  const creation = read("references/criar-testes.md");
  const corpus = `${skill}\n${creation}`;

  assert.match(corpus, /endpoint × categoria × subcaso\/alvo/);
  assert.match(creation, /camada-alvo é a API integrada por HTTP/);
  assert.match(creation, /API integrada/);
  assert.doesNotMatch(creation, /`componente com doubles`/);
  assert.match(creation, /não criar uma API falsa/i);
  assert.match(creation, /Não usar factories para simular persistência/i);
  assert.match(creation, /não criar `perfis\.js`, `router-harness\.js`, `services\.js`/i);
  assert.match(creation, /título exato e resolvido do `it`/);
  assert.match(creation, /Estados de cobertura permitidos:[\s\S]+Não combinar\s+estados/);
  assert.match(creation, /Registrar cobertura e execução separadamente/);
  assert.match(creation, /Reservar `bloqueada` para fonte ou dependência objetivamente indisponível/);
  assert.match(creation, /`falhou por produto` significa que ação e oráculo daquela linha foram alcançados/);
  assert.match(creation, /posteriores como\s+`inconclusiva`/);
  assert.match(creation, /Não inferir cobertura por palavra/);
  assert.match(creation, /só fica aprovada com execução real/);
  assert.match(creation, /não julga a força do oráculo/);
  assert.match(skill, /Não gerar router harness, serviço em memória, repositório falso/);
  assert.match(skill, /Não substituir a API indisponível por uma API falsa/);
  assert.match(skill, /comentários intencionais `\/\/ Arrange:`, `\/\/ Act:` e `\/\/ Assert:`/);
  assert.match(skill, /cobertura implementada completa/);
  assert.match(skill, /cobertura exercitada completa/);
  assert.match(skill, /suíte aprovada/);
});

test("estrutura da fase 2.1 exclui o motor v3, evals e documentação interna", () => {
  for (const path of ["evals", "README.md", "tests"]) {
    assert.equal(existsSync(join(skillRoot, path)), false, `${path} não deve existir na fase 2.1`);
  }

  assert.deepEqual(filesUnder("scripts").sort(), [
    "scripts/cobertura/campos/index.mjs",
    "scripts/cobertura/campos/reconciliar.mjs",
    "scripts/cobertura/campos/regras.mjs",
    "scripts/cobertura/campos/schema.mjs",
    "scripts/cobertura/catalogo.mjs",
    "scripts/cobertura/codigo.mjs",
    "scripts/cobertura/comum.mjs",
    "scripts/cobertura/dinamicos.mjs",
    "scripts/cobertura/estrutura.mjs",
    "scripts/cobertura/execucao.mjs",
    "scripts/cobertura/handlers.mjs",
    "scripts/cobertura/html.mjs",
    "scripts/cobertura/integridade.mjs",
    "scripts/cobertura/manifesto.mjs",
    "scripts/cobertura/matriz.mjs",
    "scripts/cobertura/tags.mjs",
    "scripts/qa-cobertura.mjs",
    "scripts/qa-reindex.mjs",
    "scripts/qa-replay.mjs",
    "scripts/validar-suite-gerada.mjs",
  ]);
  assert.deepEqual(filesUnder("tools"), ["tools/qa-reindex.mjs"]);

  const operationalCorpus = ["SKILL.md", ...filesUnder("references")]
    .map((path) => read(path))
    .join("\n");
  for (const stale of [
    /qa-api\.coverage\.json/,
    /qa-check/,
    /derivationRule/,
    /evaluationPoints/,
    /obligationIds/,
    /@cenario/,
  ]) {
    assert.doesNotMatch(operationalCorpus, stale);
  }
});

test("o pacote do FailLens chega inteiro na distribuição", () => {
  // Guarda grosseira de propósito: uma lista fechada dos 35 arquivos viraria
  // churn a cada toque no pacote. O que precisa ser pego aqui é a cópia
  // truncada ou parcial, que hoje passaria no CI sem nenhuma asserção.
  const arquivos = filesUnder("faillens");
  assert.ok(
    arquivos.length >= 30,
    `faillens/ veio com ${arquivos.length} arquivos — cópia parcial?`,
  );

  for (const caminho of [
    "faillens/bin/faillens.js",
    "faillens/package.json",
    "faillens/LICENSE",
    "faillens/README.md",
    "faillens/dist/templates/clientScript.js",
    "faillens/dist/templates/styles.js",
    "faillens/dist/templates/reportTemplate.js",
  ]) {
    assert.ok(arquivos.includes(caminho), `faltando na distribuição: ${caminho}`);
  }

  // O fork é MIT e foi remontado a partir de faixas de linha de um build
  // específico. Sem esse registro no README, refazê-lo vira adivinhação.
  const readme = read("faillens/README.md");
  assert.match(readme, /Proveniência/);
  assert.match(readme, /faillens 0\.1\.0|versão \*\*0\.1\.0\*\*/i);
  assert.match(read("faillens/LICENSE"), /MIT License/);
});

test("metadata da interface representa a fase 2.1", () => {
  const metadata = YAML.parse(read("agents/openai.yaml"));
  assert.equal(metadata.interface.display_name, "QA API");
  assert.match(metadata.interface.short_description, /oráculos fortes/i);
  assert.match(metadata.interface.short_description, /rastreáveis/i);
  assert.match(metadata.interface.default_prompt, /^Use \$qa-api /);
  assert.match(metadata.interface.default_prompt, /todos os endpoints/i);
  assert.match(metadata.interface.default_prompt, /gate estrutural/i);
});
