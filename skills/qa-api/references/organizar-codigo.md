# Organizar o código

Leia esta referência ao criar, refatorar ou revisar a estrutura Cypress.

## Separar responsabilidades

| Arquivo | Responsabilidade | Não colocar |
| --- | --- | --- |
| `support/api/client.js` | request genérico, sanitização e `failOnStatusCode` | rotas de recursos ou regras de negócio |
| `support/api/rotas.js` | caminhos relativos confirmados | base URL, credenciais ou assertions |
| `_support/api.js` | operações de alto nível do recurso | `cy.request` direto no spec, `PATH` local ou rota literal |
| `_support/payload.js` | builders de massa válida e variações | request ou assertion |
| `_support/asserts.js` | oráculos específicos do recurso | criação de massa ou cleanup |
| `_support/helpers.js` | composição, registro e cleanup | contrato escondido ou exclusão ampla |
| `*.cy.js` | cenário, intenção e fluxo observável | infraestrutura duplicada |

## Regras

- Centralizar rotas relativas em uma única fonte e importar no cliente do recurso.
- Manter no spec as etapas importantes para entender preparação, ação e consequência.
- Extrair helper quando ele reduzir repetição ou aninhamento sem esconder o oráculo.
- Retornar chains em helpers que precisam propagar subject ou garantir ordenação; não adicionar `return` apenas por estilo.
- Evitar `cy.wait` fixo, `it.only`, `describe.only`, `context.only` e logs de objetos brutos.
- Escrever títulos que expressem condição, ação e resultado verificável.
- Colocar tags no segundo argumento de `it`.

## Comentários

Comentar somente origem de regra, valor sentinela, decisão de cleanup/restauração, workaround, sequência cuja inversão muda o resultado ou efeito colateral não evidente. Não narrar linhas óbvias nem exigir comentários artificiais de preparação/ação/validação.
