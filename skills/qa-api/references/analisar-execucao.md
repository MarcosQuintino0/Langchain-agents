# Analisar execução

Leia esta referência ao receber report Cypress, JSON de execução, logs ou pedido de diagnóstico.

## Hierarquia de evidências

1. Report estruturado e artefatos da execução.
2. Código do teste e helpers chamados.
3. Contrato normativo documentado.
4. Backend e persistência, quando necessários para explicar a causa.
5. Hipótese explicitamente marcada quando faltar evidência.

## Procedimento

1. Confirmar origem, horário, ambiente, comando e completude do report.
2. Sanitizar qualquer segredo antes de citar evidências.
3. Separar falha de infraestrutura, defeito do teste, lacuna contratual, dado/ambiente e possível defeito do produto.
4. Inspecionar o teste antes de atribuir a falha ao backend.
5. Inspecionar a implementação somente para confirmar o caminho causal ou resolver divergência material.
6. Não considerar execução verde como prova suficiente: procurar assertions ausentes, status flexível, erro interno exposto, teste pulado e efeitos colaterais não verificados.
7. Atribuir confiança `alta`, `media` ou `baixa` e indicar a evidência que elevaria a confiança.

Classificar como severidade alta quando a falha puder ocultar comportamento incorreto, expor segredo ou deixar efeito material nos dados; média quando reduzir cobertura, força do oráculo ou rastreabilidade; baixa quando afetar apenas manutenção ou clareza.

## Formato da saída

Entregar resumo executivo e problemas numerados. Para cada problema, incluir:

- classificação e severidade;
- teste/endpoint afetado;
- evidência observada;
- expectativa confirmada ou lacuna;
- causa provável e confiança;
- ação recomendada;
- necessidade de reexecução.

Não modificar testes, backend ou configuração durante uma análise sem autorização explícita.
