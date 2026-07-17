# Discovery com ou sem OpenAPI

O objetivo e produzir um profile executavel e rastreavel, nunca adivinhar contrato.

## Roteamento

| Situacao                         | Scaffold           | Trabalho da IA                                                 |
| -------------------------------- | ------------------ | -------------------------------------------------------------- |
| OpenAPI aprovado                 | `--openapi <file>` | Revisar massa, ambiente, auth operacional, efeitos e cleanup   |
| Suite qa-api                     | `--api <api>`      | Consumir coverageByEndpoint/regras e confirmar DTOs no backend |
| Sem suite, com backend           | `--from empty`     | Validar Graphify, localizar e ler codigo real                  |
| Somente comportamento observavel | `--from empty`     | Usar observed/inferred e apenas oraculos universais            |

## Papel da qa-api

Use do `coverage.json`:

- `contract.endpoints`, `fields`, `rules` e `permissions`;
- `coverage.coverageByEndpoint` e `endpointMatrix`;
- `aiNextActions` e gaps;
- JSDoc fonte e schemas Cypress.

O scaffold continua draft. Fields globais nao provam que POST e PUT usam o mesmo DTO.

## Papel do Graphify

Use `graph.json` para localizar controller/router, DTO, validator, auth, service, repository e exception handler. Use o lock para localizar o backend real e registrar o commit. Abra os arquivos reais antes de preencher evidence.

Graphify nunca confirma sozinho rota, payload, regra, status, mensagem ou cleanup.

## Checklist de completude

- Todas as operacoes possuem evidence/confidence.
- Params de path possuem massa.
- Baseline passa no schema local.
- Writes possuem schema especifico ou gap.
- Creates possuem extracao e cleanup.
- Auth usa variavel de ambiente.
- Stateful possui workflow e restauracao/cleanup.
- Conflitos permanecem gaps.
- Profile nao contem segredo ou URL externa.
