# Releases e versionamento

Uma tag transforma o estado da `master` numa versão imutável. A pipeline usa essa fronteira para
comparar o que mudou desde a tag anterior.

## Formato SemVer

As tags seguem `vMAJOR.MINOR.PATCH`:

```text
v1.2.1
 │ │ └── PATCH
 │ └──── MINOR
 └────── MAJOR
```

| Parte | Use quando | Exemplo |
| --- | --- | --- |
| PATCH | Correção compatível, documentação da skill, bug do sincronizador. | `v1.2.1` → `v1.2.2` |
| MINOR | Nova capacidade compatível ou nova skill. | `v1.2.1` → `v1.3.0` |
| MAJOR | Mudança incompatível no formato, comandos ou comportamento esperado. | `v1.3.0` → `v2.0.0` |

## Regra de ouro

Tagueie somente commit já mesclado e validado na `master`. Não crie tag em branch de trabalho para
“ver se a pipeline passa”. Tags são releases, não ambientes de rascunho.

## Procedimento

1. No mesmo MR da mudança, atualize `package.json` e `package-lock.json` para a versão planejada.
2. Aguarde revisão, pipeline do MR e merge na `master`.
3. Na pipeline mais recente da `master`, confirme `validar` e `calcular-impacto` verdes.
4. Revise no log quais skills e consumidores foram selecionados.
5. Execute manualmente `criar-release`.
6. Acompanhe a nova pipeline da tag: `validar`, `calcular-impacto` e
   `publicar-atualizacoes`.
7. Revise os MRs consumidores.

Para atualizar os dois manifests sem criar uma tag local:

```bash
npm version minor --no-git-tag-version
```

Troque `minor` por `patch` ou `major` conforme a mudança. A versão faz parte do MR e, portanto, da
revisão. O fluxo normal não cria tags pela interface nem pelo terminal.

## Controles da job manual

Antes de criar a tag, `criar-release` confirma que:

- a execução pertence à branch padrão;
- `package.json` e `package-lock.json` possuem a mesma versão SemVer;
- a versão é maior que todas as releases existentes;
- a tag ainda não existe;
- o SHA da pipeline ainda é o HEAD atual da `master`.

Se outro merge avançou a `master`, uma pipeline antiga falha de forma segura. Use sempre a pipeline
mais recente. A tag é criada pela API no SHA validado e inicia automaticamente a pipeline de tag.

!!! warning "Tag errada"
    Não mova silenciosamente uma tag já publicada. Pare a distribuição, informe o time e crie uma
    nova versão corrigida. Tags imutáveis mantêm auditoria confiável.

## Exemplo de correção

Na `v1.2.0`, um hash podia variar entre Windows e Linux. Em vez de reescrever a tag, foi criada uma
correção no catálogo e publicada `v1.2.1`. O MR antigo foi fechado e o novo substituiu o lock.

Esse padrão é mais seguro que apagar histórico:

```text
v1.2.0  release original, preservada
v1.2.1  correção compatível
```

## Fechar ou substituir MR consumidor

Se uma release gerar MR incorreto:

1. não faça merge;
2. feche o MR com motivo claro;
3. corrija no catálogo central;
4. publique PATCH novo;
5. revise o novo MR;
6. remova branch antiga quando não for mais necessária.

## Rollback

Se um MR já foi mesclado e precisa ser desfeito, prefira um novo MR no consumidor ou uma nova
release do catálogo. Não altere diretamente `develop` e não edite o lock isoladamente.

Um rollback completo precisa manter consistência entre:

- arquivos das skills;
- `resolvedRelease` e `resolvedCommit`;
- hashes e contagem de arquivos;
- catálogo e dependências daquela versão.
