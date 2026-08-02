# Releases e versionamento

Uma tag transforma o estado da `master` numa versão imutável. A pipeline usa essa fronteira para
comparar o que mudou desde a tag anterior.

## Onde a versão fica

Em lugar nenhum — a **tag é a fonte de verdade**. Nenhum arquivo do repositório guarda o número, e
por isso ninguém precisa lembrar de atualizá-lo.

Quem publica escolhe o incremento na pipeline da branch padrão, entre três botões:

```text
release:1-patch     correção compatível
release:2-minor     nova capacidade ou skill nova
release:3-major     mudança incompatível
```

A pipeline lê a última tag publicada, aplica o incremento escolhido e cria a tag nova no commit já
validado. Sem commit, sem push, sem editar arquivo.

```text
última tag v1.3.0  +  release:2-minor  →  cria a tag v1.4.0
```

### O que cada botão produz

Partindo sempre da mesma versão, para dar para comparar:

| Última tag | `release:1-patch` | `release:2-minor` | `release:3-major` |
| --- | --- | --- | --- |
| `v1.3.0` | `v1.3.1` | `v1.4.0` | `v2.0.0` |
| `v1.3.5` | `v1.3.6` | `v1.4.0` | `v2.0.0` |
| `v2.7.9` | `v2.7.10` | `v2.8.0` | `v3.0.0` |

Duas coisas que costumam surpreender:

- **`minor` zera o PATCH e `major` zera os dois.** Saindo de `1.3.5`, o `minor` não vai para `1.4.5`
  — vai para `1.4.0`. É o comportamento correto do SemVer: cada nível reinicia os abaixo dele.
- **Não há "vai um" entre as partes.** De `2.7.9`, o `patch` vira `2.7.10`, e não `2.8.0`. Cada
  número cresce sozinho, sem limite.

Catálogo que ainda não tem release parte de `0.0.0`: o primeiro `major` publica `v1.0.0`.

### Qual botão usar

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

Quem contribui não faz nada de diferente: abre o MR, é revisado, mescla. A release é um ato à parte.

Quando decidir publicar:

1. Abra a pipeline **mais recente** da `master`.
2. Confirme `validar` e `calcular-impacto` verdes.
3. Leia no log do `calcular-impacto` o bloco **Como classificar esta release** — ele mostra o que
   acumulou desde a última tag e sinaliza remoções, que são o gatilho objetivo de `major`.
4. Escolha **um** dos três botões.
5. Acompanhe a nova pipeline da tag: `validar`, `calcular-impacto` e `publicar-atualizacoes`.
6. Revise os MRs abertos nos consumidores.

!!! warning "Clique em um botão só"
    Os três aparecem juntos, mas a release é uma. Se dois forem acionados, a pipeline recusa o
    segundo: um commit vira no máximo uma release, porque publicar duas vezes o mesmo código criaria
    versões idênticas e MRs repetidos nos consumidores.

    Escolha errada não tem desfazer — tag não se move. Um `major` clicado sem querer queima um número
    e abre MRs que alguém vai precisar fechar.

## Controles antes de criar a tag

O botão confirma cinco coisas e recusa a release se alguma falhar:

| Controle | Por que existe |
| --- | --- |
| A pipeline é da branch padrão | A tag precisa nascer de commit revisado e mesclado. |
| O commit ainda não tem tag | Um commit vira no máximo uma release. |
| A pipeline é a mais recente | Impede publicar um commit antigo depois de outro merge. |
| A tag calculada não existe no projeto | Protege contra lista de tags desatualizada. |
| O token está disponível | A tag é criada pela API, com credencial protegida. |

Cada recusa explica no log o estado observado e o que fazer. A tag é criada pela API no SHA
validado e inicia automaticamente a pipeline de distribuição.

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
