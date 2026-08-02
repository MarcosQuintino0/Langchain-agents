# Cobertura e oráculos

## Unidade de cobertura

A unidade de revisão é endpoint × categoria × subcaso/alvo. Uma categoria geral não substitui os
campos, partições, regras, estados, perfis, filtros ou capacidades que precisam de decisões próprias.
A economia vem de registrar dados comuns uma vez no cabeçalho do endpoint:

```markdown
### `POST /users`

- Handler e fonte: `createUser` — `routes/users.js:20`
- Camada-alvo: API integrada
- Camada exercitada: HTTP, validação, serviço e persistência reais
- Execução: aprovado

- `CAT-01 — Fluxo principal`
  - `[coberta]` criação válida — retorna ID e persiste os campos;
    teste: `crud.cy.js > deve criar...`
- `CAT-02 — Ausência`
  - `[coberta]` `body.name` ausente — erro confirmado e coleção inalterada;
    teste: `validacoes.cy.js > deve rejeitar...`
- `CAT-10 — Listagem`
  - `[não se aplica]` — este endpoint não retorna coleção
```

Situações permitidas:

- `coberta`: existe teste ativo com oráculo suficiente;
- `não se aplica`: as fontes provam que a capacidade não existe;
- `bloqueada`: existe impedimento objetivo para analisar ou implementar o alvo;
- `pendente`: ainda falta análise, decisão ou implementação.

Nenhum item pendente ou bloqueado é compatível com declaração de cobertura implementada completa.

Quando os recursos compartilham um controller abstrato do backend, a profundidade por campo é
declarada no manifesto e conferida contra um registro versionado de campeões — ver
[Handlers compartilhados](handlers-compartilhados.md).

Usar exatamente um estado por linha. Não criar router harness, serviço em memória ou outra API falsa para substituir uma aplicação indisponível. Nesse caso, registrar a execução como `não executado` ou `impedida pelo ambiente`.

Cobertura e execução são dimensões diferentes. As três conclusões são cumulativas: cobertura exercitada completa exige antes cobertura implementada completa; suíte aprovada exige antes cobertura exercitada completa e todas as linhas aprovadas. Uma falha confirmada do produto pode deixar a linha exercitada, mas nunca aprovada; a suíte continua vermelha e o defeito deve ser relatado. `Não executado`, `impedida pelo ambiente`, `falhou por teste` e `inconclusiva` impedem considerar a linha exercitada. Linhas `não se aplica` usam `—` na execução.

Categoria e execução não podem ser inferidas pelo texto do teste. Cada vínculo precisa apontar para
uma prova específica do `it`, e `aprovado` só pode vir de execução real. Em specs data-driven, o
tooling resolve título e tag caso a caso a partir do array literal do loop — ver a seção
*Data-driven e tags dinâmicas* de `references/padroes-de-codigo-cypress.md`, na skill.

### Onde a cobertura fica registrada

O registro durável tem três pernas, e nenhuma delas é um documento em prosa:

| Artefato | Papel | Mantido sincero por |
| --- | --- | --- |
| `_support/cobertura.json` | gabarito canônico: as 12 categorias por endpoint e as exceções por campo | gate (`QAAPI-021/022/024/025`) |
| Tags `@endpoint`/`@cat`/`@campo` | a prova: ligam cada `it` à célula que ele cobre | gate (`QAAPI-020`) |
| Tag `@bug` | marca o vermelho **esperado**, por defeito confirmado do produto | gate (`QAAPI-035`) |
| Relatório de `qa-cobertura.mjs` | a visão: declarada, exercitada, aprovada e lacuna | execução real + alertas de integridade |

A matriz e o inventário são apresentados **no fechamento da resposta**, não persistidos como
`inventario.md` ou `matriz-cobertura.md` no projeto. Um quarto artefato em Markdown duplica os três
acima e, diferente deles, nenhum alerta o mantém atualizado: ele continua parecendo autoridade
depois que o backend muda. O gate sinaliza esses arquivos com o aviso `QAAPI-035`. Se você quiser um
desses documentos para um público específico, peça explicitamente — a regra veda a criação
automática, não a criação sob pedido. A matriz deve ser escrita
diretamente em Markdown; não criar gerador ou JSON intermediário.

## Oráculo mínimo

### Leitura

Validar status exato, headers relevantes, JSON Schema com AJV ou validador equivalente já adotado
quando houver contrato confirmado, valores e regras da resposta. Schema não substitui comparação
funcional.

### Escrita

Além da resposta, reconsultar o mesmo ID ou chave para comprovar o estado persistido.

### Rejeição

Validar o erro confirmado, ausência de vazamento e ausência de criação, alteração ou exclusão parcial.

### Segurança

Usar identidade e perfil conhecidos, provar a validade do perfil negativo com controle positivo e
conferir o possível efeito com uma identidade capaz de observar onde a escrita indevida ocorreria.

### Arquivos e coleções

Validar bytes, headers, ordem, filtros, metadados e conteúdo real. Ordenação exige ao menos dois
valores distintos que diferenciem `asc` de `desc`. Existência de body ou array não basta.

## Assertions que não fecham cobertura sozinhas

```js
expect(response.status).to.be.lessThan(500);
expect(response.body).to.exist;
expect(response.body.items).to.be.an("array");
```

Essas assertions podem complementar um teste, mas não comprovam o comportamento funcional.
