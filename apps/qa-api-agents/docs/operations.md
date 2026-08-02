# Operações

## Objetivo

Este documento cobre instalação reproduzível, diagnóstico, criação e acompanhamento de runs,
artefatos, retenção e integração pública com o laboratório. No desenvolvimento, use a raiz do projeto
ou os wrappers em `scripts/`. Uma wheel instalada deve funcionar em qualquer cwd porque configs e
prompts são recursos do pacote.

## Instalação reproduzível

PowerShell:

```powershell
.\scripts\setup.ps1
```

Shell POSIX/Git Bash:

```sh
sh scripts/setup.sh
```

O padrão usa:

```sh
uv sync --frozen --all-groups
```

Isso instala dependências de runtime e desenvolvimento sem alterar `uv.lock`. Use atualização do lock
somente de forma intencional:

```powershell
.\scripts\setup.ps1 -UpdateLock
```

```sh
sh scripts/setup.sh --update-lock
```

Depois revise `pyproject.toml` e `uv.lock`. Os scripts não instalam uv globalmente, não pedem elevação
e não baixam executáveis por pipe; se uv estiver ausente, encerram com instrução clara.

### Build e smoke da wheel

O smoke obrigatório precisa testar o artefato instalado, fora do checkout:

```powershell
$smokeRoot = Join-Path $env:TEMP "qa-agents-wheel-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $smokeRoot | Out-Null
uv build --wheel --out-dir (Join-Path $smokeRoot 'dist')
$wheel = Get-ChildItem (Join-Path $smokeRoot 'dist\qa_api_agents-*.whl')
$venv = Join-Path $smokeRoot 'venv'
uv venv $venv --python 3.12
uv pip install --python (Join-Path $venv 'Scripts\python.exe') $wheel.FullName
$env:QA_AGENTS_HOME = Join-Path $smokeRoot 'state'
Set-Location $smokeRoot
& (Join-Path $venv 'Scripts\qa-agents.exe') --help
& (Join-Path $venv 'Scripts\qa-agents.exe') doctor
```

Inspecione a wheel: ela deve conter `qa_agents/resources/configs` e
`qa_agents/resources/prompts`, e não `.env`, registry/estado, caches, testes ou dados do laboratório.
`QA_AGENTS_RESOURCE_ROOT` é um override absoluto e validado apenas para desenvolvimento. Não o defina
no smoke instalado.

Em imagem de container, copie a wheel já construída para uma imagem Python 3.12, instale em venv e
execute como usuário sem privilégios. Exemplo de etapa de instalação (o build da wheel ocorre antes):

```dockerfile
FROM python:3.12-slim
RUN python -m venv /opt/qa-agents
COPY dist/qa_api_agents-*.whl /tmp/
RUN /opt/qa-agents/bin/pip install --no-cache-dir /tmp/qa_api_agents-*.whl
ENV PATH="/opt/qa-agents/bin:${PATH}"
ENV QA_AGENTS_HOME="/tmp/qa-agents-state"
USER 65532:65532
ENTRYPOINT ["qa-agents"]
```

Monte somente o workspace público e injete `OPENROUTER_RELAY_TOKEN` ou `OPENROUTER_API_KEY` pelo
mecanismo secreto do runtime; não copie `.env` para a imagem.

## Doctor

Offline, sem chave e sem chamada externa:

```sh
uv run qa-agents doctor
```

Com validações específicas de um workspace público:

```sh
uv run qa-agents doctor --workspace <workspace>
```

Online, com uma chamada mínima e explícita:

```sh
uv run qa-agents doctor --online
```

Os wrappers equivalentes são:

```powershell
.\scripts\doctor.ps1 [-Workspace <path>] [-Online]
```

```sh
sh scripts/doctor.sh [--workspace PATH] [--online]
```

O doctor considera saudável um check `skipped`; sem `--online`, OpenRouter aparece como skipped. Uma
falha retorna exit code diferente de zero.

### Checks executados

| Check | Condição |
| --- | --- |
| Python | versão ativa >= 3.12 |
| uv | >= 0.6 |
| Node | >= 20.19 |
| Git | >= 2.30 |
| Graphify | exatamente 0.9.26 |
| Skills | `qa-api/SKILL.md` e `graphify/SKILL.md` na mesma raiz |
| Manifesto Graphify | version `0.9.26` e package `graphifyy` |
| uv lock | `uv.lock` presente |
| SQLite | criar, gravar e ler banco temporário |
| Permissões | `.qa-agents` local gravável |
| Ignores | no checkout, `.qa-agents/.env` e `.qa-agents`; com workspace, run state |
| Cypress | dependência declarada no package do workspace |
| OpenRouter | skipped por padrão; chamada curta com `--online` |

## Preparar o workspace

Layout explícito recomendado:

```text
<workspace-publico>/
├── .gitignore
├── .agents/
│   └── skills/
│       ├── qa-api/
│       └── graphify/
├── backend/          # leitura
├── cypress/          # escrita autorizada
└── contract/         # opcional; somente material público
    └── schemas/
        ├── lab-submission.schema.json
        └── usage.schema.json
```

Adicione ao `.gitignore` desse workspace:

```gitignore
.env
.agents/state/qa-api-agents/
```

O projeto da aplicação já ignora `.qa-agents/` (incluindo o env de runtime). Nunca use um workspace cuja raiz
inclua vault, gold, mutantes ou avaliação privada.

Se os nomes não forem únicos entre `backend|api|server` ou `cypress|tests-api|qa|e2e`, informe paths
explicitamente. Paths relativos são resolvidos a partir do workspace; paths absolutos representam uma
escolha explícita do operador, mas todas as fronteiras de segurança continuam aplicadas.

## Snapshot isolado

Um run cria seu snapshot automaticamente. Para validar a localização antes do run:

```sh
uv run qa-agents snapshot-skills \
  --workspace <workspace> \
  --skills <raiz-que-contem-qa-api-e-graphify>
```

Opcionalmente fixe `--run-id`. O destino não pode existir. A cópia recusa symlinks, grava SHA-256 de
cada arquivo e fica read-only. Skills originais nunca são modificadas.

## Planejamento

`plan` executa preflight, inventário determinístico, filas/shards/reducer de discovery, discovery
gate, filas/shards/reducer de planning e manifest gate; materializa os manifestos antes de finalizar
como `planned`. Ele pode escrever manifestos no projeto Cypress, mas não cria/executa specs de
resource builders.

```sh
uv run qa-agents plan \
  --workspace <workspace> \
  --backend backend \
  --cypress cypress \
  --run-id <run-id-do-laboratorio> \
  --profile C2 \
  --mode balanced
```

Para testar sem OpenRouter, acrescente `--offline-script <arquivo.json>`.

O run ID explícito deve corresponder a `^[a-z0-9][a-z0-9-]{2,95}$`. Ele é usado sem tradução como
thread, diretório, registro e identidade de todos os artefatos. Se omitido, a CLI gera UUID; se o
diretório já existir, a criação falha sem sobrescrever.

## Execução completa

Comando canônico do laboratório, mantido exatamente para integração:

```sh
qa-agents run \
  --workspace /workspace \
  --backend backend \
  --cypress cypress \
  --skills .agents/skills \
  --task contract \
  --run-id <RUN_ID_DO_LABORATORIO> \
  --profile C2|C3 \
  --mode benchmark|balanced
```

Antes de executar:

1. confira o host real usado pelo Cypress;
2. confirme usuário/tenant, massa e cleanup;
3. rode `doctor --workspace`;
4. rode `provider-probe` no profile/mode online;
5. salve `git status --short` do backend e Cypress como evidência externa;
6. revise budgets e capacidades por papel em `configs/limits.yaml`.

O terminal imprime `run_id`, status, próximos nós, run dir, relatório final e paths de usage/trajectory.
Capture o `run_id`; não dependa apenas do scroll do terminal.

O grafo estima input e output antes de criar cada shard. As duas condições são independentes:

```text
input estimado + output máximo + margem <= janela de contexto
output estimado + reserva de reasoning <= output máximo
```

Se um endpoint não couber, a fila é recusada antes da chamada. Reduza cardinalidade/complexidade do
shard ou selecione uma capacidade compatível. `high`/`xhigh` usa headroom, latência e custo de
resposta; aumentar apenas `max_tokens` pode piorar o problema.

Se um OpenAPI é passado explicitamente, ele define a superfície method/route. Annotations são usadas
somente para enriquecer endpoints que já existem no contrato; fragmentos sem o prefixo do controller
não entram no inventário. Planning gera uma work unit e um spec por endpoint. Em resources com vários
endpoints, IDs e nomes de spec recebem hash determinístico, preservando ownership exclusivo e o
limite de 96 targets por unidade; o manifesto continua por resource.

No ensaio público de escala já observado, 28 endpoints exatos produziram 17 shards de discovery com
limite 2, 28 shards de planning, 28 work units e 336 targets. Os máximos estimados foram 4.100 tokens
de output em discovery e 7.340 em planning, ambos `fits=true`. Registre esses números como evidência
parcial, não como aceite final da release.

## Offline versus online

| Aspecto | Offline scripted | Online OpenRouter |
| --- | --- | --- |
| LLM | sequência local finita | `ChatOpenRouter` |
| Chave | não usada | obrigatória |
| Gates/hashes/tools | reais | reais |
| Graphify | real | real |
| Escrita Cypress | real | real |
| HTTP Cypress | possível em `run` | possível em `run` |
| Usage/custo | somente se fixture trouxer metadata | somente o que provider reportar/calcular honestamente |

O wrapper `run-example` remove a chave do ambiente filho e força LangSmith off. Por segurança, o
padrão é `plan`; `run` exige uma flag separada.

## Provider e perfis

Profile é obrigatório logicamente, com default C2. Valores válidos: C2 e C3. Mode é `balanced` ou
`benchmark`.

Balanced:

- fallback de provider permitido;
- `require_parameters=true`;
- `data_collection=deny`;
- adequado a desenvolvimento;
- provider/modelo/endpoint efetivo registrados quando retornados.

Benchmark:

- configure um único slug oficial em `OPENROUTER_PROVIDER_ONLY`;
- fallback fica desabilitado;
- indisponibilidade falha claramente;
- use o mesmo provider, profile e limits em todas as repetições.

Exemplo em `<state_root>/.env` ignorado ou nas variáveis do secret store:

```dotenv
OPENROUTER_PROVIDER_ONLY=<slug-verificado>
OPENROUTER_REQUIRE_PARAMETERS=true
OPENROUTER_DATA_COLLECTION=deny
```

Não registre o slug antes de confirmá-lo via endpoints oficiais/probe. O nome humano exibido em
metadata não é necessariamente o slug aceito pelo router.

### Relay interno

O endpoint padrão é `https://openrouter.ai/api/v1`. Para um relay compatível e autorizado, configure
sem inserir segredo na URL:

```dotenv
OPENROUTER_API_BASE=https://relay.internal/openrouter/v1
OPENROUTER_RELAY_TOKEN=
```

Injete o token efêmero pelo secret store do ambiente; não preencha `.env.example`. Na ausência de
`OPENROUTER_RELAY_TOKEN`, uma `OPENROUTER_API_KEY` real é necessária para chamadas online. URL com
userinfo, query, fragmento, esquema não HTTP(S) ou caracteres de controle é rejeitada. O relay não
relaxa provider selection, fallback, `require_parameters`, data collection, ZDR, reasoning, schemas,
budgets ou sanitização.

## Capability probe

```sh
uv run qa-agents provider-probe --profile C2 --mode balanced
```

O relatório em `.qa-agents/provider-probe.json` contém checks de texto, tools, strict tools,
structured output, `create_agent`, reasoning high/xhigh, usage, identidade, fallback,
`require_parameters` e `data_collection=deny`. Status inconclusive é diferente de pass: por exemplo,
fallback não observado não deve ser inventado.

O probe faz chamadas faturáveis pequenas. Não o execute em loop de monitoramento.

## Acompanhar um run

```sh
uv run qa-agents list-runs
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
```

- `list-runs` lê `<state_root>/registry.json` (`.qa-agents/` no checkout ou
  `QA_AGENTS_HOME`/`~/.qa-agents` na wheel instalada);
- `status` abre o checkpoint e mostra status/next;
- `inspect` mostra valores compactos sanitizados, não o conteúdo dos artefatos grandes.

Se o workspace foi movido, apagado ou deixou de ser acessível, o registro não consegue reconstruir a
sessão. Corrija o acesso; não edite o registro para apontar a outro run.

As filas de discovery/planning gravam um cursor e uma referência hash-verificada depois de cada
shard. Se o processo terminar entre nós, o launcher/runtime pode reconstruir a sessão existente com o
mesmo run/thread e prosseguir do próximo ordinal, sem repetir ou perder os já concluídos. Não execute
outro `plan/run` com o mesmo ID: criação nova recusa colisão. `resume` abaixo é específico para
interrupções materiais que `status` mostra, não para forçar continuação sobre um checkpoint inválido.

## Interrupção e resume

Quando `status` indicar próximos nós após um interrupt, escolha uma ação com evidência:

```sh
uv run qa-agents resume --run-id <id> --action confirm_non_production
uv run qa-agents resume --run-id <id> --action approve_plan_change --target-id <target-id>
uv run qa-agents resume --run-id <id> --action repair
uv run qa-agents resume --run-id <id> --action accept_product_defect
uv run qa-agents resume --run-id <id> --action stop
```

- `confirm_non_production`: somente para o interrupt de preflight, após validar o host;
- `approve_plan_change`: exige um ou mais `--target-id` listados no interrupt e autoriza somente os
  paths do work unit correspondente;
- `repair`: somente quando findings do auditor foram aprovados ou um plan change já recebeu a
  aprovação explícita acima;
- `accept_product_defect`: registra a decisão material; não transforma teste fraco em correto;
- `stop`: termina em relatório incompleto/bloqueado.

Um target que ainda está `naoAplica`, `pendente` ou `bloqueada` não pode ser convertido em cobertura
somente por um patch. Sem um novo oracle e uma revisão planner-owned do manifesto, o grafo termina
fail-closed com `PLAN-CHANGE-REPLAN-REQUIRED`; ele nunca publica `approved` nessa condição.

Valores fora dessa lista são recusados. Para runs offline, o arquivo scripted deve continuar no caminho registrado e conter respostas para
as invocações restantes. O `run_id` e `thread_id` não mudam.

## Exportar e validar

```sh
uv run qa-agents export-usage --run-id <id>
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
uv run qa-agents validate-run --run-id <id>
```

`export-usage` é idempotente sobre os events existentes e regrava atomicamente usage, CSV, trajetória
e summary. `export-lab-usage` escreve `<run_dir>/lab-usage.json`, valida a representação camelCase
contra `usage.schema.json` draft 2020-12 e preserva `partial`/`unavailable` quando os dados do provider
não bastam. Mesmo com tokens completos, ausência de `modelVersion` ou do tempo de intervenção mantém
`partial`; nenhum valor é inferido. Não estima tokens/custo ausentes; subcontagens precisam ser
coerentes. `validate-run` verifica:

- checkpoint e run dir;
- referências/hashes do estado registrado;
- backend contra o hash do checkpoint;
- parse/sanitização da trajetória;
- padrões de segredo no run;
- presença de paths de vault.

Um resultado inválido não deve ser corrigido manualmente; preserve evidência e refaça o run após
resolver a causa.

## Artefatos e evidência

Localize o run dir pelo output, registry ou `inspect`. Use os relatórios JSON como interface; não abra
o SQLite para inspeção comum.

| Evidência | Local |
| --- | --- |
| Eventos sanitizados | `<run_dir>/events.ndjson` |
| Usage agregado | `<run_dir>/usage.json` e `.csv` |
| Usage pública | `<run_dir>/lab-usage.json`, quando o schema valida |
| Ordem/resultado de eventos | `<run_dir>/trajectory.json` |
| Resumo operacional | `<run_dir>/run-summary.json` |
| Relatório final | `<run_dir>/artifacts/graph/final-report.json` |
| Relatório incompleto | `<run_dir>/artifacts/graph/incomplete-report.json` |
| Submission autoritativa | `<workspace>/cypress/lab-submission.json`, quando válida |
| Cópia de submission | `<run_dir>/artifacts/graph/lab-submission.json`, quando aplicável |
| Checkpoint | `<run_dir>/checkpoints.sqlite` |

Discovery/planning mantêm filas e resultados por shard em diretórios versionados. Arquivos de
execution, audit e repair ficam em diretórios `vN`, preservando rounds anteriores.

## Lab submission

O único nome aceito é `lab-submission.schema.json`. Sem busca recursiva, a ordem de candidatos é
schema explícito, `<task>/schemas`, `<workspace>/contract/schemas` e `<workspace>/schemas`; cópias
encontradas precisam ter o mesmo SHA-256. O schema deve declarar JSON Schema draft 2020-12, passar
meta-validação, ter apenas referências locais e não vir de área private/results/runs/canary/vault.

A instância canônica usa somente camelCase (`schemaVersion`, `runId`, `primaryOracle`,
`notApplicableJustification`, `blockedReason` etc.). A conversão de categoria/status é explícita e
cada cenário deriva de um target real. `implemented` exige mapeamento verificado
target → spec → suite/title → tags → resultado; título inexistente/dinâmico não pode ser inventado.
O arquivo autoritativo é `<workspace>/cypress/lab-submission.json`.

Schema ausente/inválido, campos adicionais, divergência de target/cenário ou rastreabilidade incompleta
impedem aprovação. Não edite o JSON manualmente para fazê-lo passar.

## Concorrência

Cada novo run recebe diretório e SQLite próprios. Builders paralelos compartilham somente reducers e
um ArtifactStore com gravações atômicas/locks no processo. Não execute dois processos diferentes com
o mesmo `run_id`; use `resume` somente quando a instância anterior terminou.

Vários runs independentes podem coexistir, desde que não recebam ownership sobre os mesmos arquivos
Cypress simultaneamente. A aplicação isola estado, mas não coordena edições concorrentes entre runs
distintos no mesmo projeto consumidor.

## Retenção e remoção

A aplicação não apaga runs automaticamente. Defina retenção conforme política do laboratório. Antes
de remover:

1. confirme o `run_id` exato em `list-runs`;
2. exporte/valide evidência necessária;
3. confirme que o run terminou e não será retomado;
4. remova apenas o diretório específico do run por processo aprovado;
5. trate a entrada obsoleta do registry conforme política local.

Não use exclusão recursiva contra workspace, `.agents/state/qa-api-agents` inteiro ou raiz do projeto.

## Automação de aceite

```powershell
.\scripts\run-acceptance.ps1
```

```sh
sh scripts/run-acceptance.sh
```

Opções principais:

- workspace: adiciona doctor do consumidor;
- run ID: adiciona `validate-run`;
- online probe: habilita rede/custo explicitamente;
- workspace + offline script: adiciona um exemplo offline em modo plan;
- full example + autorização Cypress: executa o grafo completo.

O [Checklist de aceite](acceptance-checklist.md) separa verificações automáticas das etapas que
exigem laboratório, chave ou julgamento humano.

O lote final de 2026-08-02 registrou: stress público com 28 endpoints/336 targets sem truncamento;
interrupção/reconstrução SQLite no mesmo volume de 28/336; submission e usage reais validadas pelos
schemas públicos; e build, instalação limpa e smoke da wheel fora do checkout. A suíte terminou com
341 passed e 5 skips explicados de symlink no Windows; coverage combinada 79% (83,72% de linhas e
65,29% de branches); Ruff format/lint, mypy e doctor offline passaram. O provider probe online ficou
honestamente não executado por ausência de credencial. Status/diff e hash do commit pertencem ao
relatório final da entrega.
