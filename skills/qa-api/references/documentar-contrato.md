# Documentar contrato e rastreabilidade

Leia esta referência ao criar ou revisar JSDoc, tags e lacunas de cobertura.

## Bloco canônico

Manter um bloco JSDoc acima do `describe` principal da API. Repetir `@api` em linhas separadas quando houver mais de um endpoint.

O exemplo abaixo demonstra apenas a sintaxe: substituir ou omitir cada valor conforme uma fonte aprovada; nenhum método, rota, status, campo, persistência ou permissão mostrado é default.

```js
/**
 * @contrato recurso-v1
 * @resumo Operações confirmadas do recurso.
 * @api POST /recursos
 * @api GET /recursos/{id}
 * @campo nome type=string required=true
 * @regra nome-obrigatorio operation=POST endpoint=/recursos field=nome condition=missing status=400 persistence=forbidden
 * @permissao authentication=required
 * @cobertura valor-limite nao-confirmado -- A fonte aprovada não informa tamanho máximo.
 */
```

## Regras

- Usar IDs de contrato e regra estáveis em kebab-case.
- Declarar cada ID de regra uma única vez.
- Informar `endpoint=` quando mais de um `@api` usar o mesmo método; o valor deve corresponder exatamente a um endpoint declarado.
- Vincular o teste com exatamente `@regra:<id>` quando ele comprovar essa regra.
- Manter método, campo, condição, status, persistência e mensagem somente quando confirmados.
- Omitir atributo desconhecido em vez de preencher placeholder como se fosse contrato.
- Usar `aplicavel`, `nao-aplicavel` e `nao-confirmado` nas notas de cobertura.
- Escrever razão específica depois de `--`; não usar apenas “não se aplica” ou “não encontrado”.
- Não colocar `@bug` no contrato. Colocar no teste executado e manter a expectativa correta.

## Rastreabilidade

Manter coerência entre título, tag primária, `@regra`, endpoint declarado e assertions. Se um caso data-driven representar regras distintas, garantir que o analisador estático consiga identificar cada ID e categoria; preferir casos explícitos quando a metaprogramação esconder essa relação.
