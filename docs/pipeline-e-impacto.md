# Pipeline e cálculo de impacto

A pipeline tem quatro estágios com os nomes `validar`, `impacto`, `release` e `publicar`. O MR e a `master`
mostram o impacto antes da release; somente uma ação manual na `master` cria a tag. A publicação
continua automática nas tags SemVer quando a flag está habilitada.

## Visão dos jobs

```mermaid
flowchart LR
    V[validar] --> I[calcular-impacto]
    I --> R[release:patch / minor / major<br/>manual, escolha um]
    R --> T[nova pipeline da tag]
    T --> VT[validar]
    VT --> IT[calcular-impacto]
    IT -->|artifact plano-impacto.json| P[publicar-atualizacoes]

    classDef validate fill:#263a82,color:#fff;
    classDef publish fill:#006b78,color:#fff;
    class V validate;
    class P publish;
```

| Job | Quando | Função |
| --- | --- | --- |
| `validar` | MR, branch padrão e tag | Valida o catálogo, confere a conformidade das skills e executa os testes Node. |
| `calcular-impacto` | MR, branch padrão e tag | Compara a última tag com o commit atual e gera um plano auditável. |
| `release:1-patch`, `release:2-minor`, `release:3-major` | branch padrão, manual | Calculam a próxima versão a partir da última tag e criam a tag no commit aprovado. |
| `publicar-atualizacoes` | Tag + flag `true` | Abre branches e MRs nos consumidores selecionados. |

Pipelines são criadas somente para Merge Requests, para a branch padrão e para tags SemVer. Isso
evita executar simultaneamente uma pipeline de branch e outra de MR para o mesmo commit.

O portal MkDocs continua disponível para validação local com `npm run docs:build`, mas não adiciona
uma imagem Python à pipeline de distribuição das skills.

## Como o impacto de skills é calculado

O job lista arquivos alterados entre a tag anterior e a atual.

```text
vX.Y.Z..vX.Y.W
```

Depois aplica regras:

1. arquivo distribuível dentro de `skills/<nome>` marca essa skill;
2. dependentes também são marcados;
3. alteração em `catalog.json` ou no sincronizador marca todas;
4. documentação da plataforma não marca skill;
5. arquivo coberto por `distribution.exclude` executa a CI central, mas não marca consumidores;
6. alteração em consumidor seleciona somente os cadastros modificados.

Exemplo: modificar `skills/skill-a/references/procedimento.md` impacta `skill-a` e também
`skill-b`, pois a referência faz parte da distribuição e `skill-b` depende de `skill-a`. Já um
arquivo coberto por `distribution.exclude` roda a CI central sem marcar consumidor nenhum.

## Impacto de consumidor

Quando `consumers.json` muda, o sincronizador lê a versão nas duas referências Git e compara, por
`projectPath`:

- `defaultBranch`;
- lista de skills, sem depender da ordem.

Consumidor novo ou modificado entra em `consumidoresImpactados`. Remoção não gera publicação porque
o projeto já deixou de ser gerenciado.

## Exemplo de plano

```json
{
  "de": "v1.4.0",
  "ate": "v1.5.0",
  "arquivosAlterados": [
    "skills/skill-a/SKILL.md"
  ],
  "afetaTodas": false,
  "skillsAlteradas": ["skill-a"],
  "skillsImpactadas": ["skill-a", "skill-b"],
  "consumidoresImpactados": [],
  "consumidoresSelecionados": [
    {
      "projectPath": "grupo/projeto-automation",
      "defaultBranch": "develop",
      "skills": ["skill-b"],
      "skillsRelacionadas": ["skill-a", "skill-b"],
      "motivos": ["skill-impactada"]
    }
  ]
}
```

`consumidoresImpactados` registra cadastros novos ou modificados. Já
`consumidoresSelecionados` é a decisão final consumida pelo publicador, incluindo branch, skills e
motivo. Isso permite revisar no primeiro job exatamente quais projetos receberão atualização.
Antes de clonar, o publicador ainda confere cada entrada contra `consumers.json`; um artifact não
pode introduzir projeto, branch ou conjunto de skills fora do cadastro central.

## Seleção final

Um consumidor é publicado quando pelo menos uma condição é verdadeira:

- usa uma skill impactada;
- o próprio cadastro mudou.

```mermaid
flowchart TD
    C[Consumidor] --> S{Usa skill impactada?}
    S -- Sim --> PUB[Selecionar]
    S -- Não --> R{Cadastro mudou?}
    R -- Sim --> PUB
    R -- Não --> IGN[Ignorar]
```

## Simular sem token e sem rede

Primeiro gere um plano:

```powershell
npm run calcular-impacto -- --de v1.4.0 --ate HEAD
```

Depois simule:

```powershell
npm run simular-publicacao -- --versao v1.5.0 --commit local
```

A simulação mostra projeto, branch, destino e skills, mas não clona nem chama GitLab.

## Leitura dos logs

O cálculo apresenta um resumo humano antes da publicação:

```text
=== Impacto da release ===
Comparação: v1.4.0 -> v1.5.0
Skills modificadas diretamente: skill-a
Skills impactadas: skill-a, skill-b
Consumidores selecionados: 1
- grupo/projeto-automation
  Skills relacionadas: skill-a, skill-b
  Motivo: skill-impactada
```

O JSON completo permanece no artifact para automação e auditoria.

## Artifact de publicação

`resultado-publicacao.json` registra para cada projeto:

| `situacao` | Significado |
| --- | --- |
| `mr-criado` | Branch e Merge Request criados nesta execução. |
| `mr-existente` | Já havia MR para essa tag; nada foi duplicado. |
| `mr-recuperado` | A branch existia sem MR e o job criou o MR faltante. |
| `sem-alteracoes` | A sincronização não produziu diferença; nenhum MR foi aberto. |

Cada entrada traz também a branch e a URL do MR, quando disponível.

Use o artifact para auditoria e diagnóstico; não coloque token ou dados sensíveis nele.
