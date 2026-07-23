# Projetos consumidores

`consumers.json` responde duas perguntas: **qual projeto recebe atualização** e **qual branch recebe
o MR**.

!!! warning "Nome no plural"
    O sincronizador lê `consumers.json`. Um arquivo chamado `consumer.json` não é usado.

## Cadastro atual

```json
{
  "schemaVersion": 1,
  "consumers": [
    {
      "projectPath": "nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress",
      "defaultBranch": "develop",
      "skills": ["qa-api", "qa-api-fuzz"]
    },
    {
      "projectPath": "qualidade/automacao-cypress-crm-backend",
      "defaultBranch": "master",
      "skills": ["qa-api"]
    }
  ]
}
```

O primeiro consumidor recebe também fuzzing. O segundo declara somente `qa-api`; a dependência
`graphify` é resolvida automaticamente e `qa-api-fuzz` não é instalada.

| Campo | Significado |
| --- | --- |
| `projectPath` | Caminho exato do projeto no GitLab, sem domínio e sem `.git`. |
| `defaultBranch` | Base da branch automática e destino do MR. |
| `skills` | Skills usadas diretamente pelo projeto. Dependências são automáticas. |

Não cadastre o mesmo `projectPath` duas vezes. O validador atual confirma os campos e as skills,
mas ainda não rejeita essa duplicação; ela precisa ser observada na revisão do JSON.

!!! note "`defaultBranch` é por consumidor"
    Não presuma que todos usam `develop`. Um projeto com GitFlow pode usar `develop`; outro com
    trunk-based development pode usar `master` ou `main`.

## Exemplo API e frontend

```json
{
  "schemaVersion": 1,
  "consumers": [
    {
      "projectPath": "grupo/crm-api-automation",
      "defaultBranch": "develop",
      "skills": ["qa-api", "qa-api-fuzz"]
    },
    {
      "projectPath": "grupo/portal-frontend-automation",
      "defaultBranch": "main",
      "skills": ["qa-frontend"]
    }
  ]
}
```

Se apenas `qa-frontend` mudar, o CRM não recebe MR. Se `graphify` mudar, somente consumidores cuja
cadeia depende de `graphify` são selecionados.

## Como cadastrar um novo consumidor

1. Confirme que o projeto está abaixo do grupo onde a service account pode ser convidada.
2. Defina a branch de integração real.
3. Proteja essa branch e exija MR.
4. Adicione `@qa-skills-bot` como `Developer` no projeto.
5. Adicione a entrada em `consumers.json`.
6. Se houver peculiaridades de produto, crie `.agents/context/<skill>.md` e aponte para ele no
   `AGENTS.md` do consumidor.
7. Rode validação e testes.
8. Faça MR no catálogo central.
9. Publique uma release; a alteração do próprio cadastro selecionará somente o novo consumidor.

O contexto local não entra em `consumers.json` e não é copiado pelo catálogo. Ele pertence ao
repositório consumidor. Veja [Contexto local dos produtos](contexto-local-dos-produtos.md).

## Branches recomendadas

### Projeto com GitFlow

```mermaid
gitGraph
   commit id: "versão estável"
   branch develop
   checkout develop
   commit id: "integração"
   branch feature/testes-api
   commit id: "novos testes"
   checkout develop
   merge feature/testes-api
   branch automation/qa-skills-v1.3.0
   commit id: "skills"
   checkout develop
   merge automation/qa-skills-v1.3.0
```

### Projeto trunk-based

Use `main` ou `master` como `defaultBranch`, com branch automática curta e MR obrigatório.

## Mudança de branch de destino

Ao trocar `master` por `develop` no cadastro, o cálculo de impacto compara a versão anterior e a
atual de `consumers.json`. Somente o consumidor modificado é selecionado.

Isso evita abrir MRs em quinze projetos só porque um deles mudou sua estratégia de branches.

## Remover um consumidor

Remover a entrada impede publicações futuras. A remoção não apaga `.agents/skills` no projeto e não
revoga automaticamente o acesso do bot. Faça também:

- remova `@qa-skills-bot` dos membros, se não houver outro uso;
- decida por MR se os arquivos gerenciados serão mantidos ou removidos;
- preserve histórico e locks antigos para auditoria;
- documente quem passa a manter aquelas skills localmente, se continuarem existindo.
