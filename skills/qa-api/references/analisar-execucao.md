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
