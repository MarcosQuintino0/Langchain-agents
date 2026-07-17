# QA API

<p class="doc-eyebrow">Skill principal para testes de API</p>

Use esta skill quando a tarefa envolve preparar o projeto, criar uma suíte Cypress, revisar testes
existentes ou entender a cobertura. Ela organiza o trabalho, mas não inventa o contrato da API.

<div class="grid cards" markdown>

-   :material-test-tube:{ .lg .middle } __Quero testar uma API nova__

    ---

    Siga o roteiro de descoberta, contrato, massa, cleanup e validações.

    [:octicons-arrow-right-24: Criar a primeira suíte](primeira-suite.md)

-   :material-chart-box-outline:{ .lg .middle } __Quero saber o que falta cobrir__

    ---

    Entenda o relatório estático, seus alertas e seus limites.

    [:octicons-arrow-right-24: Entender cobertura](cobertura.md)

</div>

## Quando usar

- preparar um projeto para testes de API;
- criar ou refatorar suítes Cypress de API;
- revisar cobertura e assertions existentes;
- gerar ou analisar o relatório `qa:cobertura`.

## Próximos passos

- [Criar a primeira suíte](primeira-suite.md): roteiro seguro do contrato à validação.
- [Entender cobertura](cobertura.md): como ler relatórios e lacunas.
- [Problemas comuns](problemas-comuns.md): atalhos de investigação.
- [Manual de referência](manual-uso.md): instalação, fluxo e comandos disponíveis.
- [Integração com Graphify](graphify.md): papel do grafo estrutural e do reindex.
- [Prompts](prompts.md): exemplos curtos de pedidos para a IA.

!!! note
    O Graphify ajuda a localizar o código do backend, mas não substitui a confirmação do contrato
    no código-fonte ou em uma fonte aprovada.
