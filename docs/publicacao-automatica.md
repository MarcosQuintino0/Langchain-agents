# Publicação automática

A publicação automática transforma uma tag do catálogo em Merge Requests nos consumidores
afetados. A pipeline nunca faz merge e nunca envia commit direto para a branch de integração.

## Pré-requisitos

- service account `@qa-skills-bot` criada no grupo apropriado;
- token pessoal da service account com escopo `api`;
- bot como `Developer` em cada consumidor autorizado;
- tags `v*` protegidas no projeto central;
- service account autorizada a criar as tags protegidas `v*` no projeto central;
- token armazenado somente no `qa-agent-skills`;
- `QA_SKILLS_PUBLISH_ENABLED=true`;
- branch de destino existente e protegida no consumidor.

## Service account, sem confusão

A service account aparece como usuário técnico, mas não representa uma pessoa. O GitLab gera
identidade e e-mail `noreply`; a pipeline autentica com token.

```text
Nome: QA Skills Bot
Username: qa-skills-bot
Papel no consumidor: Developer
```

Nos consumidores, ela não precisa de `Maintainer`, `Owner`, senha humana ou caixa de e-mail. No
catálogo central, precisa somente estar incluída entre as identidades autorizadas a criar `v*`.

O publicador usa o acesso para clonar, criar `automation/*`, fazer push nessa branch e abrir o MR.
Ele não chama a API de merge. A branch de destino e as aprovações devem continuar protegidas no
GitLab.

## Variáveis do projeto central

### Token secreto

```text
Key: QA_SKILLS_BOT_TOKEN
Type: Variable
Environment: All
Visibility: Masked and hidden
Protected: Sim
Expand variable reference: Não
```

### Chave de ativação

```text
Key: QA_SKILLS_PUBLISH_ENABLED
Value: true
Type: Variable
Environment: All
Visibility: Visible
Protected: Sim
Expand variable reference: Não
```

A flag não é segredo. A variável do projeto sobrescreve o valor seguro `false` do YAML.

### Prefixo opcional de branch

O publicador reconhece `QA_SKILLS_BRANCH_PREFIX`. Sem essa variável, usa
`automation/qa-skills-` e cria nomes como `automation/qa-skills-v1.3.0`.

Normalmente não configure essa variável. Se a convenção corporativa exigir outro prefixo, ele deve
usar somente letras, números, `.`, `_`, `/` e `-`, sem `..`. Trocar o prefixo muda a chave de
idempotência da publicação e precisa ser uma decisão consciente.

As variáveis `CI_COMMIT_TAG`, `CI_COMMIT_SHA`, `CI_API_V4_URL`, `CI_SERVER_URL`, `CI_PROJECT_ID`,
`CI_COMMIT_BRANCH` e `CI_DEFAULT_BRANCH` são fornecidas pelo GitLab CI; não crie cópias manuais.

!!! danger "Nunca coloque o token no arquivo YAML"
    Um token commitado entra no histórico, mesmo que seja removido depois. Revogue imediatamente
    qualquer token exposto.

## Por que o token fica no projeto e não no grupo Qualidade

Variável de grupo é herdada por todos os projetos descendentes. Somente a pipeline central precisa
do token, então o menor escopo é o projeto `qa-agent-skills`.

```mermaid
flowchart LR
    TOKEN[Token no projeto central] --> PIPE[Pipeline de release]
    PIPE --> OK[Consumidores autorizados]
    PIPE -. sem variável .-> OTHER[Outros projetos do grupo]
```

## Execução de uma release

```mermaid
sequenceDiagram
    actor QA as QA responsável
    participant MR as Merge Request central
    participant MASTER as Pipeline master
    participant REL as botão de release
    participant TAG as Tag protegida
    participant IMP as calcular-impacto
    participant ART as plano-impacto.json
    participant PUB as publicar-atualizacoes
    participant BOT as QA Skills Bot
    participant CONS as Consumidor

    QA->>MR: revisa skills e código
    MR->>MASTER: merge aprovado
    MASTER->>IMP: valida e calcula impacto
    QA->>REL: escolhe patch, minor ou major
    REL->>TAG: cria vX.Y.Z no SHA validado
    TAG->>IMP: inicia pipeline
    IMP->>ART: skills + consumidores impactados
    ART->>PUB: artifact do job anterior
    PUB->>BOT: token protegido
    BOT->>CONS: clone da defaultBranch
    BOT->>CONS: branch automation/qa-skills-vX.Y.Z
    BOT->>CONS: commit somente de .agents/skills e lock
    BOT->>CONS: abre MR
```

## Resultado esperado do job

```json
{
  "modo": "execucao",
  "versao": "v1.3.0",
  "publicacoes": [
    {
      "projeto": "grupo/projeto-automation",
      "situacao": "mr-criado",
      "branch": "automation/qa-skills-v1.3.0",
      "mergeRequest": "https://gitlab.com/.../merge_requests/2"
    }
  ]
}
```

O JSON completo fica no artifact `resultado-publicacao.json` por 30 dias.

## Idempotência e recuperação

O nome da branch é determinístico por tag. Isso evita duplicação.

```mermaid
stateDiagram-v2
    [*] --> SemBranch
    SemBranch --> MRaberto: cria branch, push e MR
    MRaberto --> MRaberto: nova execução não duplica
    SemBranch --> BranchSemMR: falha depois do push
    BranchSemMR --> MRaberto: nova execução recupera
    MRaberto --> Mesclado: revisão humana
    MRaberto --> Fechado: decisão humana
    Mesclado --> [*]
    Fechado --> [*]
```

- MR aberto: o job reconhece e não cria outro;
- branch existente sem MR: o job cria o MR faltante;
- MR fechado ou mesclado: o estado é respeitado;
- sincronização sem diferença: nenhum MR é criado.

## Revisão do MR consumidor

Confirme:

- source `automation/qa-skills-vX.Y.Z`;
- target igual ao `defaultBranch` cadastrado;
- autor `QA Skills Bot`;
- somente `.agents/skills` e `.agents/skills.lock.json` preparados pelo bot;
- release e commit corretos no lock;
- pipeline do consumidor, quando existir, verde;
- nenhuma alteração inesperada em configuração local.

## Rotação e revogação

O token tem expiração. Antes da data:

1. crie novo token na mesma service account;
2. atualize `QA_SKILLS_BOT_TOKEN` no projeto central;
3. faça uma execução controlada;
4. revogue o token anterior;
5. registre nova data de rotação.

Não é possível editar escopos de um token existente. Para mudar escopo, crie outro e substitua.
