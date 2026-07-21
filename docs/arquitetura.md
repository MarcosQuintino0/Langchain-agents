# Arquitetura

Esta página mostra a solução como sistema, não apenas como um conjunto de scripts. O ponto mais
importante é separar **autoria**, **distribuição** e **uso**.

## Visão de contexto

```mermaid
flowchart TB
    subgraph CENTRAL[Repositório qa-agent-skills]
        SK[skills/]
        CAT[catalog.json]
        CON[consumers.json]
        SYNC[sincronizador]
        PUB[publicador]
        PIPE[pipeline de release]
    end

    subgraph BACKEND[Repositório backend]
        CODE[Código da aplicação]
        GRAPH[Grafo e evidências]
    end

    subgraph CONSUMER[Repositório de automação]
        TESTS[Testes Cypress]
        LOCAL[.agents/skills]
        LOCK[skills.lock.json]
        CONTEXT[.agents/context]
        CONFIG[Profiles e configuração local]
    end

    QA[QAs mantenedores] --> SK
    SK --> CAT
    CON --> PIPE
    CAT --> PIPE
    PIPE --> SYNC
    SYNC --> PUB
    PUB -->|branch + MR| LOCAL
    PUB --> LOCK
    CODE -->|somente leitura e análise| TESTS
    CODE --> GRAPH
    LOCAL --> AI[GitLab Duo / Codex / Claude]
    CONTEXT --> AI
    GRAPH --> AI
    CONFIG --> AI
    AI --> TESTS
```

## Três responsabilidades, três lugares

| Camada | Responsabilidade | Quem altera |
| --- | --- | --- |
| Catálogo central | Padrões corporativos, dependências e distribuição. | QAs mantenedores autorizados. |
| Consumidor de automação | Testes, profiles, massa e particularidades do produto. | Time de QA do produto. |
| Backend | Implementação real usada como evidência para criar os testes. | Desenvolvedores; QAs consultam. |

Misturar essas camadas causa manutenção duplicada. Uma rota específica do CRM não pertence à skill
genérica; uma regra de qualidade válida para todas as APIs não deve ficar escondida só no CRM.

## Fluxo de autoria

```mermaid
sequenceDiagram
    actor QA as QA mantenedor
    participant F as Branch de trabalho
    participant M as master central
    participant T as Testes
    participant D as MkDocs

    QA->>F: altera skill, cadastro ou ferramenta
    QA->>T: npm run validar + npm test
    QA->>D: mkdocs build --strict
    QA->>F: commit e push
    F->>M: Merge Request revisado
    M-->>QA: mudança disponível para release
```

## Fluxo de distribuição

```mermaid
sequenceDiagram
    actor R as Responsável pela release
    participant G as GitLab qa-agent-skills
    participant C as calcular-impacto
    participant P as publicar-atualizacoes
    participant B as QA Skills Bot
    participant A as Projeto consumidor
    actor Q as QA do produto

    R->>G: executa criar-release manual na master
    G->>G: cria tag vX.Y.Z no SHA validado
    G->>C: tag inicia pipeline e compara versões
    C-->>P: plano-impacto.json
    P->>B: usa token protegido
    B->>A: clona defaultBranch
    B->>A: cria automation/qa-skills-vX.Y.Z
    B->>A: push somente da branch automática
    B->>A: abre MR para defaultBranch
    Q->>A: revisa e decide o merge
```

## Limites de segurança

O token existe somente como variável protegida do projeto central. Projetos consumidores não
recebem esse segredo. Eles recebem apenas arquivos versionados por MR.

```mermaid
flowchart LR
    SECRET[Token oculto] --> JOB[Job protegido]
    JOB --> BOT[Service account]
    BOT -->|Developer| FEATURE[Branch automation/*]
    FEATURE --> MR[Merge Request]
    MR -.->|exige decisão humana| TARGET[develop/master]

    BOT -. o código não solicita merge .-> TARGET
```

O papel `Developer` permite criar a branch e o MR nas configurações esperadas. A garantia de que o
bot não fará merge combina dois controles: o publicador não possui chamada de merge e a branch de
destino deve exigir a revisão/aprovação definida no GitLab.

## Estrutura do repositório central

```text
qa-agent-skills/
├── skills/                         # conteúdo oficial
│   ├── graphify/
│   ├── qa-api/
│   └── qa-api-fuzz/
├── docs/                           # este portal
├── scripts/
│   ├── sincronizar-skills.mjs      # arquivos locais e impacto
│   ├── criar-release.mjs           # valida versão e cria a tag pela API
│   └── publicar-atualizacoes.mjs   # Git e API do GitLab
├── tests/                          # fixtures isoladas, sem GitLab real
├── catalog.json                    # skills e dependências
├── consumers.json                  # consumidores e destino dos MRs
├── mkdocs.yml                      # navegação e tema
├── requirements-docs.txt           # dependências Python
├── package.json                    # comandos Node e versão
└── .gitlab-ci.yml                  # validar, impacto, release e publicar
```

## Decisões arquiteturais

### Por que cópia e não link

A IA precisa encontrar as skills dentro do contexto do projeto consumidor. Um link externo depende
do cliente, de acesso de rede e de suporte específico da ferramenta. A cópia local funciona para
Duo, Codex e Claude e continua disponível offline.

### Por que não submodule

Submodule apontaria para um repositório inteiro e exigiria atualização de ponteiro em cada
consumidor. Também não resolve naturalmente a seleção: um projeto frontend não deveria carregar
todas as skills de API.

### Por que não npm

As skills são arquivos lidos pela IA, não uma biblioteca JavaScript executada pelo produto. Um
pacote npm adicionaria registry, autenticação, instalação e extração sem melhorar o uso final.

### Por que Merge Request

O MR deixa claro o que mudou, preserva revisão humana, permite pipeline do consumidor e respeita
branch protegida. Automação aqui significa remover trabalho repetitivo, não remover governança.
