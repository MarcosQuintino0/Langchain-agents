# Preparar o projeto

Usar esta referência quando for necessário instalar, configurar ou adaptar Cypress para testes de API.

## Sumário

- Procedimento
- Preparação completa quando não houver base
- Bibliotecas
- ESLint e Prettier
- Validação do preparo
- Guardas mínimos

## Procedimento

1. Identificar a raiz do consumidor, o gerenciador pelo lockfile, a versão do Node, o tipo de
   módulos, os comandos existentes e a versão do Cypress.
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
7. Instalar ou atualizar dependências somente quando o pedido autorizar. Caso contrário, informar o
   comando exato e continuar no que não depender dele.
8. Garantir `.agents/state/` e `reports/` no `.gitignore` do consumidor **antes do primeiro
   reindex**. O grafo é derivado e regenerável, e o `qa-reindex` reprova de saída enquanto o
   diretório não estiver ignorado (`.agents/state/ não está ignorado pelo Git`). O `reports/`
   guarda o relatório do replay, que registra **payloads reais — inclusive o corpo do login,
   com credencial em texto claro**, porque é isso que torna o replay fiel; um `git add .`
   distraído põe senha no histórico para sempre. O `qa-replay run` avisa quando encontra
   qualquer um dos dois desprotegido. Não ignorar `.agents/config/` junto: o registro de
   handlers é fonte de verdade e precisa ser versionado.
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
  "qa:faillens": "node .agents/skills/qa-api/scripts/qa-replay.mjs run --open",
  "qa:faillens:open": "node .agents/skills/qa-api/scripts/qa-replay.mjs open"
}
```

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

- Preservar a configuração existente e acrescentar somente lacunas compatíveis.
- Se não houver ESLint, usar a configuração mínima do asset e mantê-la no formato suportado pela
  versão instalada.
- Proibir `it.only`, `describe.only` e `context.only`.
- Proibir `cy.request` fora de `cypress/support/api/client.js`.
- Proibir assertions em `_support/api.js`, `factories.js` e `helpers.js`.
- Não criar regras estilísticas que conflitem com Prettier.
- Formatar somente arquivos criados ou alterados; não reformatar o projeto inteiro sem necessidade.

## Validação do preparo

Executar, quando os comandos estiverem disponíveis:

1. `format:check`;
2. `lint`;
3. `node --check` nos JavaScript criados ou alterados;
4. `validar-suite-gerada.mjs` em cada recurso;
5. os specs de API contra a aplicação HTTP configurada.

Se a aplicação estiver indisponível, os quatro primeiros itens ainda devem ser executados. Separar
claramente “projeto preparado”, “testes implementados” e “testes exercitados”.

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
