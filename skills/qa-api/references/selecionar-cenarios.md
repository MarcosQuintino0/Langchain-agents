# Selecionar cenários

Leia esta referência ao planejar cobertura. Use `assets/catalogo-testes.json` como fonte canônica das categorias, prioridades, oráculos, verificações incorporadas, fronteiras e topologias; o schema correspondente valida sua estrutura.

## Decidir antes de implementar

1. Enumerar operações e endpoints confirmados no escopo.
2. Identificar em `topologies` a forma da API e definir massa, isolamento e cleanup antes dos cenários.
3. Avaliar cada entrada de `items` como `aplicavel`, `nao-aplicavel` ou `nao-confirmado`, sempre com evidência e razão específica.
4. Para cada item aplicável, confirmar o `appliesWhen`, considerar `classification` e `priority`, escolher somente os `oracleTypes` sustentados pelas fontes e aplicar o texto de `coverage`.
5. Incorporar os checks referenciados em `incorporates` quando a condição do próprio check existir. Eles fortalecem o cenário; não recebem tag nem viram `@cobertura ... incorporado`.
6. Eliminar casos equivalentes e combinações sem interação real. Consolidar data-driven somente quando preparação, ação e oráculo são iguais sem esconder a identidade de cada regra.

Use `nao-aplicavel` apenas com evidência de que o conceito não existe. Falta de regra, limite, massa, credencial, perfil, ambiente ou decisão é `nao-confirmado`. Um teste ativo já prova a categoria; não use `ja-coberto` como status de `@cobertura`.

## Escolher o oráculo

- `confirmed-contract`: exigir somente comportamento sustentado por fonte normativa aprovada.
- `deterministic-state`: provar persistência, preservação ou ausência por id/chave única. Listagem só serve quando filtro e ordenação garantem localizar a massa; tamanho de página arbitrário não prova ausência.
- `configured-security`: usar perfil, status e identidades confirmados e provar também não-vazamento e integridade.
- `universal-robustness`: quando não há resultado funcional confirmado, mas há risco concreto, exigir resposta controlada, sem 5xx, vazamento, persistência parcial ou corrupção. Não inventar 4xx, mensagem, aceitação ou rejeição.

Sem oráculo confiável, não criar um teste ambíguo: registrar `nao-confirmado`. Robustez é seleção por risco, não licença para gerar todas as variações possíveis.

## Resolver fronteiras

Consultar `boundaries` no catálogo e escolher exatamente uma razão primária por cenário. Em especial:

- id inexistente do alvo da URL é `@recurso-inexistente`; referência estrangeira inexistente exigida pelo alvo é `@relacionamento-inexistente`;
- duplicidade/estado com rejeição contratual definida é `@regra-negocio`; repetição sem contrato de rejeição é `@idempotencia` e usa somente oráculo universal/estado;
- tentativa de assumir privilégio, owner ou tenant é `@mass-assignment`; integridade de id, auditoria, timestamp ou cálculo do servidor é `@campo-controlado`;
- identidade ausente, não autenticável e autenticada sem autoridade são, respectivamente, `@sem-autenticacao`, `@credencial-invalida` e `@permissao-insuficiente`.

## Matriz e tags

Manter uma linha por cenário lógico com método/rota, categoria, evidência, expectativa, confiança, oráculo, spec, segurança, massa e cleanup.

- Usar exatamente uma tag primária `CatalogoTags.*` por `it` ou caso lógico detectável.
- Usar `@regra:<id>` apenas para ID presente no contrato JSDoc.
- Usar `@seguranca`, `@melhoria` e `@bug` somente como qualificadores secundários; `@bug` exige execução real ou evidência documentada equivalente.
- Se dois objetivos possuem oráculos independentes, dividir os cenários em vez de adicionar duas tags primárias.
