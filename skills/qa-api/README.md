# QA API Skill

Skill para preparar projetos Cypress/API, criar suítes, revisar cobertura e analisar reports de
execução.

## Fluxo oficial

1. No projeto consumidor, mantenha as skills locais `qa-api`, `qa-api-fuzz` e `graphify`. Se o CLI
   do Graphify ainda não estiver disponível, instale a versão travada:

```bash
uv tool install graphifyy==0.9.8
```

Use `pipx install graphifyy==0.9.8` ou `pip install graphifyy==0.9.8` como alternativas.

2. Peça para a IA preparar o projeto:

```text
Prepare o projeto para testes de API.
Valide Graphify e o lock do backend, execute os comandos necessários quando possível, corrija lacunas da base comum Cypress/API e deixe o projeto pronto para criar suítes. Não crie suítes de APIs ainda.
```

3. Depois peça para criar uma suíte:

```text
Crie testes para a API <nome-da-api>.
Antes de implementar, monte a matriz endpoint x cenário para todas as rotas da API. Não deixe cenário aplicável sem teste ou justificativa.
```

O usuário não precisa criar `.yml` nem rodar `npm run` manualmente no fluxo normal. O agente executa
`qa:reindex`, `qa:reindex:check` e, ao final da criação/revisão de suítes, `qa:cobertura` quando puder.
Ele só pede ação manual se não tiver permissão, se o caminho do backend estiver indefinido ou se o
ambiente externo falhar.

## O que a skill faz

- usa Graphify como mapa do backend;
- lê `.agents/state/qa-api/backend-graph.lock.json` para localizar o backend usado no reindex;
- lê o código real antes de definir contrato;
- prepara a base comum Cypress/API;
- cria specs Cypress e arquivos `_support`;
- aplica catálogo de testes, matriz endpoint x cenário e checklist comum;
- valida status, schema, regra, persistência, não-vazamento e acesso;
- gera `coverage.html` e `coverage.json` com `qa:cobertura` depois que a suíte existir;
- revisa a própria saída;
- analisa `report.json` e entrega problemas numerados.

## O que a skill não faz automaticamente

- não exige arquivo `.yml`;
- não instala dependências fora do preparo sem autorização;
- não altera autenticação real sem autorização;
- não altera schemas compartilhados existentes sem autorização;
- não cria testes oficiais sem Graphify;
- não cria suítes de APIs durante o preparo do projeto;
- não cria ferramentas legadas como `cy:log`, `relatorio-cobertura` ou `relatorio-execucao`;
- não usa Graphify como contrato final;
- não mascara defeito para fazer teste passar.

## Artefatos do Graphify

O script `qa:reindex` cria:

```text
.agents/state/qa-api/graphify-out/graph.json
.agents/state/qa-api/graphify-out/graph.html
.agents/state/qa-api/backend-graph.lock.json
```

`graph.json` e `backend-graph.lock.json` são obrigatórios para criação/refatoração. `graph.html` é
visual humano e não bloqueia testes. `GRAPH_REPORT.md`, quando existir, é complementar.

## Relatório oficial da suíte

Depois de criar ou revisar uma suíte de API, rode:

```bash
npm run qa:cobertura -- --api <nome-da-api>
```

Saídas:

```text
.agents/state/qa-api/reports/<api>/coverage.html
.agents/state/qa-api/reports/<api>/coverage.json
```

O relatório é estático: ele lê specs Cypress, JSDoc, tags `CatalogoTags`, vínculos `@regra:<id>` e
declarações `@cobertura`. Ele não substitui a execução da suíte; serve para auditar rapidamente o que
foi criado, o que ficou lacuna e quais alertas de qualidade existem.

## Fuzzing investigativo

Para fuzzing/property-based de API, use a skill irma `qa-api-fuzz`.

```bash
npm run qa:fuzz -- <nome-da-api>
npm run qa:fuzz -- <nome-da-api> full
npm run qa:fuzz -- <nome-da-api> replay F001
```

`qa-api-fuzz` nao substitui os testes Cypress oficiais. Ela gera achados investigativos e so deve
promover um caso para Cypress quando houver replay e oraculo confirmado. O profile canonico fica em
`.agents/config/qa-api-fuzz/profiles/`; base URL e credenciais entram por variaveis de ambiente.

Status de cobertura:

- `aplicavel`: precisa de teste.
- `nao-confirmado`: pode fazer sentido, mas falta contexto.
- `incorporado`: já está validado dentro de outro teste.
- `nao-aplicavel`: o conceito claramente não existe nesta API.

## Templates por intenção

Leia `templates/api-templates.md` primeiro e carregue somente o que for necessário:

- `cypress-base.md`: camada comum, cliente HTTP, log mascarado e config;
- `autenticacao.md`: login, token, sem autenticação, permissão e segurança;
- `schemas.md`: AJV e schemas;
- `asserts.md`: asserts genéricos e do recurso;
- `erros.md`: contrato de erro e não-vazamento;
- `fixtures.md`: payloads, massa, hooks e cleanup;
- `crud.md`: cliente do recurso, CRUD, persistência e listagem;
- `validacoes.md`: obrigatoriedade, limites, tipos e validações.

## Graphify

Graphify CLI é obrigatório no fluxo oficial e a versão fica travada na skill irmã `graphify`.

Estrutura esperada:

```text
.agents/skills/
- qa-api/
- qa-api-fuzz/
- graphify/
```
