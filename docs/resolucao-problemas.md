# Resolução de problemas

Comece pelo sintoma. Não revogue token, recrie tag ou edite lock por tentativa sem entender a
causa.

## `npm` foi bloqueado pelo PowerShell

Sintoma:

```text
npm.ps1 não pode ser carregado porque a execução de scripts foi desabilitada
```

Use `npm.cmd`:

```powershell
npm.cmd ci
npm.cmd test
```

Não é necessário alterar a política global da máquina.

## Catálogo inválido

Execute:

```powershell
npm run validar
```

As mensagens abaixo são as que o comando imprime; procure pelo texto exato do seu log.

| Mensagem | Causa provável |
| --- | --- |
| `Skill não encontrada no catálogo: <nome>` | Nome usado em dependência ou consumidor não existe. |
| `Ciclo de dependências detectado em <nome>` | Duas ou mais skills apontam umas para as outras. |
| `Frontmatter ausente ou inválido: <arquivo>` | O `SKILL.md` não começa com o cabeçalho entre `---`. |
| `Diretório da skill não encontrado: <path>` | O `path` do catálogo aponta para uma pasta que não existe. |
| `<algo> aponta para fora do diretório permitido` | `../`, path absoluto fora da raiz ou link simbólico. |
| `Consumidor deve declarar projectPath e defaultBranch` | Campo não preenchido em `consumers.json`. |

## Uma skill reprovou na conformidade

Execute só a sua skill para ver o achado com a linha e a correção:

```powershell
npm run validar:skills -- minha-skill
```

O relatório traz o identificador da regra, o arquivo e a linha, o que foi encontrado e o que fazer.
As causas mais comuns:

| Regra | O que costuma ser |
| --- | --- |
| `SKILL-001` | `description` escrita em bloco YAML (`>` ou `|`) em vez de uma linha só. |
| `SKILL-002` | A pasta, o `catalog.json` e o frontmatter não usam o mesmo nome. |
| `SKILL-003` | Um link markdown aponta para arquivo renomeado — o relatório sugere o mais parecido. |
| `SKILL-004` | Um comando `node` cita script que não existe **ou** que foi excluído da distribuição. |
| `SKILL-005` | JSON ou YAML da skill com vírgula sobrando ou aspas não fechadas. |
| `SKILL-014` / `SKILL-016` | Falta o manual em `docs/skills/<nome>/`, o registro no `nav` ou o card no catálogo visual. |

Quando `SKILL-003` ou `SKILL-004` dizem **"fora da distribuição"**, o arquivo existe aqui e foi
removido do pacote por `distribution.exclude`. A mensagem nomeia o padrão exato que o excluiu.
Script citado como comando é runtime e não pode ser excluído.

A lista completa das regras está em
[Adicionar uma nova skill](adicionar-nova-skill.md#o-que-a-validacao-verifica).

## MkDocs falha em modo estrito

```powershell
python -m pip install -r requirements-docs.txt
npm run docs:build
```

Verifique:

- página declarada no `nav` não existe;
- Markdown existe mas não entrou no `nav`;
- link relativo aponta para nome errado;
- bloco Mermaid tem sintaxe inválida;
- indentação de admonition ou tabs está incorreta.

## `publicar-atualizacoes` não aparece

Confirme:

1. pipeline é de tag `vX.Y.Z`;
2. `QA_SKILLS_PUBLISH_ENABLED=true` existe no projeto;
3. variável do projeto sobrescreve o default `false`;
4. tag segue exatamente SemVer.

## Os botões de release não aparecem

`release:1-patch`, `release:2-minor` e `release:3-major` existem somente na pipeline da branch padrão,
depois que `validar` e `calcular-impacto` terminam. Confirme que você abriu a pipeline da `master`,
não a do MR nem a da tag.

## O botão de release recusou publicar

A mensagem da job traz o estado observado e o que fazer. As quatro recusas possíveis:

| A job diz | Causa | O que fazer |
| --- | --- | --- |
| `este commit já foi publicado como vX.Y.Z` | Alguém já releasou esse commit — normalmente um segundo botão clicado na mesma pipeline. | Nada. A release já existe. |
| `esta pipeline não é a mais recente` | Outro merge entrou depois que a pipeline começou. | Abra a pipeline atual da `master` e publique por lá. |
| `esta pipeline não é da branch padrão` | Você abriu a pipeline de um MR ou de uma tag. | Vá para a pipeline da `master`. |
| `a tag vX.Y.Z já existe` | A lista de tags da pipeline está desatualizada. | Rode a pipeline mais recente e publique de novo. |

Nenhuma delas se corrige editando arquivo: a versão sai da última tag, não de um manifesto. Se a
dúvida é qual botão escolher, veja
[Releases e versionamento](releases-e-versionamento.md#qual-botao-usar).

## Pipeline de release desatualizada

Outro merge avançou a `master` depois que a pipeline foi criada. Abra a pipeline mais recente da
`master` e publique por ela. Esse bloqueio impede publicar um commit antigo por engano.

## API rejeita a criação da tag

Além do escopo `api`, a service account precisa estar autorizada pela proteção `v*` do projeto
central. A `master` também deve ser protegida para disponibilizar o token à job manual.

## Token não está disponível

- `QA_SKILLS_BOT_TOKEN` está Protected?
- a `master` está protegida?
- a tag `v*` está protegida?
- a service account está autorizada a criar `v*`?
- a variável está no projeto central, com environment `All`?

## HTTP 401

Token inválido, expirado ou revogado. Não tente imprimir o valor no log. Gere/rotacione a credencial
e atualize a variável oculta.

## HTTP 403

Possibilidades:

- bot não é membro do consumidor;
- papel abaixo de `Developer`;
- branch/push protegido de forma incompatível;
- service account de grupo não pode ser convidada naquele caminho;
- política corporativa bloqueia a operação.

## Branch existe, mas o MR não

Execute novamente o job da mesma tag. O publicador reconhece a branch determinística e tenta criar
o MR faltante.

## Nenhum consumidor foi selecionado

Abra `plano-impacto.json` e revise:

- `arquivosAlterados` contém a skill esperada?
- `skillsImpactadas` contém a cadeia correta?
- `consumidoresSelecionados` contém o projeto esperado e o motivo?
- `skillsRelacionadas` explica a relação com o consumidor?
- `consumers.json` mudou entre as tags?
- a tag foi criada no commit certo?

## Hash diverge no Windows e Linux

A partir de `v1.2.1`, texto UTF-8 normaliza `CRLF` para `LF`. Confirme que sincronizador e lock são
da mesma release. Arquivo binário continua byte a byte e deve divergir se realmente mudou.

## Verificação acusa edição manual

Não atualize o SHA no lock à mão. Compare o arquivo com a fonte central e classifique:

| Situação | Ação |
| --- | --- |
| Melhoria genérica válida | Levar para a skill central e publicar nova versão. |
| Peculiaridade do produto | Mover para configuração/profile local. |
| Alteração acidental | Restaurar pela sincronização oficial. |
| Lock de outra versão | Atualizar por MR da release correta. |

## MR tem arquivos inesperados

O publicador adiciona ao commit somente `.agents/skills` e `.agents/skills.lock.json`. Se outro path
aparecer, não faça merge. Preserve evidência e revise branch base, hooks Git, configuração do
repositório e código do publicador.

## Roteiro de diagnóstico

```mermaid
flowchart TD
    F[Falha] --> LOCAL{É validação local?}
    LOCAL -- Sim --> Q1{Qual comando falhou?}
    Q1 -- validar --> CAT[Catálogo, nomes e dependências]
    Q1 -- validar:skills --> CONF[Conformidade da skill]
    Q1 -- test --> SUITE[Suíte de testes]
    Q1 -- docs:build --> NAV[Nav, links e sintaxe]
    LOCAL -- Não --> TAG{Job apareceu?}
    TAG -- Não --> RULES[Tag, SemVer e flag]
    TAG -- Sim --> AUTH{Falhou autenticação?}
    AUTH -- Sim --> TOKEN[Token, proteção e papel]
    AUTH -- Não --> PLAN[Plano de impacto e resultado]
    PLAN --> MR[Branch, destino e MR]
```
