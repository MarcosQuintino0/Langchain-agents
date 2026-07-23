# Revisar testes

Usar esta referência para avaliar uma suíte existente. Permanecer somente leitura, salvo quando o pedido incluir correção.

Para emitir parecer de cobertura, ler também [descobrir-backend.md](descobrir-backend.md), [catalogo-de-testes.md](catalogo-de-testes.md) e o contrato de matriz em [criar-testes.md](criar-testes.md). Se a revisão estiver explicitamente limitada a estilo ou execução, declarar `cobertura não avaliada`.

## Procedimento

1. Identificar escopo, arquivos, comandos e evidências de execução.
2. Inventariar os endpoints diretamente nas fontes e comparar com os testes existentes.
3. Aplicar o catálogo a cada endpoint, decompor cada categoria por subcaso/alvo e registrar cobertura, não aplicabilidade, bloqueios e pendências com um único estado por linha. Separar a API integrada planejada da camada realmente exercitada e registrar os limites, sem duplicar cenários mecanicamente.
4. Verificar se cada cenário passa pelo gate semântico: fonte, defeito detectado, prova da resposta,
   prova do estado e identidades da ação e da verificação. Tratar comportamento sem fonte como
   expectativa inventada, não como cobertura.
5. Quando não houver padrão coerente do consumidor, verificar os specs-base e rejeitar specs por
   operação. Confirmar que arquivos de capacidade representam capacidades coesas e que validações
   negativas e segurança permanecem nos specs-base.
6. Avaliar cada oráculo conforme [validar-respostas.md](validar-respostas.md).
7. Verificar persistência, ausência de efeito, segurança diferencial, massa discriminante,
   isolamento e cleanup.
8. Verificar cabeçalhos, mensagens dos `expect`, títulos, AAA, rastreabilidade e organização
   conforme [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md), além de dependência entre
   testes, helpers opacos, exports sem consumidor e testes vazios ou ignorados.
9. Quando a arquitetura-base for usada, executar `scripts/validar-suite-gerada.mjs`; o resultado
   estrutural não substitui a revisão semântica.
10. Executar os testes seguros quando isso fizer parte do pedido ou for necessário para comprovar a revisão.
11. Não tratar execução verde como prova suficiente de cobertura ou qualidade.
12. Ao avaliar cobertura, apresentar o inventário final e o checklist compacto por endpoint e
    categoria, referenciando caminho, título exato e prova específica de cada item coberto.
    Distinguir cobertura implementada, cobertura exercitada e suíte aprovada.

## Priorizar achados

- **Alta:** endpoint ausente, teste verde que aceita comportamento errado, vazamento de segredo,
  mutação sem cleanup, autorização ausente, expectativa sem fonte, segurança diferencial sem
  controle positivo, ausência de efeito observada no escopo errado, ordenação sem massa
  discriminante, semântica de repetição inventada, ação não HTTP ou backend falso.
- **Média:** categoria aplicável ausente, assertion fraca, estado não verificado, isolamento
  deficiente, schema permissivo, spec por operação quando a arquitetura-base se aplica, mistura de
  responsabilidades, matriz gerada automaticamente ou organização que oculta o comportamento.
- **Baixa:** nomenclatura, comentário redundante ou melhoria de manutenção sem impacto funcional imediato.

Para cada achado, informar arquivo/linha, evidência, consequência e correção recomendada. Distinguir certeza de hipótese.

## Corrigir

Editar somente quando autorizado. Fazer a menor correção que restaure cobertura e oráculo, executar novamente os testes afetados e relatar decisões contratuais ainda pendentes. Se a correção ampliar endpoints ou cenários, seguir integralmente o fluxo de criação.
