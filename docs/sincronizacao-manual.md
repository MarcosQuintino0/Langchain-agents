# Sincronização manual

A sincronização manual usa exatamente o mesmo motor de cópia da pipeline, mas trabalha com um
diretório local e não acessa o GitLab. É útil para desenvolvimento, diagnóstico e bootstrap.

## Comando completo

Execute na raiz de `qa-agent-skills`:

```powershell
node scripts/sincronizar-skills.mjs sincronizar `
  --consumidor nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress `
  --versao local `
  --commit local
```

| Parâmetro | Obrigatório | Exemplo |
| --- | :---: | --- |
| `--consumidor` | Sim | Path exato cadastrado em `consumers.json`. |
| `--projeto` | Sim | Caminho local absoluto ou relativo do consumidor. |
| `--versao` | Não | `local` ou tag usada na simulação. |
| `--commit` | Não | `local` ou SHA de referência. |

## O que o comando faz

```mermaid
flowchart TD
    C[Localizar consumidor] --> R[Resolver skills e dependências]
    R --> F[Aplicar exclusões de distribuição]
    F --> T[Copiar projeção para pasta temporária]
    T --> V{Tudo copiado?}
    V -- Não --> ABORT[Remover temporário e manter destino]
    V -- Sim --> APPLY[Atualizar skills gerenciadas]
    APPLY --> H[Calcular hashes]
    H --> L[Gravar skills.lock.json]
```

O uso da pasta temporária evita deixar uma instalação pela metade quando uma cópia falha.
Quando uma skill declara materiais de desenvolvimento em `distribution.exclude`, eles permanecem
no repositório central e não são criados em `.agents/skills`. A `qa-api` atual não possui essa
exclusão.

A troca das skills definitivas ocorre uma a uma e não possui rollback transacional. Se o processo
for interrompido durante essa fase, execute `sincronizar` novamente e depois rode `verificar`.

## O que é preservado

O sincronizador remove ou substitui apenas skills registradas no lock anterior. Uma pasta local não
gerenciada é preservada.

Exemplo:

```text
.agents/skills/
├── graphify/        # gerenciada
├── qa-api/          # gerenciada
└── minha-local/     # não aparece no lock; preservada
```

!!! warning "Preservada não significa recomendada"
    Uma skill local pode existir, mas não recebe governança, release nem distribuição central. Use
    somente quando houver uma razão documentada.

## Verificar sem copiar

```powershell
node scripts/sincronizar-skills.mjs verificar `
  --consumidor nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress
```

Saída esperada:

```text
Sincronização válida: graphify, qa-api, qa-api-fuzz.
```

Esse comando compara cadastro, lock, nomes instalados, quantidade de arquivos e hashes.

## Cuidados com Git

Antes de sincronizar num consumidor com trabalho em andamento:

```powershell
git status --short
```

Leia o resultado. Não use `git add .` depois de uma sincronização se o projeto já tiver mudanças de
outra pessoa. Revise e adicione somente os paths desejados.

## Quando preferir a pipeline

Use publicação automática para atualizar oficialmente consumidores. A sincronização manual não
substitui release porque não cria tag, não registra autoria do bot e não abre MR revisável.
