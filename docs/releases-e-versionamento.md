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

1. Aguarde o MR central ser mesclado.
2. Confirme a pipeline da `master`.
3. Atualize `package.json` e `package-lock.json` para a versão planejada no mesmo MR.
4. Confirme que `v*` está protegido.
5. Crie a tag apontando para a `master` atual.
6. Acompanhe `validar`, `calcular-impacto` e `publicar-atualizacoes`.
7. Revise os MRs consumidores.
8. Registre qualquer comportamento inesperado antes de mesclar.

## Criar pela interface

No projeto central:

```text
Code > Tags > New tag
Tag name: v1.3.0
Create from: master
Message: release v1.3.0
```

## Criar pelo Git

```powershell
git switch master
git pull --ff-only
git tag -a v1.3.0 -m "release v1.3.0"
git push origin v1.3.0
```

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
