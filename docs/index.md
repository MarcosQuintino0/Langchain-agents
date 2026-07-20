# QA Agent Skills

<p class="doc-eyebrow">Portal do catálogo central de Qualidade</p>

<p class="doc-lead">Aqui você encontra o desenho completo da solução: onde as skills vivem,
como cada automação recebe somente o que usa, por que existe um lock, como a pipeline escolhe os
projetos afetados e como o QA Skills Bot abre Merge Requests sem tocar diretamente em
<code>develop</code> ou <code>master</code>.</p>

<div class="status-line">
  <span class="status-pill">Catálogo central</span>
  <span class="status-pill">Sincronização seletiva</span>
  <span class="status-pill">Release SemVer</span>
  <span class="status-pill">MR automático</span>
</div>

!!! info "A ideia em uma frase"
    O time mantém a skill uma única vez neste repositório; a pipeline copia a versão certa para
    cada projeto consumidor e entrega a mudança em um Merge Request revisável.

<div class="grid cards" markdown>

-   :material-rocket-launch:{ .lg .middle } __Quero começar__

    ---

    Prepare Node.js, Python e MkDocs, valide o catálogo e abra este portal localmente.

    [:octicons-arrow-right-24: Primeiros passos](primeiros-passos.md)

-   :material-sitemap-outline:{ .lg .middle } __Quero entender o desenho__

    ---

    Veja os três repositórios, os limites de responsabilidade e o caminho de uma release.

    [:octicons-arrow-right-24: Arquitetura completa](arquitetura.md)

-   :material-tools:{ .lg .middle } __Preciso operar o catálogo__

    ---

    Atualize uma skill, cadastre um consumidor, valide e prepare uma nova versão.

    [:octicons-arrow-right-24: Guia prático](guia-pratico.md)

-   :material-robot-outline:{ .lg .middle } __Quero entender o robô__

    ---

    Acompanhe service account, token, tag protegida, cálculo de impacto, branch e MR.

    [:octicons-arrow-right-24: Publicação automática](publicacao-automatica.md)

</div>

## O fluxo inteiro, sem mistério

```mermaid
flowchart LR
    QA[QA altera uma skill] --> MR1[MR no qa-agent-skills]
    MR1 --> MAIN[master central]
    MAIN --> TAG[Tag vX.Y.Z]
    TAG --> CI[Pipeline calcula impacto]
    CI --> BOT[QA Skills Bot]
    BOT --> B1[Branch automática no consumidor]
    B1 --> MR2[MR para develop ou master]
    MR2 --> REVIEW[Revisão humana]
    REVIEW --> AI[Skill disponível para Duo, Codex ou Claude]

    classDef central fill:#263a82,color:#fff,stroke:#7da2ff;
    classDef bot fill:#006b78,color:#fff,stroke:#52d6e7;
    class MAIN,TAG,CI central;
    class BOT,B1 bot;
```

<p class="architecture-caption">Nenhuma etapa automática faz merge no projeto consumidor.</p>

## O que esta solução resolve

Antes do catálogo central, cada automação podia carregar uma cópia própria das skills. Com dez ou
quinze repositórios, uma correção em `qa-api` exigiria repetir a mesma atualização várias vezes.
Além do trabalho, as cópias começariam a divergir: um projeto teria uma regra nova, outro ainda
usaria uma instrução antiga e ninguém saberia com segurança qual era a versão oficial.

O catálogo resolve isso com quatro decisões simples:

| Decisão | Resultado prático |
| --- | --- |
| Uma única origem oficial | A skill é mantida em `qa-agent-skills/skills`. |
| Cadastro central de consumidores | Cada automação declara somente as skills que realmente usa. |
| Cópia gerenciada com lock | O consumidor sabe versão, origem, arquivos e hashes instalados. |
| Entrega por Merge Request | Toda atualização continua visível, revisável e reversível. |

## O que esta solução não é

- não é plugin de Codex, Claude ou GitLab Duo;
- não é pacote npm publicado em registry;
- não é Git submodule;
- não exige que a IA busque conteúdo em outro repositório durante o uso;
- não dá ao robô permissão para fazer merge;
- não mistura código de produto com instruções corporativas de QA.

## Onde continuar

Se você chegou agora, siga [Primeiros passos](primeiros-passos.md). Para uma visão técnica, vá para
[Arquitetura](arquitetura.md). Se o objetivo é executar uma tarefa real, o
[Guia prático](guia-pratico.md) organiza os procedimentos por cenário.
