# QA Agent Skills

<p class="doc-eyebrow">Portal do catálogo central de Qualidade</p>

<p class="doc-lead">Este projeto mantém uma skill uma única vez e entrega a versão correta para
cada automação por meio de um Merge Request revisável.</p>

!!! info "Em uma frase"
    `catalog.json` diz **o que existe**; `consumers.json` diz **quem recebe**; o sincronizador faz a
    cópia; a pipeline abre o MR.

## Escolha o seu caminho

<div class="grid cards" markdown>

-   :material-rocket-launch:{ .lg .middle } __Sou novo no projeto__

    ---

    Prepare a máquina, rode as validações e entenda os três arquivos principais.

    [:octicons-arrow-right-24: Primeiros passos](primeiros-passos.md)

-   :material-puzzle-plus:{ .lg .middle } __Quero criar uma skill__

    ---

    Veja nomes, pastas, `SKILL.md`, `agents/openai.yaml`, catálogo, consumidor e testes.

    [:octicons-arrow-right-24: Adicionar uma nova skill](adicionar-nova-skill.md)

-   :material-api:{ .lg .middle } __Quero usar a QA API__

    ---

    Entenda o que ela faz, como funciona, o que configurar e quais prompts usar.

    [:octicons-arrow-right-24: Guia da QA API](skills/qa-api/index.md)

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

## Os três arquivos que evitam quase toda confusão

| Arquivo | Pergunta que responde | Exemplo |
| --- | --- | --- |
| `skills/qa-api/SKILL.md` | Como a IA deve executar essa capacidade? | Rotear criação, revisão ou análise. |
| `catalog.json` | Quais skills existem e de quais dependem? | `qa-api` depende de `graphify`. |
| `consumers.json` | Qual projeto recebe qual skill e em qual branch? | Cada automação declara suas skills diretas e a branch real. |

!!! warning "É `consumers.json`, no plural"
    O projeto não lê `consumer.json`. Usar o nome singular cria um arquivo ignorado pelos scripts.

## Onde cada tipo de conteúdo deve ficar

| Conteúdo | Lugar |
| --- | --- |
| Instrução genérica usada pela IA | `skills/<nome>/SKILL.md` ou `references/` |
| Template, schema ou arquivo copiável | `skills/<nome>/assets/` |
| Verificação determinística | `skills/<nome>/scripts/` |
| Cenário de avaliação da própria skill | `skills/<nome>/evals/` e, se não for runtime, `distribution.exclude` |
| Manual para pessoas | `docs/skills/<nome>/` |
| Regra específica de um produto | Projeto consumidor, fora da skill genérica |

## O que esta solução não é

- não é pacote npm ou Git submodule;
- não busca instruções na rede durante o uso normal;
- não transforma comportamento observado em contrato automaticamente;
- não dá ao bot autorização para alterar backend ou configuração de produto;
- não elimina revisão humana.

Se você ainda não sabe por onde começar, siga agora o roteiro de
[Primeiros passos](primeiros-passos.md).
