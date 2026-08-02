# QA Agent Skills

<p class="doc-eyebrow">Portal do catálogo central de Qualidade</p>

<p class="doc-lead">Este projeto mantém uma skill uma única vez e entrega a versão correta para
cada automação por meio de um Merge Request revisável.</p>

!!! info "Em uma frase"
    `catalog.json` diz **o que existe**; `consumers.json` diz **quem recebe**; o sincronizador faz a
    cópia; a pipeline abre o MR.

## Escolha o seu caminho

<div class="grid cards" markdown>

-   :material-view-grid-outline:{ .lg .middle } __Conhecer as skills__

    ---

    Veja o que cada skill do catálogo faz, para que serve e quando usar.

    [:octicons-arrow-right-24: Skills disponíveis](skills/index.md)

-   :material-rocket-launch:{ .lg .middle } __Sou novo no projeto__

    ---

    Prepare a máquina, rode as validações e entenda os três arquivos principais.

    [:octicons-arrow-right-24: Primeiros passos](primeiros-passos.md)

-   :material-puzzle-plus:{ .lg .middle } __Quero criar uma skill__

    ---

    Veja nomes, pastas, `SKILL.md`, catálogo, consumidor e testes.

    [:octicons-arrow-right-24: Adicionar uma nova skill](adicionar-nova-skill.md)

-   :material-source-merge:{ .lg .middle } __Quero publicar uma atualização__

    ---

    Acompanhe versão, tag, cálculo de impacto, bot, branch e Merge Request.

    [:octicons-arrow-right-24: Releases e distribuição](releases-e-versionamento.md)

</div>

## O desenho inteiro

```mermaid
flowchart LR
    A[QA altera a fonte] --> V[Validação e testes]
    V --> M[Merge na branch padrão]
    M --> T[Tag vX.Y.Z]
    T --> I[Calcular impacto]
    I --> S[Sincronizar skills]
    S --> MR[Bot abre MR no consumidor]
    MR --> H[Revisão humana]
```

Nenhuma etapa do código faz merge automático no consumidor. A proteção da branch deve continuar
configurada no GitLab.

Se você ainda não sabe por onde começar, siga agora o roteiro de
[Primeiros passos](primeiros-passos.md).
