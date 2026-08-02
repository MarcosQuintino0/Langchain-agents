# Preparar o projeto

Usar esta referência quando for necessário instalar, configurar ou adaptar Cypress para testes de API.

## Sumário

- Pré-requisitos
- Procedimento
- Preparação completa quando não houver base
- Bibliotecas
- ESLint e Prettier
- Verificação de fumaça
- Fechamento do preparo
- Guardas mínimos

## Pré-requisitos

Conferir **antes de escrever qualquer arquivo**. Três dos quatro são instalação fora do projeto
consumidor; descobri-los depois significa parar no meio, com o projeto pela metade.

| Verificar | Comando | Por que |
| --- | --- | --- |
| Skill e dependência sincronizadas | `ls .agents/skills/qa-api .agents/skills/graphify` | sem o `manifest.json` do Graphify o `qa-reindex` para no primeiro uso, e o fluxo obrigatório começa por ele |
| Node ≥ 20.19 | `node -v` | o `cypress.config.js` do asset é ESM e o FailLens carrega o config do projeto com `require()`; abaixo dessa versão o `qa-replay` quebra num projeto criado pela própria skill |
| Graphify instalado na versão do manifesto | `graphify --version` | o `qa-reindex` **nunca instala dependência**; sem o binário não há mapa do backend |
| Backend acessível e com árvore Git limpa | `git -C <caminho-do-backend> status --porcelain` | o reindex reprova árvore suja, e sem o código local não há como inventariar endpoint, campo ou regra |

Requisito que falhar vira bloqueio declarado: informar o que falta e seguir no que não depender
dele. Não instalar nada sem autorização e não substituir o caminho do backend por um palpite.

Cada falha tem um endereço diferente, e trocá-los faz o QA perseguir a solução errada:

- **Skill `graphify` ausente** é problema de **sincronização**, não de instalação: a pasta vem do
  sincronizador de skills, e o pedido é cadastrar a dependência para o consumidor. Sem ela não
  existe `manifest.json`, e portanto não há de onde tirar o comando do passo seguinte.
- **Binário do Graphify ausente**, com a skill presente: o comando exato de instalação está no
  `install` do `manifest.json` da skill irmã, junto da versão exigida.
- **Código do backend indisponível** (só existe a URL do ambiente): o preparo da infraestrutura
  continua válido e deve ser concluído; o que fica bloqueado é a **criação de testes**, que
  depende de inventariar endpoint, campo e regra a partir do código. Dizer isso explicitamente no
  fechamento, em vez de parar o preparo inteiro.

## Procedimento

1. Confirmar os pré-requisitos acima e identificar a raiz do consumidor, o gerenciador pelo
   lockfile, a versão do Node, o tipo de módulos, os comandos existentes e a versão do Cypress.
2. Ler `package.json`, configuração Cypress, support files, ESLint, Prettier, convenções de specs,
   aliases e variáveis de ambiente antes de alterar qualquer base.
3. Reutilizar a infraestrutura existente. Não substituir configuração funcional nem migrar
   ESLint, Cypress, CommonJS/ESM ou gerenciador de pacotes apenas para reproduzir o asset.
4. Confirmar base URL, prefixo real da API e ambiente de teste permitido. Configurar allowlist
   explícita; não confiar somente em o host parecer não produtivo.
5. Definir como obter credenciais, perfis, massa e dependências sem gravar segredos.
6. Se não houver base coerente, adaptar `assets/cypress-api-base/`: mesclar `package.json`, copiar
   apenas configurações ausentes e usar os specs-base aplicáveis. Nunca sobrescrever o projeto
   consumidor com o asset inteiro.
7. **Instalar as dependências declaradas quando o pedido for preparar o projeto.** Instalar é o
   objeto desse pedido: sem `node_modules` não há binário de Cypress, ESLint nem Prettier, a
   verificação de fumaça não roda e o consumidor recebe um projeto que não executa nada. Não
   pedir autorização de novo para o que o pedido já pediu. Continuam exigindo autorização
   explícita, inclusive dentro de um preparo: **trocar a versão** de biblioteca que o consumidor
   já usa, acrescentar dependência **fora da tabela de Bibliotecas** e **mudar de gerenciador**.
   Quando a instalação falhar ou não estiver autorizada, informar o comando exato, registrar como
   bloqueio e continuar no que não depender dele.
8. Garantir `.agents/state/`, `reports/` e o arquivo de variáveis locais no `.gitignore` do
   consumidor **antes do primeiro reindex**. O grafo é derivado e regenerável, e o `qa-reindex`
   reprova de saída enquanto o diretório não estiver ignorado (`.agents/state/ não está ignorado
   pelo Git`). O `reports/` guarda o relatório do replay, que registra **payloads reais —
   inclusive o corpo do login, com credencial em texto claro**, porque é isso que torna o replay
   fiel; um `git add .` distraído põe senha no histórico para sempre. O `.env` (ou equivalente)
   carrega token e senha do ambiente de teste, e `.env.example` fica versionado no lugar dele,
   com os nomes das variáveis e nenhum valor — é a única resposta durável à pergunta "de onde vem
   o token?". O `qa-replay run` avisa quando encontra as pastas desprotegidas.
   Não ignorar `.agents/config/` junto: o registro de handlers é fonte de verdade e precisa ser
   versionado.
   Conferir pelo próprio Git, que interpreta negação e configuração global sem erro:
   `git check-ignore reports/.sonda .agents/state/.sonda .env`. **Aprovado é a saída listar os
   três caminhos**, não o código de saída — ele é 0 quando *qualquer* um casa. Duas armadilhas
   justificam essa forma exata: `-q` só aceita um caminho por vez (`fatal: --quiet is only valid
   with a single pathname`), e padrão terminado em `/` não casa uma pasta que ainda não existe no
   disco — por isso a sonda com um nome de arquivo dentro dela, a mesma técnica que o
   `qa-reindex` usa.
9. Consultar [organizar-codigo.md](organizar-codigo.md) e
   [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md). Adaptar completamente rotas,
   campos, schemas, perfis, transporte e cleanup antes de escrever a suíte.
10. Executar formatação, lint e `scripts/validar-suite-gerada.mjs` sobre cada diretório de recurso
    criado pela arquitetura-base; corrigir os erros antes do Cypress.

## Preparação completa quando não houver base

Criar ou adaptar somente o que estiver ausente:

```text
package.json
cypress.config.js
eslint.config.js ou .eslintrc existente
.prettierrc.json
.prettierignore
.gitignore
.env.example
cypress/
|-- support/
|   |-- e2e.js
|   `-- api/
|       |-- config.js
|       |-- auth.js
|       |-- client.js
|       |-- rotas.js
|       |-- schema.js
|       `-- asserts.base.js
|-- fixtures/schemas/
`-- e2e/apis/
```

`cypress/e2e/apis/` e `cypress/fixtures/schemas/` aparecem na árvore como **destino**, não como
pasta a criar vazia: o Git não versiona diretório sem arquivo, e criá-lo agora só produz diferença
entre duas execuções do mesmo preparo. Eles nascem com o primeiro recurso real.

Os módulos de `support/api/` do asset são genéricos e podem ser copiados quase como estão — menos
`rotas.js`, que traz caminhos ilustrativos (`/recursos/...`). Ele é o único do conjunto que
**precisa** sair vazio ou já adaptado às rotas confirmadas: deixar `/recursos` no consumidor é
contrato inventado dormindo no projeto.

No `package.json`, mesclar sem remover scripts ou dependências existentes. Quando os nomes não
colidirem, oferecer estes scripts:

```json
{
  "cy:open": "cypress open --e2e",
  "cy:run": "cypress run",
  "test:api": "cypress run --spec \"cypress/e2e/apis/**/*.cy.js\"",
  "lint": "eslint .",
  "lint:fix": "eslint . --fix",
  "format": "prettier . --write",
  "format:check": "prettier . --check",
  "qa:check": "npm run format:check && npm run lint && npm run test:api",
  "qa:reindex:check": "node .agents/skills/qa-api/scripts/qa-reindex.mjs --check",
  "qa:reindex": "node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend <CAMINHO-DO-BACKEND>",
  "qa:cobertura": "node .agents/skills/qa-api/scripts/qa-cobertura.mjs cypress/e2e/apis",
  "qa:faillens": "node .agents/skills/qa-api/scripts/qa-replay.mjs run --open",
  "qa:faillens:open": "node .agents/skills/qa-api/scripts/qa-replay.mjs open"
}
```

O `.env.example` declara os nomes que o `support/api/config.js` espera. **Nenhuma credencial
entra nele**; URL de ambiente confirmado pode entrar como valor, token e senha nunca. O Cypress lê
variáveis prefixadas com `CYPRESS_` direto para `Cypress.env`, então o exemplo do asset é o ponto
de partida:

```text
API_BASE_URL=
API_ALLOWED_BASE_URLS=
CYPRESS_apiToken=
```

**Criar o `.env` não basta: alguém precisa carregá-lo.** O padrão é `node --env-file=.env`, nativo
desde o Node 20.6 e já garantido pelo piso dos pré-requisitos — sem dependência nova. Só usar
`dotenv` quando o consumidor já o tiver; acrescentá-lo é dependência fora da tabela de
Bibliotecas e pede autorização. Seja qual for a escolha, ela vive **nos scripts do
`package.json`**, não na sessão de quem preparou:

```json
"test:api": "node --env-file=.env node_modules/cypress/bin/cypress run --spec \"cypress/e2e/apis/**/*.cy.js\""
```

Suíte que só passa porque quem executou tinha as variáveis exportadas no próprio terminal é suíte
que falha para todo mundo depois — e falha com `Token de API ausente`, que parece defeito de
código e não de preparo.

Adaptar o encadeamento de `qa:check` ao gerenciador do consumidor. Não presumir que `npm` seja usado
quando houver lockfile de pnpm ou Yarn.

**Substituir `<CAMINHO-DO-BACKEND>` pelo caminho confirmado antes do primeiro reindex.** Não inventar
o caminho nem deixar um valor plausível como `../backend`: um caminho errado que existe indexa o
repositório errado e produz um grafo válido do projeto errado — falha silenciosa, pior que a
ausência do script. Com o placeholder intacto, o erro se explica sozinho
(`Backend não encontrado: <CAMINHO-DO-BACKEND>.`). O `qa:reindex:check` não leva caminho: ele usa o
backend registrado no lock, e recusa `--backend`.

Quando o consumidor indexar mais de um backend, criar um script por alvo em vez de reaproveitar o
mesmo nome, mantendo `qa:reindex` e `qa:reindex:check` como atalhos para o alvo principal.

## Bibliotecas

Examinar primeiro o `package.json`, o lockfile e a configuração existentes. Não substituir uma
biblioteca equivalente nem migrar ESLint ou Cypress apenas para reproduzir o asset.

| Biblioteca | Uso | Regra |
| --- | --- | --- |
| `cypress` | executar requests e specs | reutilizar a versão do consumidor |
| `ajv` | validar JSON Schema de respostas | preferir quando houver contrato JSON confirmado |
| `ajv-formats` | validar `date-time`, `email`, `uuid`, URI e outros formatos | usar junto com AJV quando os schemas declararem esses formatos |
| `@faker-js/faker` | gerar valores únicos ou massas legíveis | opcional; não usar para decidir expectativa, limite ou resultado |
| `prettier` | formatar os arquivos alterados | preservar a configuração existente |
| `eslint` e `eslint-plugin-cypress` | detectar problemas JavaScript e Cypress | preservar a configuração existente |
| `@eslint/js` e `globals` | apoiar configuração flat do ESLint | usar somente quando o consumidor já adotar esse formato |

Não adicionar wrapper de AJV, Axios, Lodash, biblioteca de UUID ou outra dependência quando o
Cypress, o JavaScript nativo ou as bibliotecas existentes resolverem a necessidade com clareza.
Se a instalação de `ajv` não estiver autorizada, preparar os schemas e informar o comando
necessário, sem fingir que a validação foi executada. Incluir `ajv-formats` nesse comando somente
quando os schemas declararem formatos que exijam o pacote.

Faker não deve controlar partições e fronteiras. Para testar 100 caracteres, construir exatamente
100 caracteres; para unicidade, usar um sufixo controlado ou Faker sem permitir que a aleatoriedade
mude o oráculo.

## ESLint e Prettier

- **Excluir `.agents/skills/` e `.agents/state/` do alcance dos dois.** A skill sincronizada não é
  código do consumidor: lintá-la produz dezenas de avisos sobre arquivos que ninguém ali pode
  corrigir, e um `prettier . --write` distraído reformata a cópia inteira — que o sincronizador
  confere por hash e passa a acusar como adulterada na atualização seguinte. Vale para o
  `.prettierignore` **e** para os `ignores` do ESLint; o projeto que só tem um dos dois continua
  exposto pelo outro.
- Preservar a configuração existente e acrescentar somente lacunas compatíveis.
- Se não houver ESLint, usar a configuração mínima do asset e mantê-la no formato suportado pela
  versão instalada.
- Proibir `it.only`, `describe.only` e `context.only`.
- Proibir `cy.request` fora de `cypress/support/api/client.js`.
- Proibir assertions em `_support/api.js`, `factories.js` e `helpers.js`.
- Não criar regras estilísticas que conflitem com Prettier.
- Formatar somente arquivos criados ou alterados; não reformatar o projeto inteiro sem necessidade.

## Verificação de fumaça

Preparo sem execução é promessa. Estas verificações são baratas e provam que as ferramentas estão
de pé antes de alguém depender delas no meio de uma investigação.

Elas vêm em dois blocos porque **metade não pode rodar antes de existir o primeiro spec**: o
FailLens executa a suíte, e sem spec o Cypress sai com erro e o relatório sai vazio — passaria como
"funcionou" sem ter capturado nada.

### Bloco A — com o projeto ainda sem suíte

| # | Comando | O que prova |
| --- | --- | --- |
| 1 | `npx cypress verify` | o binário do Cypress baixou. `npm install` verde com binário ausente é comum atrás de proxy, e o erro só apareceria na primeira execução |
| 2 | `format:check` e `lint` | Prettier e ESLint configurados de verdade, não só declarados |
| 3 | `node --check` nos JavaScript criados ou alterados | nada quebrado de sintaxe |
| 4 | `git check-ignore reports/.sonda .agents/state/.sonda .env` | a proteção é efetiva, e antes de a pasta existir. Aprovado é a saída listar os três caminhos; o código de saída não serve de critério |
| 5 | `qa-reindex.mjs --backend <caminho-confirmado>` e depois `--check` | Graphify roda, o grafo gera e o lock confere |

### Bloco B — depois do primeiro recurso implementado

| # | Comando | O que prova |
| --- | --- | --- |
| 6 | `validar-suite-gerada.mjs <recurso>` | gate estrutural e contabilidade do gabarito |
| 7 | `qa-cobertura.mjs cypress/e2e/apis` | tags e manifesto casam, e o relatório gera |
| 8 | `qa-replay.mjs run --spec "<um spec>"` | a instrumentação do FailLens funciona neste projeto |
| 9 | `npm run test:api` — **pelo script do projeto, em terminal limpo** | a suíte exercita a API real, pelo comando que o QA vai usar amanhã |

O item 9 diz **pelo script** e **em terminal limpo** por um motivo específico: quem preparou o
projeto costuma ter exportado o token na própria sessão para testar durante o trabalho. A suíte
passa ali e falha na máquina do QA, com `Token de API ausente` — que parece defeito de código e é
defeito de preparo. Rodar `npx cypress run` à mão prova menos que rodar o comando que ficou
escrito no `package.json`.

Duas regras para o item 8:

- **Sem `--open`.** O `open` sobe o servidor local em primeiro plano e a IA não o executa; quem
  abre a tela é o QA. O `run` puro gera os artefatos e devolve o terminal.
- **O critério não é "o arquivo existe".** O `run` gera `index.html` mesmo quando nenhum spec
  casa. O que prova a cadeia inteira — config instrumentado, support do projeto carregado,
  `cy.request` interceptado, canal de `task` de pé — é o `faillens-report.json` trazer **pelo
  menos uma request capturada**.

Verificação que não pôde rodar vira **bloqueada com o motivo**, nunca some do relatório: aplicação
fora do ar e Graphify ausente são bloqueios legítimos, e omiti-los transforma preparo parcial em
preparo declarado completo. Não criar spec de exemplo para o Bloco B passar — sem recurso real ele
fica pendente e é dito como pendente.

Quando o item 5 falhar com o Graphify **instalado** — ou seja, o binário roda e devolve erro —,
isolar antes de declarar o bloqueio: repetir a extração fora do wrapper
(`graphify extract <backend> --code-only --out <pasta temporária>`) e registrar o erro literal. O
mesmo erro nas duas formas aponta o binário ou o ambiente; erro só pelo wrapper aponta o
`qa-reindex`. Sem essa separação, o QA caça defeito no lugar errado.

## Fechamento do preparo

Reportar cada verificação com o comando e a saída real; presumir resultado é o mesmo que não ter
verificado. Nesta forma, sempre — texto livre muda a cada execução e torna dois preparos
incomparáveis:

```text
| Verificação            | Comando                    | Resultado                     |
| ---------------------- | -------------------------- | ----------------------------- |
| Binário do Cypress     | npx cypress verify         | ok — 15.19.0                  |
| Lint e formatação      | npm run lint …             | ok                            |
| Proteção do .gitignore | git check-ignore …         | ok — três caminhos listados   |
| Mapa do backend        | qa-reindex --check         | BLOQUEADO — <erro literal>    |
```

Concluir **projeto preparado** somente com o Bloco A inteiro executado e sem bloqueio pendente — e
manter essa conclusão separada de "testes implementados" e "testes exercitados", que dependem do
fluxo de criação.

**Entregar as pendências que são do QA, não do agente.** O preparo termina com o `.env.example`
versionado e o `.env` vazio: sem o valor de `CYPRESS_apiToken` — ou do nome equivalente adotado —
nenhum spec autentica, e o projeto parece pronto sem conseguir fazer uma única chamada. Fechar
pedindo esses valores explicitamente e nomeando a prova que falta: a primeira chamada autenticada
bem-sucedida contra o ambiente autorizado, que é o item 9 do Bloco B.

Fechar também o que o preparo deixou para trás: `cypress/e2e/apis/` termina vazio ou com recurso
real. O `_support/cobertura.json` do recurso ilustrativo do asset, se ficar, faz o `qa-cobertura`
gerar relatório de uma API que não existe.

## Guardas mínimos

- Recusar produção e destino não identificado.
- Não copiar tokens para fixtures ou código.
- Não ativar logs de request sensível.
- Não criar specs de exemplo que pareçam cobertura real.
- Não deixar placeholders, rotas fictícias ou assertions genéricas no projeto.
- Não copiar todos os módulos do scaffold por obrigação; remover capacidades inexistentes e não deixar valores ilustrativos no consumidor.
- Não deixar imports fictícios ou módulos citados pelos specs sem implementação real.
- Não alterar o backend para facilitar os testes sem pedido explícito.

Se o projeto já estiver preparado, não refazer a configuração; seguir para descoberta e criação dos testes.
