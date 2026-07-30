import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const SKILL_DIR = path.join(REPOSITORY_ROOT, "skills", "qa-api");
const ASSET_PACKAGE = path.join(SKILL_DIR, "assets", "cypress-api-base", "package.json");
const PREPARAR = path.join(SKILL_DIR, "references", "preparar-projeto.md");
const SKILL_MD = path.join(SKILL_DIR, "SKILL.md");

const PLACEHOLDER = "<CAMINHO-DO-BACKEND>";

function ler(arquivo) {
  return fs.readFileSync(arquivo, "utf8");
}

test("o asset declara os scripts de reindex", () => {
  const pacote = JSON.parse(ler(ASSET_PACKAGE));
  const scripts = pacote.scripts ?? {};

  assert.ok(scripts["qa:reindex:check"], "asset precisa de qa:reindex:check");
  assert.ok(scripts["qa:reindex"], "asset precisa de qa:reindex");

  assert.match(
    scripts["qa:reindex:check"],
    /qa-reindex\.mjs --check$/,
    "o check não leva caminho: qa-reindex recusa --backend junto de --check",
  );
});

test("o script de reindex usa placeholder explícito, nunca um caminho plausível", () => {
  const pacote = JSON.parse(ler(ASSET_PACKAGE));
  const comando = pacote.scripts["qa:reindex"];

  assert.ok(
    comando.includes(PLACEHOLDER),
    `qa:reindex deve trazer ${PLACEHOLDER}: um caminho plausível como ../backend pode existir e ` +
      "indexar o repositório errado, produzindo um grafo válido do projeto errado — falha silenciosa.",
  );
  assert.ok(
    !/--backend\s+\.\.[/\\]/.test(comando),
    "qa:reindex não deve chutar um caminho relativo para o backend",
  );
});

test("preparar-projeto manda preencher o placeholder e ignorar .agents/state", () => {
  const conteudo = ler(PREPARAR);

  assert.ok(conteudo.includes(PLACEHOLDER), "o bloco de scripts precisa mostrar o placeholder");
  assert.match(
    conteudo,
    /Substituir `<CAMINHO-DO-BACKEND>`/,
    "precisa instruir explicitamente a substituição antes do primeiro reindex",
  );
  assert.match(
    conteudo,
    /\.agents\/state\/[^\n]*\.gitignore|\.gitignore[^\n]*\.agents\/state\//,
    "assertStateStoragePolicy reprova se .agents/state/ não estiver ignorado, e o preparo precisa dizer isso",
  );
  assert.match(
    conteudo,
    /Não ignorar `\.agents\/config\/`/,
    "o registro de handlers é fonte de verdade e não pode ser ignorado junto com o estado",
  );
});

test("o SKILL.md usa a forma que funciona antes de existir script npm", () => {
  const conteudo = ler(SKILL_MD);

  assert.match(
    conteudo,
    /node <skill>\/scripts\/qa-reindex\.mjs --check/,
    "a forma direta funciona em qualquer projeto, inclusive antes do preparo",
  );

  const bareForms = conteudo.match(/`qa:reindex(:check)?( --check)?`/g) ?? [];
  assert.deepEqual(
    bareForms,
    [],
    `Forma nua encontrada (${bareForms.join(", ")}): não é npm nem node, e o agente improvisa. ` +
      "Use `npm run qa:reindex...` ou `node <skill>/scripts/qa-reindex.mjs ...`.",
  );
});

// ---------------------------------------------------------------------------
// Preparo verificado
//
// Preparo sem execução é promessa. As verificações abaixo são o que separa
// "configurei" de "está de pé", e cada uma existe por uma falha que já custou
// tempo: binário do Cypress ausente atrás de proxy, Graphify não instalado,
// pasta de relatório desprotegida, FailLens que não instrumenta neste projeto.
// ---------------------------------------------------------------------------

const ASSET_DIR = path.join(SKILL_DIR, "assets", "cypress-api-base");
const COMO_USAR = path.join(REPOSITORY_ROOT, "docs", "skills", "qa-api", "como-usar.md");

test("o preparo confere os pré-requisitos antes de escrever arquivo", () => {
  const conteudo = ler(PREPARAR);

  assert.match(conteudo, /## Pré-requisitos/);
  // Três dos quatro são instalação fora do projeto: descobri-los depois
  // significa parar no meio, com o consumidor pela metade.
  assert.match(conteudo, /`ls \.agents\/skills\/qa-api \.agents\/skills\/graphify`/);
  assert.match(conteudo, /`graphify --version`/);
  assert.match(conteudo, /`git -C <caminho-do-backend> status --porcelain`/);
  // O piso do Node não é enfeite: abaixo de 20.19 o FailLens não carrega um
  // cypress.config.js ESM, que é a forma que o próprio asset entrega.
  assert.match(conteudo, /Node ≥ 20\.19/);
  assert.equal(JSON.parse(ler(path.join(ASSET_DIR, "package.json"))).engines.node, ">=20.19");
  // Requisito ausente é bloqueio declarado, nunca instalação silenciosa.
  assert.match(conteudo, /Não instalar nada sem autorização/);

  // Cada falha tem um endereço diferente. Mandar instalar o Graphify quando o
  // que falta é a skill irmã é instrução circular: sem a pasta sincronizada não
  // existe manifest.json de onde tirar o comando de instalação.
  assert.match(conteudo, /Skill `graphify` ausente\*\* é problema de \*\*sincronização/);
  assert.match(conteudo, /Binário do Graphify ausente/);
  // E backend sem código local não pode congelar o preparo inteiro: bloqueia a
  // criação de testes, não a infraestrutura.
  assert.match(conteudo, /Código do backend indisponível/);
  assert.match(conteudo, /o que fica bloqueado é a \*\*criação de testes\*\*/);
});

test("a checagem do .gitignore é a forma que o Git aceita, não a ingênua", () => {
  const conteudo = ler(PREPARAR);

  // Duas armadilhas reais, as duas encontradas por agentes seguindo a receita ao
  // pé da letra: `-q` recusa mais de um caminho, e padrão terminado em `/` não
  // casa pasta que ainda não existe — exatamente o momento em que a referência
  // manda conferir. A sonda com nome de arquivo dentro da pasta resolve as duas,
  // e é a mesma técnica de caminhoIgnoradoPeloGit no qa-reindex.
  const comando = "git check-ignore reports/.sonda .agents/state/.sonda .env";
  assert.ok(conteudo.includes(comando), "a referência precisa prescrever a forma com sonda");
  assert.ok(
    !/check-ignore -q [^`\n]*\s[^`\n]*`/.test(conteudo),
    "voltou a prescrever -q com mais de um caminho, que o Git recusa",
  );
  // O código de saída é 0 quando qualquer um casa: usá-lo como critério aprova
  // um .gitignore que protege só uma das três coisas.
  assert.match(conteudo, /não o código de saída/);
});

test("a verificação de fumaça prova as ferramentas, e em dois blocos", () => {
  const conteudo = ler(PREPARAR);

  assert.match(conteudo, /## Verificação de fumaça/);
  // O bloco B depende de existir spec: o FailLens executa a suíte, e sem spec o
  // relatório sai vazio — passaria como "funcionou" sem ter capturado nada.
  assert.match(conteudo, /### Bloco A — com o projeto ainda sem suíte/);
  assert.match(conteudo, /### Bloco B — depois do primeiro recurso implementado/);

  for (const comando of [
    "npx cypress verify",
    "git check-ignore reports/.sonda .agents/state/.sonda .env",
    "qa-reindex.mjs --backend <caminho-confirmado>",
    "qa-cobertura.mjs cypress/e2e/apis",
    'qa-replay.mjs run --spec "<um spec>"',
  ]) {
    assert.ok(conteudo.includes(comando), `verificação ausente: ${comando}`);
  }

  // A IA não sobe o servidor local: ele fica em primeiro plano e trava a sessão.
  assert.match(conteudo, /\*\*Sem `--open`\.\*\*/);
  // E o critério do FailLens não pode ser "o arquivo existe": o run gera
  // index.html mesmo sem nenhum spec casar.
  assert.match(conteudo, /pelo\s+menos uma request capturada/);
  // Verificação impedida é bloqueio declarado, não linha omitida.
  assert.match(conteudo, /vira \*\*bloqueada com o motivo\*\*/);
  assert.match(conteudo, /Não criar spec de exemplo para o Bloco B passar/);
});

test("pedido de preparo já autoriza instalar as dependências declaradas", () => {
  const conteudo = ler(PREPARAR);

  // Sem node_modules não há binário de Cypress, ESLint nem Prettier: a fumaça não
  // roda e o consumidor recebe um projeto que não executa nada. Dois agentes cegos
  // leram "somente quando o pedido autorizar" como "não autorizado" e entregaram
  // o preparo pela metade — a ambiguidade custava o resultado inteiro.
  assert.match(conteudo, /\*\*Instalar as dependências declaradas quando o pedido for preparar o projeto\.\*\*/);
  assert.match(conteudo, /Não\s+pedir autorização de novo para o que o pedido já pediu/);

  // O contrário também precisa estar dito: a autorização não é um cheque em branco.
  assert.match(conteudo, /trocar a versão\*\* de biblioteca que o consumidor/);
  assert.match(conteudo, /fora da tabela de Bibliotecas/);
  assert.match(conteudo, /\*\*mudar de gerenciador\*\*/);
});

test("o .env tem quem o carregue, e a prova é pelo script do projeto", () => {
  const conteudo = ler(PREPARAR);

  // Dois agentes cegos, a mesma referência, projetos opostos: um pôs
  // `node --env-file=.env` nos scripts, o outro criou o .env e não ligou
  // ninguém nele. No segundo, `npm run test:api` falha em 45 de 51 testes com
  // "Token de API ausente" — e passou no relatório porque o agente tinha as
  // variáveis exportadas na própria sessão.
  assert.match(conteudo, /\*\*Criar o `\.env` não basta: alguém precisa carregá-lo\.\*\*/);
  assert.match(conteudo, /O padrão é `node --env-file=\.env`/);
  // dotenv é dependência fora da tabela: só quando o consumidor já tem.
  assert.match(conteudo, /Só usar\s+`dotenv` quando o consumidor já o tiver/);
  assert.match(conteudo, /ela vive \*\*nos scripts do\n`package\.json`\*\*/);

  // E a fumaça precisa exercitar o comando que o QA vai usar, não um avulso.
  assert.match(conteudo, /\*\*pelo script do projeto, em terminal limpo\*\*/);
  assert.match(conteudo, /parece defeito de código e é\ndefeito de preparo/);
});

test("o fechamento tem forma fixa e entrega o que é do QA", () => {
  const conteudo = ler(PREPARAR);
  const fechamento = conteudo.slice(conteudo.indexOf("## Fechamento do preparo"));

  // Texto livre muda a cada execução e torna dois preparos incomparáveis.
  assert.match(fechamento, /\| Verificação\s+\| Comando\s+\| Resultado\s+\|/);
  assert.match(fechamento, /BLOQUEADO/);

  // Projeto "preparado" que não consegue autenticar parece pronto e não é.
  assert.match(fechamento, /CYPRESS_apiToken/);
  assert.match(fechamento, /primeira chamada autenticada/);
});

test("pasta vazia e falha do Graphify não ficam a critério de quem executa", () => {
  const conteudo = ler(PREPARAR);

  // Dois agentes cegos divergiram aqui: um criou as pastas vazias, outro não.
  // Ambas as leituras eram defensáveis — por isso a referência precisa escolher.
  assert.match(conteudo, /aparecem na árvore como \*\*destino\*\*, não como\npasta a criar vazia/);

  // E quando o Graphify roda e falha, isolar antes de acusar: o mesmo erro fora
  // do wrapper aponta o binário; erro só pelo wrapper aponta o qa-reindex.
  assert.match(conteudo, /graphify extract <backend> --code-only --out <pasta temporária>/);
});

test("formatador e linter não alcançam a skill sincronizada", () => {
  // Achado de teste cego, confirmado num consumidor real: `prettier . --write`
  // reescreveria 60 arquivos dentro de .agents/skills/qa-api/ — a cópia cujo
  // hash o sincronizador confere. O consumidor quebraria a própria atualização
  // rodando o script de formatação que a skill mandou criar.
  const prettierIgnore = ler(path.join(ASSET_DIR, ".prettierignore"));
  assert.match(prettierIgnore, /^\.agents\/skills\/$/m);
  assert.match(prettierIgnore, /^\.agents\/state\/$/m);

  const eslintConfig = ler(path.join(ASSET_DIR, "eslint.config.js"));
  const bloco = eslintConfig.slice(eslintConfig.indexOf("ignores"), eslintConfig.indexOf("js.configs"));
  assert.ok(bloco.includes('".agents/skills/"'), "o ESLint ainda varre a skill");
  assert.ok(bloco.includes('".agents/state/"'), "o ESLint ainda varre o estado derivado");

  // Ter só um dos dois deixa o outro flanco aberto, e a referência diz isso.
  const conteudo = ler(PREPARAR);
  assert.match(conteudo, /o projeto que só tem um dos dois continua\s+exposto pelo outro/);
});

test("o manual humano ensina a sequência de prompts, não só o resultado esperado", () => {
  const doc = ler(COMO_USAR);

  // O doc começava em "criar testes", presumindo projeto pronto — e o QA que
  // chega num projeto vazio não tinha por onde começar.
  assert.match(doc, /Use \$qa-api para preparar este projeto para automação de API do backend/);
  assert.match(doc, /Use \$qa-api para implementar os testes de API do recurso/);

  // As duas informações que travam o trabalho quando faltam. Sem elas o preparo
  // para no meio e o QA descobre uma por vez, cada uma como um erro.
  assert.match(doc, /Caminho \*\*local\*\* do backend/);
  assert.match(doc, /Ambiente autorizado/);

  // Credencial NÃO é uma delas: token no prompt vai parar no histórico da
  // sessão, e a própria skill proíbe gravá-lo em código, fixture ou relatório.
  // O modelo de prompt não pode pedir o valor — quem preenche o .env é o QA.
  assert.match(doc, /\*\*Credencial não vai no prompt\.\*\*/);
  const blocosDePrompt = doc.match(/```text[\s\S]*?```/g) ?? [];
  for (const bloco of blocosDePrompt) {
    assert.ok(
      !/token .*<valor>|token de teste é/i.test(bloco),
      `modelo de prompt pedindo credencial:\n${bloco}`,
    );
  }

  // E o critério de leitura do fechamento: tabela com BLOQUEADO é "não pronto".
  assert.match(doc, /Qualquer `BLOQUEADO` significa \*\*não pronto\*\*/);
  // Escopo: pedir a API inteira de uma vez rende plano grande e execução rasa.
  assert.match(doc, /\*\*Peça um recurso por vez\.\*\*/);
});

test("o asset entrega o que a referência promete", () => {
  const scripts = JSON.parse(ler(path.join(ASSET_DIR, "package.json"))).scripts ?? {};
  const conteudo = ler(PREPARAR);

  // Referência que anuncia atalho inexistente no asset é a forma mais barata de
  // perder a confiança de quem segue o preparo à risca.
  for (const script of ["qa:cobertura", "qa:faillens", "qa:faillens:open"]) {
    assert.ok(scripts[script], `asset sem o script ${script}`);
    assert.ok(conteudo.includes(`"${script}"`), `a referência não oferece ${script}`);
  }

  const ignore = ler(path.join(ASSET_DIR, ".gitignore"));
  // reports/ guarda payload real, inclusive o corpo do login. Sem esta linha o
  // scaffold dispara o próprio aviso do FailLens na primeira execução.
  assert.match(ignore, /^reports\/$/m);
  assert.match(ignore, /^\.env$/m);
  assert.match(ignore, /^!\.env\.example$/m);

  // O exemplo é versionado justamente por não ter valor nenhum.
  const exemplo = ler(path.join(ASSET_DIR, ".env.example"));
  assert.match(exemplo, /^API_BASE_URL=$/m);
  assert.match(exemplo, /^CYPRESS_apiToken=$/m);
  const preenchidas = exemplo
    .split("\n")
    .filter((linha) => !linha.startsWith("#") && /=.+/.test(linha));
  assert.deepEqual(preenchidas, [], `o .env.example veio com valor: ${preenchidas.join(", ")}`);
});
