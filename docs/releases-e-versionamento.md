# Releases e versionamento

Uma tag transforma o estado da `master` numa versão imutável. A pipeline usa essa fronteira para
comparar o que mudou desde a tag anterior.

## Como subir a versão

Um comando, escolhido pelo tipo da mudança:

```bash
npm run versao:patch     # correção compatível
npm run versao:minor     # nova capacidade ou skill nova
npm run versao:major     # mudança incompatível
```

O comando atualiza **`package.json` e `package-lock.json` juntos** — os dois precisam declarar a
mesma versão, e a release é bloqueada se divergirem. Por isso não edite os arquivos à mão.

Ele também não cria tag local: quem cria tag neste projeto é a pipeline.

### O que cada comando produz

Partindo sempre da mesma versão, para dar para comparar:

| Versão atual | `versao:patch` | `versao:minor` | `versao:major` |
| --- | --- | --- | --- |
| `1.3.0` | `1.3.1` | `1.4.0` | `2.0.0` |
| `1.3.5` | `1.3.6` | `1.4.0` | `2.0.0` |
| `2.7.9` | `2.7.10` | `2.8.0` | `3.0.0` |

Duas coisas que costumam surpreender:

- **`minor` zera o PATCH e `major` zera os dois.** Saindo de `1.3.5`, o `minor` não vai para `1.4.5`
  — vai para `1.4.0`. É o comportamento correto do SemVer: cada nível reinicia os abaixo dele.
- **Não há "vai um" entre as partes.** De `2.7.9`, o `patch` vira `2.7.10`, e não `2.8.0`. Cada
  número cresce sozinho, sem limite.

### Qual usar

As tags seguem `vMAJOR.MINOR.PATCH`. A pergunta que decide é sempre a mesma: **o que muda para quem
recebe a skill?**

=== "PATCH"

    Nada muda no que a skill faz. O consumidor pode atualizar sem ler nada.

    - correção de erro de digitação numa reference;
    - ajuste de texto que não altera a instrução;
    - correção de bug em um script já existente da skill;
    - correção no sincronizador ou no publicador.

    Exemplo: `v1.3.0` → `v1.3.1`

=== "MINOR"

    A skill passa a fazer algo que não fazia. O que já funcionava continua funcionando.

    - **skill nova** no catálogo;
    - fluxo, reference ou script novo dentro de uma skill existente;
    - gate ou validação nova que a skill passa a aplicar;
    - dependência nova entre skills;
    - **atualização da versão travada de uma ferramenta externa**, como o Graphify — o consumidor
      vai precisar reinstalar o CLI.

    Exemplo: `v1.3.0` → `v1.4.0`

=== "MAJOR"

    Algo que funcionava antes deixa de funcionar. Alguém no consumidor vai ter trabalho.

    - remoção de skill, reference, script ou comando;
    - renomeação que quebra caminho citado em outro lugar;
    - mudança no formato do `catalog.json`, do `consumers.json` ou do lock;
    - inversão de uma regra que o consumidor já seguia.

    Exemplo: `v1.3.0` → `v2.0.0`

!!! tip "Na dúvida entre PATCH e MINOR"
    Pergunte: *alguém precisa saber que isso mudou?* Se a resposta for sim, é MINOR. PATCH é para o
    que passa despercebido justamente por não alterar comportamento.

!!! warning "Na dúvida entre MINOR e MAJOR"
    Prefira MAJOR. Subestimar quebra a automação de outro time sem aviso; superestimar custa apenas
    um número de versão.

## Regra de ouro

Tagueie somente commit já mesclado e validado na `master`. Não crie tag em branch de trabalho para
“ver se a pipeline passa”. Tags são releases, não ambientes de rascunho.

## Procedimento

1. **No mesmo MR da mudança**, rode o comando de versão correspondente.
2. Aguarde revisão, pipeline do MR e merge na `master`.
3. Na pipeline mais recente da `master`, confirme `validar` e `calcular-impacto` verdes.
4. Revise no log quais skills e consumidores foram selecionados.
5. Execute manualmente `criar-release`.
6. Acompanhe a nova pipeline da tag: `validar`, `calcular-impacto` e `publicar-atualizacoes`.
7. Revise os MRs consumidores.

A versão faz parte do MR e, portanto, da revisão: quem aprova concorda também com a classificação da
mudança.

!!! info "A pipeline cobra isso no MR"
    Se o MR alterar `skills/` ou `catalog.json` sem subir a versão, o job `validar-versao` reprova e
    diz qual comando rodar. É melhor descobrir ali do que depois do merge, com a release travada.

    Mudança só na documentação da plataforma, em `tests/` ou nas ferramentas centrais **não** exige
    versão nova — nada disso chega ao consumidor.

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
