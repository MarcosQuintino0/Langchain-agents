# Instalação e configuração

## Distribuição

O sincronizador instala `qa-api` e sua dependência `graphify` em `.agents/skills/` no projeto consumidor.

```text
.agents/skills/
├── graphify/
└── qa-api/
```

## Contexto local

Use `.agents/context/qa-api.md` para informações específicas do produto:

- caminho do backend;
- diretório das specs;
- comandos Cypress;
- base URL e ambiente permitido;
- variáveis de credencial;
- perfis e massa estável;
- regras aprovadas que não estão visíveis no código.

Não grave segredos nesse arquivo.

## Cypress

A skill reutiliza uma organização existente somente quando ela estiver documentada ou repetida
coerentemente. Sem esse padrão, `assets/cypress-api-base/` fornece `package.json`, configuração
Cypress, ESLint, Prettier, client HTTP, rotas, AJV e os specs-base aplicáveis. Em recurso CRUD
protegido, os três são `crud.cy.js`, `validacoes.cy.js` e `seguranca.cy.js`. A geração não cria
specs por operação. Módulos opcionais sem uso são removidos.

No projeto consumidor, a IA mescla scripts e dependências; ela não substitui o `package.json`, o
lockfile ou configurações existentes. A arquitetura-base usa:

- `support/api/client.js` para o único `cy.request`;
- `support/api/rotas.js` para caminhos confirmados;
- `_support/factories.js` para entradas e fronteiras;
- `_support/helpers.js` para setup e cleanup por HTTP;
- `_support/asserts.js` para oráculos repetidos;
- fixtures de schema e AJV para contratos confirmados.

Antes do Cypress, execute formatação, lint e valide o diretório do recurso:

```powershell
npm run format:check
npm run lint
node .agents/skills/qa-api/scripts/validar-suite-gerada.mjs cypress/e2e/apis/<recurso>
```

Para respostas JSON com contrato confirmado, preservar o validador equivalente do consumidor ou
usar `ajv`; incluir `ajv-formats` somente quando o schema declarar formatos que dependam dele.
Faker é opcional para massa única; Prettier e ESLint preservam as configurações existentes.
Instalações ou atualizações só ocorrem quando o pedido autorizar.

Antes de executar, confirme:

- configuração Cypress válida;
- base URL de teste;
- allowlist explícita de destinos autorizados para requests de API;
- prefixo real da API;
- credenciais obtidas por mecanismo seguro;
- comando para executar somente as specs alteradas;
- estratégia de massa e cleanup.

## Graphify

Graphify é auxiliar. O projeto pode manter o estado local em `.agents/state/qa-api/`, ignorado pelo Git. Consulte [Graphify e reindexação](graphify.md) para validar ou regenerar esse estado.
