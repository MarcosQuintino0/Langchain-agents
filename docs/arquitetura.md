# Arquitetura

Esta página mostra a solução como sistema, não apenas como um conjunto de scripts. O ponto mais
importante é separar **autoria**, **distribuição** e **uso**.

## Visão de contexto

```mermaid
flowchart TB
    QA[QAs mantenedores]

    subgraph CENTRAL[Repositório qa-agent-skills]
        SK[skills/]
        CAT[catalog.json<br/>consumers.json]
        VAL[Validação<br/>catálogo + conformidade + testes]
        PIPE[Pipeline de release]
        SYNC[Sincronizador]
        PUB[Publicador]
    end

    subgraph CONSUMER[Repositório de automação]
        LOCAL[.agents/skills]
        LOCK[skills.lock.json]
        CONTEXT[.agents/context]
        WORK[Automação do produto]
    end

    QA -->|edita| SK
    QA -->|cadastra| CAT
    SK --> VAL
    CAT --> VAL
    VAL -->|só passa se aprovado| PIPE
    PIPE --> SYNC
    SYNC -->|projeção distribuída| PUB
    PUB -->|branch + MR| LOCAL
    PUB --> LOCK

    LOCAL --> AI[Agente de IA]
    CONTEXT -->|especializa| AI
    AI --> WORK
```

Três leituras importantes desse desenho:

- **a validação fica entre a autoria e a release**: nada chega ao consumidor sem passar por ela;
- **o publicador só cria branch e MR**, nunca faz merge — a decisão final é de uma pessoa no
  repositório consumidor;
- **o contexto local não vem do catálogo**: ele nasce e vive no consumidor, e apenas especializa o
  que a skill genérica já define.

## Três responsabilidades, três lugares

| Camada | Responsabilidade | Quem altera |
| --- | --- | --- |
| Catálogo central | Padrões corporativos, dependências e distribuição. | QAs mantenedores autorizados. |
| Consumidor de automação | Testes, profiles, massa e particularidades do produto. | Time de QA do produto. |
| Backend | Implementação real usada como evidência para criar os testes. | Desenvolvedores; QAs consultam. |

Misturar essas camadas causa manutenção duplicada. Uma rota específica de um produto não pertence à
skill genérica; uma regra de qualidade válida para todos os produtos não deve ficar escondida dentro
de um consumidor só.

## Fluxo de autoria

```mermaid
sequenceDiagram
    actor QA as QA mantenedor
    participant F as Branch de trabalho
    participant M as master central
    participant T as Testes
    participant D as MkDocs

    QA->>F: altera skill, cadastro ou ferramenta
    QA->>T: npm run validar
    QA->>T: npm run validar:skills
    QA->>T: npm test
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

    R->>G: escolhe patch, minor ou major na master
    G->>G: calcula da última tag e cria vX.Y.Z no SHA validado
    G->>C: tag inicia pipeline e compara versões
    C-->>P: plano-impacto.json
    Note over P: só executa se QA_SKILLS_PUBLISH_ENABLED = true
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
    MR -.->|exige decisão humana| TARGET[branch de destino]
```

O papel `Developer` permite criar a branch e o MR nas configurações esperadas. A garantia de que o
bot não fará merge combina dois controles: o publicador não possui chamada de merge e a branch de
destino deve exigir a revisão/aprovação definida no GitLab.

## Estrutura do repositório central

```text
qa-agent-skills/
├── skills/                         # conteúdo oficial, uma pasta por skill
├── docs/                           # este portal
├── scripts/
│   ├── sincronizar-skills.mjs      # arquivos locais e impacto
│   ├── validar-skill.mjs           # conformidade das skills com o padrão
│   ├── criar-release.mjs           # calcula a versão da última tag e cria a tag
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
consumidor. Também não resolve naturalmente a seleção: cada consumidor deve receber somente as
skills que declara, e não o catálogo inteiro.

### Por que não npm

As skills são arquivos lidos pela IA, não uma biblioteca JavaScript executada pelo produto. Um
pacote npm adicionaria registry, autenticação, instalação e extração sem melhorar o uso final.

### Por que Merge Request

O MR deixa claro o que mudou, preserva revisão humana, permite pipeline do consumidor e respeita
branch protegida. Automação aqui significa remover trabalho repetitivo, não remover governança.
