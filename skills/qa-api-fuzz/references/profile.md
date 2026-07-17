# Fuzz Profile 1.0

Toda fonte vira o mesmo contrato executavel:

```text
.agents/config/qa-api-fuzz/profiles/<api>.profile.json
```

O JSON Schema oficial esta em `schemas/fuzz-profile-v1.schema.json`.

## Estrutura

- `review`: draft/approved.
- `source.inputs`: fontes consultadas.
- `target`: ambiente, baseUrlEnv e modos permitidos.
- `defaults`: content type, headers sem segredo, leakage e redaction.
- `operations`: contrato por endpoint.
- `responses`: contratos específicos por status/família com confidence.
- `execution`: `direct` ou `workflow-only`; `statelessSafe` exige confirmação explícita.
- `effects`: alteracao de estado, extracao e cleanup.
- `workflows`: sequencias stateful e etapas finally.
- `workflows[].modes`: permite baseline seguro no smoke e variantes stateful no full.
- `workflows[].steps[].expectedStatuses`: status exatos esperados naquela etapa.
- `continueAfterExpectedRejection`: continua o lifecycle depois de uma rejeição esperada.
- `fuzz: false`: mantém uma etapa como verificação fixa, sem gerar variantes no full.
- `gaps`: trabalho restante para a IA.

Evidence e confidence sao obrigatorios nos claims relevantes. Schemas podem manter `x-evidence` e `x-confidence` por campo.

## Bindings

Cleanup usa `$resource.<campo>`. Workflow usa:

```text
$steps.<step>.response.body#/json/pointer
$steps.<step>.response.header#nome-do-header
```

Targets usam paths como:

```text
params.path.id
params.query.page
params.headers.X-Tenant
body.enterpriseId
```

Operações `workflow-only` ficam fora da fila direta. Para manter `npm run qa:fuzz -- <api>` cobrindo o lifecycle, marque o workflow aplicável com `modes: ["smoke", "full"]`. Profiles antigos com `stateful` continuam compativeis.

Lifecycle CRUD recomendado quando o contrato suporta 404:

```text
POST cria → GET consulta → PUT altera → DELETE remove → DELETE novamente (404) → GET novamente (404)
```

## Compatibilidade

Profiles 0.1 sao migrados em memoria. A IA pode usar `qa-fuzz-migrate.mjs` diretamente para gravar 1.0. A migracao preserva cleanup conhecido, mas nao aprova profile nem versiona base URL externa.
