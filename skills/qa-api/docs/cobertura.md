# Entender a cobertura

O comando abaixo não executa Cypress. Ele lê as suítes e gera um retrato estático do que está
documentado e coberto.

```bash
npm run qa:cobertura
```

As saídas ficam em:

```text
.agents/state/qa-api/reports/<api>/coverage.html
.agents/state/qa-api/reports/<api>/coverage.json
```

## Como ler o resultado

| Situação | Significado prático |
| --- | --- |
| Coberto | Existe um cenário relacionado e rastreável. |
| Não confirmado | A ideia pode fazer sentido, mas falta regra, massa, usuário ou decisão. |
| Não aplicável | O conceito não existe para aquela API. |
| Alerta `@bug` | O teste preserva um comportamento incorreto observado para evitar regressão. |

## Exemplo de decisão

```text
@permissao-insuficiente nao-confirmado - falta credencial de usuário sem permissão.
```

Isso não quer dizer que o teste está ruim. Significa que a equipe ainda precisa fornecer uma
credencial apropriada ou decidir como esse acesso deve funcionar.

## O que o relatório não prova

Ele não substitui a execução contra a API, nem confirma que todos os testes passaram. Para investigar
uma falha real de execução, use os logs sanitizados e a saída do Cypress.

??? question "Quando devo mudar uma lacuna para não aplicável?"
    Somente quando o conceito claramente não existe. Por exemplo: não faz sentido testar
    relacionamento inexistente se o payload não recebe referência a outra entidade.
