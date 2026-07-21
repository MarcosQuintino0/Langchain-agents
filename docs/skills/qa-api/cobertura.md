# Cobertura e validação

`qa-check` bloqueia violações mecânicas. `qa-report` produz uma visão estática de contrato, tags,
regras e lacunas. Eles complementam a execução Cypress e não provam sozinhos que o produto funciona.

## Comandos

Consulte a ajuda:

```bash
node .agents/skills/qa-api/scripts/qa-check.mjs --help
node .agents/skills/qa-api/scripts/qa-report.mjs --help
```

Exemplo para a API `users`:

```bash
node .agents/skills/qa-api/scripts/qa-check.mjs --api users
node .agents/skills/qa-api/scripts/qa-report.mjs --api users --open
```

Quando o projeto expuser aliases npm, prefira os aliases oficiais depois de confirmar que apontam
para esses scripts.

Os paths antigos `tools/qa-report.mjs` e `tools/qa-reindex.mjs` são apenas shims de migração. Novas
integrações devem usar `scripts/`.

## O que cada comando entrega

| Comando | Resultado | Código de saída |
| --- | --- | --- |
| `qa-check` | Lista violações com arquivo, linha, severidade e código. | `0` sem violação, `1` com violação, `2` por erro de uso/leitura. |
| `qa-report` | Gera `coverage.json` e `coverage.html` em `.agents/state/qa-api/reports/<api>/`. | Não falha apenas porque encontrou alertas. |

O report só é marcado como consumível quando a análise estrutural é válida, existe contrato mínimo,
há testes ativos e não existe alerta `high`. A pasta `.agents/state/qa-api/` precisa estar ignorada
pelo Git antes da geração.

## Catálogo canônico

`assets/catalogo-testes.json` é validado por `assets/catalogo-testes.schema.json`. Os 18 itens de
`items` são razões primárias tagueáveis. `incorporatedChecks` contém seis verificações que fortalecem
o mesmo cenário, como schema, persistência e não vazamento, sem criar um `it()` artificial.

O catálogo também registra classificação, prioridade, tipos de oráculo, fronteiras entre tags e
topologias de massa/cleanup.

Em `@cobertura`, use apenas:

- `aplicavel`;
- `nao-aplicavel`;
- `nao-confirmado`.

Teste ativo é a evidência de cobertura. Check incorporado é uma assertion do cenário, não um quarto
status.

## Interpretação

- Violação `error` do `qa-check`: corrigir antes de declarar conformidade.
- Achado `high` do report: o artefato não é consumível até a resolução.
- `nao-confirmado`: obter fonte contratual; não inventar expectativa.
- `nao-aplicavel`: manter razão específica que demonstre por que a categoria não pertence à API.
- `@bug`: manter a expectativa correta e usar somente após execução real ou evidência equivalente.

Uma execução verde ainda pode ser fraca se validar somente status, aceitar vários statuses sem
contrato, ignorar persistência ou não verificar vazamento de detalhes internos.
