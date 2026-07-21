# Revisar testes

Leia esta referência para avaliar uma suíte existente. Permanecer em modo somente leitura, salvo pedido explícito para corrigir.

## Procedimento

1. Identificar escopo, arquivos, comandos disponíveis e evidências de execução.
2. Ler o contrato documentado e conferir se tags, títulos e assertions dizem a mesma coisa.
3. Avaliar força do oráculo conforme `references/validar-respostas.md`.
4. Conferir cobertura do catálogo, regras declaradas, endpoints e lacunas justificadas.
5. Verificar estrutura, abstrações e rastreabilidade conforme `references/organizar-codigo.md` e `references/documentar-contrato.md`.
6. Verificar isolamento, segurança, cleanup e restauração conforme `references/seguranca-e-dados.md`.
7. Executar `qa-check` e, quando seguro, os testes e o relatório estático.
8. Inspecionar backend somente quando uma expectativa material continuar não resolvida.

## Priorizar achados

- **Alta**: teste verde que aceita comportamento errado, vazamento de segredo, mutação sem cleanup, autorização ausente, contrato inventado ou código de teste que não executa.
- **Média**: cobertura aplicável ausente, assertion fraca, schema excessivamente permissivo/fechado, rastreabilidade quebrada ou abstração duplicada.
- **Baixa**: nomenclatura, comentário redundante, organização ou melhoria de manutenção sem risco funcional imediato.

Para cada achado, informar arquivo/linha, evidência, consequência e correção recomendada. Distinguir certeza de hipótese.

## Modo de correção

Somente editar quando o usuário pedir correção ou quando “revisar e corrigir” estiver explícito. Nesse modo, aplicar correções estreitas, executar novamente os gates e relatar qualquer comportamento que dependa de uma decisão contratual do usuário. Um contrato local aprovado e completo basta quando ele resolve todas as expectativas usadas e a mudança não amplia cobertura; não exigir Graphify apenas por reorganizar ou fortalecer esses testes. Se for necessário acrescentar endpoint, cenário ou cobertura, ou descobrir a implementação para resolver uma expectativa material, migrar para o fluxo de criação e aplicar seu gate de backend.
