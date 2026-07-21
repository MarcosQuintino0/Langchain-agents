# Roadmap: evolução futura

!!! warning "Não implementado"
    Esta página descreve ideias e critérios, não funcionalidades disponíveis hoje.

A distribuição central está pronta. Um próximo objetivo mencionado pelo time é identificar APIs sem
testes e ajudar a gerar cobertura. Isso exige guardrails adicionais; não deve ser apenas “deixar a
IA escrever qualquer teste na pipeline”.

## Visão da próxima fase

```mermaid
flowchart LR
    B[Backend] --> DISC[Descoberta de APIs]
    A[Automação existente] --> COV[Inventário de cobertura]
    DISC --> GAP[Comparar API x testes]
    COV --> GAP
    GAP --> PLAN[Plano de cenários faltantes]
    PLAN --> GEN[Geração assistida]
    GEN --> CHECK[Lint, testes, contrato e revisão]
    CHECK --> MR[Merge Request, nunca merge automático]
```

## Etapas recomendadas

### 1. Inventário confiável

Mapear endpoints do backend com Graphify/OpenAPI e mapear testes existentes sem executar escrita no
produto.

### 2. Critério de ausência

“Arquivo não encontrado” não significa necessariamente “API sem teste”. É preciso relacionar
método, rota, cenário, contrato e evidência.

### 3. Priorização

Ordenar lacunas por risco:

- autenticação e autorização;
- operações destrutivas;
- dados sensíveis;
- regras financeiras ou críticas;
- maior uso ou histórico de defeitos.

### 4. Geração em branch isolada

A IA cria código em branch própria. Nenhuma pipeline deve executar testes mutáveis em produção ou
mesclar automaticamente.

### 5. Validação humana

QA revisa contrato, massa, cleanup, ambiente e valor do cenário. O backend continua como fonte de
evidência, não como autorização para inventar comportamento.

## O que já pode ser reutilizado

- service account e modelo de MR;
- tags protegidas e segredos do projeto central;
- seleção por consumidor;
- skills `qa-api`, `qa-api-fuzz` e Graphify;
- profiles locais;
- lock e rastreabilidade de versão.

## Guardrails obrigatórios

- ambiente permitido explicitamente;
- nenhum segredo em prompt ou artifact;
- modo read-only como padrão de descoberta;
- confirmação antes de testes que escrevem;
- cleanup verificável;
- limite de escopo por API;
- MR com evidências e sem auto-merge;
- auditoria do modelo, skill e commit usados.

## Critério de pronto da fase futura

Uma primeira versão só deveria ser considerada pronta quando conseguir:

1. detectar uma lacuna conhecida numa fixture;
2. não classificar teste existente como ausente;
3. gerar mudança somente no consumidor correto;
4. passar validações locais sem chamar ambiente real;
5. abrir MR revisável;
6. produzir relatório claro de decisões e limitações.
