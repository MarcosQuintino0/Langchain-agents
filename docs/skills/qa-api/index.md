# QA API

A `qa-api` é a skill corporativa para **preparar, criar, ampliar, revisar e analisar testes
funcionais de API com Cypress**. Ela ajuda a IA a trabalhar com contrato confirmado, bons oráculos,
rastreabilidade, segurança, persistência e cleanup.

Em termos simples: ela não é um gerador que despeja testes prontos. É um conjunto de instruções,
recursos e verificações que obriga a IA a entender o problema antes de escrever código.

## Para que ela serve

- preparar a infraestrutura Cypress/API de um projeto;
- criar a primeira suíte de um recurso;
- ampliar cobertura sem gerar todos os cenários indiscriminadamente;
- refatorar ou corrigir testes existentes quando houver autorização;
- revisar testes sem editar;
- analisar um report ou uma execução Cypress;
- verificar contrato, tags, cobertura e qualidade com scripts estáticos;
- validar ou regenerar o índice Graphify do backend.

## Quando não usar

| Pedido | Use no lugar |
| --- | --- |
| Fuzzing ou property-based testing | `qa-api-fuzz` |
| Teste de carga ou performance | uma skill específica de performance |
| Fluxo visual de frontend | uma futura `qa-frontend` |
| Automação de API em outro framework | outra skill compatível com esse framework |
| Correção do código do backend | fluxo normal de desenvolvimento do produto |

O fato de um teste usar Cypress não basta: a `qa-api` é para **API**, não para interface de usuário.

## Como ela chega ao projeto

O consumidor declara `qa-api` em `consumers.json`. O catálogo informa que ela depende de
`graphify`, então o sincronizador instala as duas:

```text
.agents/skills/
├── graphify/
└── qa-api/
```

A IA encontra a skill localmente no projeto consumidor. Ela não precisa buscar os arquivos neste
repositório durante o uso.

Quando o produto possui peculiaridades, o consumidor pode versioná-las em
`.agents/context/qa-api.md`. A skill lê esse arquivo antes de escolher o fluxo, sem misturar regras
do produto com o padrão corporativo. Veja [Contexto local dos produtos](../../contexto-local-dos-produtos.md).

## Como ela é acionada

Você pode citar a skill explicitamente:

```text
Use $qa-api para revisar, sem editar, os testes Cypress da API de clientes.
```

Ou fazer um pedido que corresponda claramente à descrição da skill. Citar `$qa-api` reduz
ambiguidade e é o formato recomendado nos exemplos deste portal.

## O fluxo em uma figura

```mermaid
flowchart LR
    P[Pedido do usuário] --> S[SKILL.md escolhe o fluxo]
    S --> R[Referências necessárias]
    R --> E[Contrato + projeto + Graphify quando exigido]
    E --> A[Assets e scripts aplicáveis]
    A --> G[Gates e testes]
    G --> O[Entrega com evidências e lacunas]
```

## Regra mais importante

A skill separa duas coisas:

- **o que deveria acontecer**, vindo de OpenAPI/requisito/regra aprovada;
- **o que a implementação faz hoje**, observado no backend e nas respostas.

Se os dois divergem, o teste não deve ser enfraquecido apenas para ficar verde. A divergência deve
ser registrada como possível defeito ou contrato desatualizado.

## Exemplo rápido

```text
Use $qa-api para criar os testes oficiais da API de clientes. O OpenAPI aprovado está em
docs/openapi.yaml e o backend está em ../crm-backend. Primeiro valide o índice Graphify. Não invente
status ou mensagens; execute qa-check e relate qualquer contrato não confirmado.
```

Antes de usar num projeto novo, leia [Instalação e configuração](configuracao.md). Para entender por
que a skill ficou menor sem perder as regras, veja [Como funciona](como-funciona.md). Para copiar
prompts prontos, vá para [Como usar](como-usar.md).
