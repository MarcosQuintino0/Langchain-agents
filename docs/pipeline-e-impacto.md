# Pipeline e cálculo de impacto

A pipeline tem quatro estágios com os nomes `validar`, `impacto`, `release` e `publicar`. O MR e a `master`
mostram o impacto antes da release; somente uma ação manual na `master` cria a tag. A publicação
continua automática nas tags SemVer quando a flag está habilitada.

## Visão dos jobs

```mermaid
flowchart LR
    V[validar] --> I[calcular-impacto]
    I --> R[criar-release manual]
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
| `validar` | MR, branch padrão e tag | Valida catálogo, dependências e executa os testes Node. |
| `calcular-impacto` | MR, branch padrão e tag | Compara a última tag com o commit atual e gera um plano auditável. |
| `criar-release` | branch padrão, manual | Valida a versão e cria a tag no commit aprovado. |
| `publicar-atualizacoes` | Tag + flag `true` | Abre branches e MRs nos consumidores selecionados. |

Pipelines são criadas somente para Merge Requests, para a branch padrão e para tags SemVer. Isso
evita executar simultaneamente uma pipeline de branch e outra de MR para o mesmo commit.

O portal MkDocs continua disponível para validação local com `npm run docs:build`, mas não adiciona
uma imagem Python à pipeline de distribuição das skills.

## Como o impacto de skills é calculado

O job lista arquivos alterados entre a tag anterior e a atual.

```text
v1.2.1..v1.3.0
```

Depois aplica regras:

1. arquivo distribuível dentro de `skills/<nome>` marca essa skill;
2. dependentes também são marcados;
3. alteração em `catalog.json` ou no sincronizador marca todas;
4. documentação da plataforma não marca skill;
5. arquivo coberto por `distribution.exclude` executa a CI central, mas não marca consumidores;
6. alteração em consumidor seleciona somente os cadastros modificados.

Exemplo: modificar `skills/qa-api/references/catalogo-de-testes.md` impacta `qa-api` e
`qa-api-fuzz`, pois a referência faz parte da distribuição e `qa-api-fuzz` depende de `qa-api`.
Arquivos cobertos por `distribution.exclude` continuam disponíveis para outras skills que adotem
essa configuração, embora a `qa-api` atual não possua evals internos excluídos.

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
  "de": "v1.2.1",
  "ate": "v1.3.0",
  "arquivosAlterados": [
    "skills/qa-api/SKILL.md"
  ],
  "afetaTodas": false,
  "skillsAlteradas": ["qa-api"],
  "skillsImpactadas": ["qa-api", "qa-api-fuzz"],
  "consumidoresImpactados": [],
  "consumidoresSelecionados": [
    {
      "projectPath": "nexdom/.../crm-backend-e2e-cypress",
      "defaultBranch": "develop",
      "skills": ["qa-api", "qa-api-fuzz"],
      "skillsRelacionadas": ["qa-api", "qa-api-fuzz"],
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
npm run calcular-impacto -- --de v1.2.1 --ate HEAD
```

Depois simule:

```powershell
npm run simular-publicacao -- --versao v1.3.0 --commit local
```

A simulação mostra projeto, branch, destino e skills, mas não clona nem chama GitLab.

## Leitura dos logs

O cálculo apresenta um resumo humano antes da publicação:

```text
=== Impacto da release ===
Comparação: v1.2.1 -> v1.3.0
Skills modificadas diretamente: qa-api
Skills impactadas: qa-api, qa-api-fuzz
Consumidores selecionados: 1
- nexdom/.../crm-backend-e2e-cypress
  Skills relacionadas: qa-api, qa-api-fuzz
  Motivo: skill-impactada
```

O JSON completo permanece no artifact para automação e auditoria.

## Artifact de publicação

`resultado-publicacao.json` registra para cada projeto:

- `mr-criado`;
- `mr-existente`;
- `sem-alteracoes`;
- recuperação de branch;
- URL do MR quando disponível.

Use o artifact para auditoria e diagnóstico; não coloque token ou dados sensíveis nele.
