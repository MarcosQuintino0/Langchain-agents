# Roadmap: evolução futura

!!! warning "Automação de cobertura reservada para a fase 2.2"
    A fase 2.1 da `qa-api` fortalece a matriz e recupera padrões de código sem reconstruir o motor antigo. Esta página descreve automações que só devem voltar depois de validadas em APIs reais.

## Estado atual

A IA lê o backend local, usa Graphify como mapa, inventaria endpoints, aplica o catálogo e cria testes com oráculos fortes e padrões Cypress rastreáveis. A verificação final usa endpoint, categoria e subcaso, separando camada-alvo de camada exercitada, doubles e limites. Quando o consumidor não possui padrão coerente, um scaffold modular fornece client, rotas, payloads, helpers, assertions e specs com imports resolvidos.

## Próximas validações

1. Repetir testes cegos da fase 2.1 em workspaces limpos e sem fornecer diagnósticos anteriores.
2. Medir recall de endpoints, cobertura do catálogo e força dos oráculos.
3. Registrar erros recorrentes observados, sem antecipar mecanismos.
4. Na fase 2.2, adicionar somente guardas que resolvam falhas reproduzidas.

## Fase 2.2: automação futura possível

```mermaid
flowchart LR
    B[Backend] --> A[Agente com qa-api]
    G[Graphify] --> A
    A --> T[Testes gerados]
    T --> C[Comparação com gabarito externo]
    C --> M[Mutantes conhecidos]
    M --> R[Relatório de qualidade]
```

Um eval de agente deve executar uma IA em workspace limpo, sem receber o gabarito. A avaliação externa deve conferir:

- todos os métodos e rotas esperados;
- nenhuma rota inventada;
- categorias obrigatórias;
- oráculos que detectam comportamento errado;
- Cypress compilando e executando;
- backend e dados protegidos.

O eval deve incluir mutantes, como aceitar campo obrigatório ausente, remover autorização, persistir escrita rejeitada ou retornar payload incorreto. Uma suíte só demonstra qualidade quando falha diante desses defeitos.

## Guardrails

- nunca executar em produção;
- não fornecer gabarito ou diagnóstico ao agente avaliado;
- usar branch ou workspace isolado;
- não fazer merge automático;
- preservar secrets e dados;
- comparar múltiplas execuções antes de automatizar gates rígidos.

Não reconstruir uma matriz ou motor de regras apenas por precaução. Primeiro observar uma falha real; depois escolher a menor automação capaz de evitá-la.
