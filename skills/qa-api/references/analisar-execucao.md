# Analisar execução

Usar esta referência ao receber report Cypress, JSON, logs ou pedido de diagnóstico.

## Hierarquia de evidências

1. Report estruturado e artefatos da execução.
2. Código do teste e helpers realmente chamados.
3. Expectativa confirmada.
4. Backend e persistência, quando necessários para explicar a causa.
5. Hipótese explicitamente marcada.

## Procedimento

1. Confirmar origem, horário, ambiente, comando e completude do report.
2. Sanitizar qualquer segredo antes de citar evidências.
3. Separar infraestrutura, defeito do teste, lacuna de expectativa, problema de massa/ambiente e possível defeito do produto.
4. Inspecionar ação e oráculo do teste antes de atribuir a falha ao backend.
5. Verificar se uma execução verde esconde assertion fraca, teste ignorado ou efeito não validado.
6. Atribuir confiança `alta`, `média` ou `baixa` e indicar a evidência que aumentaria a confiança.

Entregar resumo e problemas numerados com classificação, endpoint, evidência, causa provável, ação recomendada e necessidade de reexecução. Não modificar arquivos sem autorização.

## Quando a conclusão for defeito do produto

Este é o único momento em que `@bug` pode ser aplicada: só a execução confirma o que a leitura do
backend levantou como suspeita.

1. **Manter a assertion como está.** Ela descreve o contrato, e o contrato não mudou por causa do
   defeito.
2. **Marcar o `it` com `@bug`** e a linha `// bug:` dizendo o que o contrato exige e o que a API faz
   hoje, conforme [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md).
3. **Relatar o defeito** no fechamento, com endpoint, cenário e evidência.

Um `it` que ficou verde porque a assertion foi rebaixada ao comportamento defeituoso é pior que o
vermelho: ele registra o defeito como se fosse o contrato, e a próxima pessoa passa a tratar o erro
como esperado.

Encontrar defeito é entrega, não fracasso. Uma suíte verde que esconde defeito vale menos que uma
suíte vermelha honesta — e a marcação é o que permite ao time distinguir, na execução seguinte, o
vermelho já conhecido da regressão nova.
