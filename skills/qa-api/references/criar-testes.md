# Criar, ampliar ou refatorar com descoberta

Leia esta referência para implementar uma suíte oficial, acrescentar endpoints/cenários/cobertura ou fazer uma refatoração estrutural que exija descobrir a implementação. Para uma correção estreita e explicitamente autorizada em testes existentes, sem ampliar cobertura e com todas as expectativas resolvidas por contrato local aprovado, use `references/revisar-testes.md`.

## Entradas necessárias

- Escopo pedido pelo usuário.
- Contrato normativo disponível.
- Grafo e lock válidos para localizar a implementação.
- Convenções e infraestrutura Cypress do projeto.
- Ambiente e autorização compatíveis com as mutações previstas.

## Procedimento

1. Resolver divergências de fontes conforme `references/descobrir-backend.md`.
2. Montar uma única matriz de implementação com: operação/endpoint, cenário, classificação, evidência, oráculo, spec de destino, segurança, cleanup e decisão estrutural. Registrar a justificativa adicional quando a divisão divergir dos assets.
3. Classificar cada item relevante do catálogo conforme `references/selecionar-cenarios.md`; não gerar todos os cenários indiscriminadamente.
4. Implementar primeiro o fluxo principal mínimo e confirmar que a infraestrutura funciona.
5. Adicionar cenários de contrato, limites, regras, autenticação e autorização somente quando aplicáveis e sustentados por evidência.
6. Organizar os arquivos conforme `references/organizar-codigo.md`; no manifesto, combinar `preparationFiles`, `resourceCreationFiles` e apenas os cenários condicionais aplicáveis.
7. Aplicar as camadas de oráculo de `references/validar-respostas.md`.
8. Aplicar isolamento, segurança, registro imediato e cleanup conforme `references/seguranca-e-dados.md`.
9. Documentar endpoints, regras e lacunas conforme `references/documentar-contrato.md`.
10. Executar testes, `qa-check` e o relatório estático. Corrigir falhas do teste; manter vermelho o teste que comprova defeito confirmado.

## Regras de implementação

- Usar status exato quando confirmado. Não transformar `[200, 201]` ou `[401, 403]` em contrato permanente.
- Validar persistência após criação ou atualização quando a API permitir reconsulta confiável.
- Validar ausência ou preservação após exclusão ou escrita rejeitada.
- Não afirmar mensagem exata sem fonte contratual.
- Não usar um comportamento observado isoladamente como regra normativa.
- Não alterar dependências ou infraestrutura compartilhada fora do preparo sem autorização.

## Saída

Entregar os testes, a matriz resumida, os comandos executados e uma lista explícita de itens `nao-confirmado`, bloqueios e defeitos observados.
