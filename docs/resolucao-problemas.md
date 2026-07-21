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

| Mensagem | Causa provável |
| --- | --- |
| Skill não encontrada | Nome usado em dependência ou consumidor não existe. |
| Dependência circular | Duas ou mais skills apontam umas para as outras. |
| `SKILL.md` ausente | Diretório incompleto. |
| Path inseguro | `../`, path absoluto fora da raiz ou link simbólico. |
| Consumidor sem projeto/branch | `projectPath` ou `defaultBranch` não foi preenchido. |

## MkDocs falha em modo estrito

```powershell
python -m pip install -r requirements-docs.txt
npm run docs:build
```

Verifique:

- página no `nav` não existe;
- Markdown existe mas não entrou no `nav`;
- link relativo aponta para nome errado;
- página nova não foi adicionada ao `nav` da raiz;
- include de uma skill legada não encontra seu `mkdocs.yml`;
- bloco Mermaid tem sintaxe inválida;
- indentação de admonition ou tabs está incorreta.

## `publicar-atualizacoes` não aparece

Confirme:

1. pipeline é de tag `vX.Y.Z`;
2. `QA_SKILLS_PUBLISH_ENABLED=true` existe no projeto;
3. variável do projeto sobrescreve o default `false`;
4. tag segue exatamente SemVer.

## `criar-release` não aparece

A job manual existe somente na pipeline da branch padrão depois que `validar` e
`calcular-impacto` terminam. Confirme que você abriu a pipeline da `master`, não a pipeline do MR ou
da tag.

## `criar-release` rejeita a versão

Confirme:

- `package.json` e `package-lock.json` possuem a mesma versão;
- a versão segue `MAJOR.MINOR.PATCH`, sem sufixo;
- a versão é maior que a última tag;
- a tag ainda não existe.

Corrija a versão em novo MR. Não edite a `master` nem mova uma tag existente.

## Pipeline de release desatualizada

Outro merge avançou a `master` depois que a pipeline foi criada. Abra a pipeline mais recente da
`master` e execute `criar-release` nela. Esse bloqueio impede publicar um commit antigo por engano.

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
    LOCAL -- Sim --> TEST[npm validar/test ou mkdocs]
    LOCAL -- Não --> TAG{Job apareceu?}
    TAG -- Não --> RULES[Tag, SemVer e flag]
    TAG -- Sim --> AUTH{Falhou autenticação?}
    AUTH -- Sim --> TOKEN[Token, proteção e papel]
    AUTH -- Não --> PLAN[Plano de impacto e resultado]
    PLAN --> MR[Branch, destino e MR]
```
