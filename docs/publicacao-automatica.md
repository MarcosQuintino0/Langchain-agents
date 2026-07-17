# Publicação automática no GitLab

Este guia descreve as configurações que devem ser feitas manualmente no GitLab para a pipeline
abrir Merge Requests nos projetos consumidores.

O código do repositório não cria contas, tokens, membros ou regras de proteção. A publicação também
fica desabilitada por padrão até o final deste procedimento.

## Como o publicador trabalha

Para cada release SemVer:

1. lê `plano-impacto.json`;
2. consulta `consumers.json`;
3. seleciona projetos que usam uma skill impactada ou tiveram seu cadastro modificado;
4. cria uma branch `automation/qa-skills-<versão>` no consumidor;
5. sincroniza `.agents/skills` e `skills.lock.json`;
6. cria um commit;
7. abre um Merge Request para a `defaultBranch` configurada no consumidor.

O publicador nunca envia commits diretamente para a branch de destino e nunca faz merge automático.
Por exemplo, no CRM ele cria a branch automática a partir de `develop` e abre o Merge Request para
`develop`.

## Opção recomendada: service account

Peça a um Owner do grupo principal da empresa para criar uma service account. No GitLab.com, a
criação de service accounts de grupo exige permissão de Owner no grupo principal.

Sugestão de identidade:

```text
Nome: QA Skills Bot
Username: qa-skills-bot
```

Depois, adicione a service account como `Developer` somente nos projetos consumidores. Para o
primeiro teste, adicione apenas:

```text
nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress
```

Não conceda `Maintainer` ou `Owner`. O robô precisa criar branches, fazer push nessas branches e
abrir MRs, mas não precisa fazer merge nem alterar configurações dos projetos.

Documentação oficial: [Service accounts](https://docs.gitlab.com/user/profile/service_accounts/).

## Criar o token da service account

Na página da service account:

1. abra **Manage access tokens**;
2. selecione **Add new token**;
3. use o nome `qa-agent-skills-publisher`;
4. defina uma data de expiração e registre uma data anterior para rotação;
5. marque somente o escopo `api`;
6. crie e copie o token uma única vez.

Para o token pessoal da service account, o escopo `api` permite pull e push por Git sobre HTTPS e
também permite criar o Merge Request. Não conceda outros escopos sem necessidade.

Documentação oficial: [Access token scopes](https://docs.gitlab.com/security/tokens/access_token_scopes/).

## Proteger as tags de release

No projeto `qa-agent-skills`:

1. acesse **Settings > Repository**;
2. expanda **Protected tags**;
3. crie o wildcard `v*`;
4. em **Allowed to create**, selecione somente Maintainers ou o grupo responsável pelas releases;
5. salve a proteção.

As variáveis protegidas só ficam disponíveis em pipelines de branches ou tags protegidas.

Documentação oficial: [Protected tags](https://docs.gitlab.com/user/project/protected_tags/).

## Criar as variáveis da pipeline

No projeto `qa-agent-skills`, acesse **Settings > CI/CD > Variables**.

Crie primeiro:

```text
Key: QA_SKILLS_BOT_TOKEN
Value: <token da service account>
Type: Variable
Environment scope: All
Visibility: Masked and hidden
Protect variable: habilitado
Expand variable reference: desabilitado
```

Depois crie:

```text
Key: QA_SKILLS_PUBLISH_ENABLED
Value: true
Type: Variable
Environment scope: All
Protect variable: habilitado
```

A variável criada no projeto com valor `true` substitui o valor seguro `false` declarado no YAML.
Não habilite essa variável antes de configurar o token, proteger as tags e adicionar o robô ao CRM.

Documentação oficial: [CI/CD variables](https://docs.gitlab.com/ci/variables/).

## Primeiro teste controlado

1. mantenha somente o CRM cadastrado em `consumers.json`;
2. confirme que a service account é `Developer` no CRM;
3. confirme que `QA_SKILLS_BOT_TOKEN` e `QA_SKILLS_PUBLISH_ENABLED` estão protegidas;
4. publique a próxima tag SemVer do catálogo;
5. aguarde os jobs `calcular-impacto` e `publicar-atualizacoes`;
6. abra o MR criado no CRM e revise os arquivos antes do merge.

O MR não é aprovado nem mesclado automaticamente.

## Comportamento em novas execuções

- Se já existir um MR aberto para a tag, o publicador não cria outro.
- Se o MR da tag já foi mesclado ou fechado, o publicador respeita esse estado e não cria outro.
- Se a branch foi enviada mas o job falhou antes de criar o MR, a próxima execução recupera a
  branch e cria o MR.
- Se a sincronização não produzir diferenças, nenhum MR é criado.
- Projetos sem skills impactadas e sem alteração no próprio cadastro são ignorados.

## Erros comuns

| Sintoma | Verificação |
| --- | --- |
| Job `publicar-atualizacoes` não aparece | Confirme `QA_SKILLS_PUBLISH_ENABLED=true`. |
| Token não está disponível | Confirme que a variável e a tag são protegidas. |
| HTTP 401 | Token inválido, expirado ou revogado. |
| HTTP 403 | Service account sem papel `Developer` no consumidor ou regra de push incompatível. |
| Branch existe, mas não há MR | Execute novamente o job; ele tentará recuperar a branch. |

## Alternativa quando service account não estiver disponível

Um group access token criado no menor grupo comum aos consumidores também funciona com papel
`Developer` e escopos `api` e `write_repository`. Entretanto, esse token recebe acesso a todos os
projetos dentro do seu escopo de grupo. Por isso, prefira a service account com acesso individual a
cada consumidor.

Nunca use token pessoal de um QA para esta automação.
