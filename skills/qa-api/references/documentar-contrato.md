# Documentar contrato e rastreabilidade

Leia esta referência ao criar ou revisar JSDoc, tags e lacunas de cobertura.

## Bloco canônico

Manter um único bloco JSDoc acima do `describe` canônico da capacidade; o spec não precisa se chamar `crud.cy.js`. Repetir `@api` em linhas separadas quando houver mais de um endpoint e não duplicar o contrato nos demais specs semânticos.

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
- Usar o booleano sem aspas `secret=true` somente para classificar um campo sensível; não usar `secret="true"` nem incluir valor, exemplo ou default do segredo no contrato.
- Omitir atributo desconhecido em vez de preencher placeholder como se fosse contrato.
- Usar `aplicavel`, `nao-aplicavel` e `nao-confirmado` nas notas de cobertura.
- Escrever razão específica depois de `--`; não usar apenas “não se aplica” ou “não encontrado”.
- Não colocar `@bug` no contrato. Colocar no teste executado e manter a expectativa correta.

## Rastreabilidade

Manter coerência entre título, tag primária, `@regra`, endpoint declarado e assertions. Em casos data-driven que precisem de rastreabilidade estática, usar um único `forEach` autônomo sobre array literal inline ou sobre uma `const` local literal declarada imediatamente antes, usada apenas nessa iteração e sem encadear `filter`, `map`, `slice` ou outra transformação. A tabela e seus objetos não podem usar spread, propriedades computadas ou loops aninhados. O callback deve declarar um único `it` de forma direta e incondicional, antes de qualquer uso dos bindings. Não envolver o `forEach` em `if`, ternária, curto-circuito, factory, hook ou outro gerador. No título, usar apenas interpolação direta ou ternária booleana com dois textos literais; manter estáticas as demais opções do segundo argumento de `it`.

Declarar `regra` em cada objeto quando o ID variar, `tag` quando a categoria primária variar e um booleano quando uma tag auxiliar, como `@bug`, for condicional. Não escolher regra ou categoria com ternária: associar cada uma ao mesmo objeto do caso. A forma estática suportada é:

```js
[
  { titulo: "sem nome", regra: "nome-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE, bug: true },
  { titulo: "sem email", regra: "email-obrigatorio", tag: CatalogoTags.OBRIGATORIEDADE, bug: false },
].forEach(({ titulo, regra, tag, bug = false }) => {
  it(`rejeita ${titulo}`, {
    tags: [tag, `@regra:${regra}`, ...(bug ? ["@bug"] : [])],
  }, () => {});
});
```

Esse spread condicional é permitido apenas na lista de tags e com booleano literal do caso. Preferir casos explícitos quando mutações, imports, factories, múltiplas regras dinâmicas ou metaprogramação impedirem a comprovação.
