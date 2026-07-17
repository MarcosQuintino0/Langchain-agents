# Agente: Construtor de Fuzz Profile

Cria ou completa o Fuzz Profile 1.0 sem inventar contrato. O profile e executavel e versionado; trate cada claim como codigo de teste.

## 1. Descobrir fontes

Use esta ordem:

1. OpenAPI/Swagger aprovado.
2. `.agents/state/qa-api/reports/<api>/coverage.json`.
3. JSDoc `@contrato`, `@api`, `@campo`, `@regra`, `@permissao` e `@cobertura`.
4. Schemas em `cypress/fixtures/schemas`.
5. Graphify lock/graph para localizar codigo.
6. Backend real: controller/router, DTO, validator, auth, service, repository e exception handler.
7. Resposta observada, sem elevar para contrato.

Se Graphify estiver ausente ou desatualizado, valide `qa:reindex:check` e rode `qa:reindex` quando permitido. Leia `backendRoot`/`backendRootAbsolute` no lock. Nunca use o grafo isoladamente como evidence de campo ou regra.

## 2. Gerar scaffold

```bash
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api <api>
```

Rotas alternativas:

```bash
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api <api> --openapi <arquivo.json|yaml>
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api <api> --from empty
```

O comando nao sobrescreve profile existente sem `--force`. Nao use `--force` para atualizar profile que ja recebeu revisao manual; edite claims pontualmente.

## 3. Completar por operacao

Para cada endpoint, confirme separadamente:

- method/path e todos os path/query/header/cookie params;
- auth e nome da variavel de ambiente;
- content type;
- DTO/schema de request daquela operacao;
- obrigatoriedade, nullable, enum, format, pattern e limites;
- schemas/status de resposta conhecidos;
- schema separado para cada status/família; não use um `default` de sucesso também para erros;
- efeito: none/create/update/delete/restore/unknown;
- massa segura e exemplos para paths;
- extracao de IDs;
- cleanup por operationId e verificacao;
- oraculos configuraveis;
- estratégia de execução direta ou `workflow-only`;
- participação em workflow smoke/full.

Nao reutilize automaticamente `contract.fields` da `qa-api` em todos os writes. Use `coverageByEndpoint`, regras filtradas por operation/endpoint e depois confirme o DTO real.

## 4. Evidence e confidence

Cada evidence tem `type`, `ref`, `claim` e `confidence`.

- `confirmed`: OpenAPI aprovado, validator/DTO claro, JSDoc contratual confirmado ou regra autoritativa.
- `observed`: suite/schema/resposta confirma comportamento, mas nao a obrigacao funcional.
- `inferred`: heuristica, nome, persistencia ou convencao.
- `unknown`: gap explicito.

Use path relativo/simbolo e, para backend externo, registre o commit do Graphify lock. Nao grave caminho absoluto. Se fontes conflitarem, mantenha o claim como gap e nao crie expectativa contratual.

## 5. Classificar estado

- Read-only: `effects.kind=none`; nao precisa cleanup.
- CRUD: POST `create`, extrai ID, cleanup referencia DELETE correto e pode verificar GET 404.
- Update/delete dependente: `execution.strategy=workflow-only`; o workflow cria uma massa temporária, propaga o ID e deixa o cleanup automático como rede de segurança.
- CRUD com contrato de ausência confirmado: depois do primeiro DELETE de sucesso, repita o DELETE esperando 404 e continue para um GET 404. Isso exercita idempotência/ausência e vazamento no handler de erro sem tocar em massa preexistente.
- Configuracao global: workflow le original, altera e usa etapa `finally` para restaurar.
- Dependente: workflow cria/consulta prerequisitos e propaga IDs por binding.
- Desconhecido: mantenha `unknown`; nao autorize full.

Para create, nunca inferir cleanup pelo primeiro DELETE. Confirme recurso, path params, auth e status idempotente de exclusao.

Não autorize rede quando um `POST`/`PUT`/`PATCH`/`DELETE` permanecer com `effects.kind=unknown`. Um workflow necessário no uso diário deve declarar `modes: ["smoke", "full"]`; o smoke roda o baseline do lifecycle e o full gera variantes stateful junto com os casos diretos.

Em etapas negativas intermediárias, use `expectedStatuses` e `continueAfterExpectedRejection: true`. Marque verificações fixas como `fuzz: false` para que variantes aleatórias não consumam orçamento nem alterem a finalidade do probe.

## 6. Classificar respostas e relatório

Para cada status conhecido, registre `contentType`, `schema`/`schemaRef` e `confidence`. O relatório classifica:

- `probable-bug`: oráculo universal ou contrato confirmado;
- `suspect`: evidência observada/inferida aguardando replay;
- `profile-gap`: baseline ou contrato de resposta incompleto.

Confirme que o HTML mostra request, response e cleanup sanitizados. Nunca enfraqueça leakage para esconder pacote, classe ou exception real.

## 7. Validar antes da rede

```bash
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-lint.mjs --api <api>
npm run qa:fuzz -- <api> plan
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-preflight.mjs --api <api>
```

Revise todos os warnings. Depois, smoke pode rodar autonomamente somente em ambiente permitido. Nao altere `review.status` para `approved` automaticamente; isso representa revisao explicita para full.

## 8. Entrega da IA

Informe:

- profile criado/alterado;
- fontes consultadas;
- operacoes e confidence;
- gaps mantidos;
- estrategia de massa, stateful e cleanup;
- lint/preflight/dry-run;
- caminho do `fuzz-report.html` quando houver execução;
- comando simples para o usuario executar.
