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

## Escolher a divisão dos specs

- Tratar a pasta como uma capacidade coesa do produto, não como um arquivo por endpoint.
- Usar os specs dos assets como ponto de partida, não como quantidade ou nomes obrigatórios.
- Manter operações no mesmo spec quando compartilham intenção, preparação, efeitos, cleanup e política de execução e o arquivo continua fácil de navegar.
- Dividir por responsabilidade semântica quando comandos, consultas, transições de estado, segurança, preparação, cleanup ou serialização forem materialmente diferentes.
- Considerar a duração observada e o equilíbrio entre specs quando o CI distribui arquivos; não dividir apenas por número de testes, linhas ou endpoints.
- Escolher a menor divisão que isole diferenças materiais. Não criar um spec de um único cenário apenas para prometer paralelismo sem medição daquele grupo; depois da primeira divisão, medir cada spec e só então iterar.
- Preservar um único `_support` compartilhado por capacidade e um único contrato canônico, sem duplicar infraestrutura ou JSDoc entre specs.
- Registrar na matriz de implementação a estrutura escolhida, a evidência e o motivo de qualquer desvio dos assets.

## Comentários

Comentar somente origem de regra, valor sentinela, decisão de cleanup/restauração, workaround, sequência cuja inversão muda o resultado ou efeito colateral não evidente. Não narrar linhas óbvias nem exigir comentários artificiais de preparação/ação/validação.
