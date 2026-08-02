# QA API Agents

Aplicação local para inventariar um backend, descobrir e planejar cobertura de forma incremental,
construir testes Cypress, executar a suíte, analisar falhas, auditar semanticamente o resultado e
aplicar reparos controlados. LangGraph impõe a ordem das fases, filas e gates; LangChain fornece
agentes, tools tipadas e saídas Pydantic estritas e limitadas.

O projeto implementa os perfis experimentais C2 e C3 da skill `qa-api`. C1 é o baseline externo de
um único agente e não faz parte desta aplicação.

## Princípios operacionais

- O grafo é determinístico; nenhum supervisor LLM escolhe a ordem das fases.
- O inventário de endpoints é determinístico; discovery e planejamento usam shards pequenos,
  checkpoints intermediários e reducers que recusam perda, duplicação ou invenção.
- Um OpenAPI explicitamente fornecido é a superfície autoritativa; annotations apenas enriquecem
  pares method/route existentes, evitando fragmentos falsos sem prefixo de controller.
- O backend é somente leitura e tem seu hash verificado durante o run.
- Apenas o diretório Cypress explicitamente autorizado pode receber patches.
- Cada run recebe um snapshot imutável das skills `qa-api` e `graphify`.
- Builders são distribuídos por work units com ownership de paths sem sobreposição.
- Planning cria uma work unit/spec por endpoint; endpoints do mesmo resource recebem paths exclusivos
  e continuam reunidos no manifesto daquele resource.
- Todo agente retorna um schema Pydantic; texto livre não é aceito como contrato.
- O auditor recebe uma invocação nova, sem histórico dos builders.
- Traces locais são obrigatórios e sanitizados; usage ausente continua ausente.
- Janela de contexto, limite de output e reserva de reasoning são capacidades diferentes; uma chamada
  incompatível é recusada antes de chegar ao modelo.
- `.env`, o registro local e o estado dos runs são ignorados pelo Git.
- Vault, `.env`, links que escapam do workspace e comandos fora da allowlist são recusados.

Veja [Arquitetura](docs/architecture.md) e [Segurança](docs/security.md) para os limites completos.

## Pré-requisitos

- Windows PowerShell 7+ ou um shell POSIX compatível;
- `uv`;
- Python 3.12, obtido ou gerenciado pelo `uv`;
- Git 2.30+;
- Node.js 20.19+;
- Graphify `graphifyy[mcp,sql]==0.9.26`;
- as skills irmãs `qa-api` e `graphify` em `<workspace>/.agents/skills` ou, no ambiente de
  desenvolvimento, em `C:\Agents\skills`.

O Cypress pertence ao workspace consumidor. O comando `doctor --workspace` confirma se ele está
declarado no `package.json` aplicável.

## Instalação

Na raiz deste projeto:

```powershell
.\scripts\setup.ps1
```

```sh
sh scripts/setup.sh
```

Os scripts executam `uv sync --frozen --all-groups`, portanto respeitam o `uv.lock`. Para atualizar
intencionalmente o lockfile, use `-UpdateLock` no PowerShell ou `--update-lock` no shell e revise o
diff antes de aceitar a mudança.

Equivalente manual e reproduzível:

```sh
uv sync --frozen --all-groups
uv run qa-agents doctor
```

### Wheel instalada

Configs e prompts públicos de runtime são incluídos na wheel e resolvidos com
`importlib.resources`; a execução instalada não depende do checkout nem do cwd. Para um smoke em
venv limpa no PowerShell:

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

`QA_AGENTS_RESOURCE_ROOT` é somente um override explícito de desenvolvimento: deve ser absoluto,
público e conter `configs/` e `prompts/` completos. A wheel exclui `.env`, caches, estado/registro,
testes e qualquer material privado do laboratório. O smoke instalado continua item obrigatório do
aceite; não presuma sucesso apenas porque `uv run` funciona no checkout.

O `doctor` funciona sem chave e verifica Python, uv, Node, Git, Graphify, manifesto das skills,
lockfile, SQLite, permissões locais e regras de ignore. Para um workspace público:

```powershell
.\scripts\doctor.ps1 -Workspace C:\lab\runs\run-publico
```

```sh
sh scripts/doctor.sh --workspace /lab/runs/run-publico
```

## Quick start offline

Offline significa **sem chamada LLM/OpenRouter**. Um run completo ainda pode executar Cypress e,
portanto, fazer HTTP para o `baseUrl` configurado. O wrapper inicia em `plan` e exige autorização
explícita para `run`.

Prepare:

1. um workspace público com backend e projeto Cypress separados;
2. `.env` e `.agents/state/qa-api-agents/` ignorados no Git do workspace;
3. um JSON de respostas scripted, com uma lista não vazia por papel usado no fluxo;
4. skills públicas em `<workspace>/.agents/skills` ou um `--skills` explícito.

Exemplo seguro, limitado a discovery, planejamento e manifest gate:

```powershell
.\scripts\run-example.ps1 `
  -Workspace C:\lab\runs\run-publico `
  -Backend backend `
  -Cypress cypress `
  -OfflineScript C:\fixtures\approved-script.json
```

```sh
sh scripts/run-example.sh \
  --workspace /lab/runs/run-publico \
  --backend backend \
  --cypress cypress \
  --offline-script /fixtures/approved-script.json
```

Para o grafo completo, acrescente `-Command run -AllowCypressExecution` ou
`--command run --allow-cypress-execution`. Confirme primeiro que a URL é de laboratório. O formato e
o ciclo completo estão no [Runbook de exemplo](docs/example-runbook.md).

Também é possível chamar a CLI diretamente:

```sh
uv run qa-agents plan --workspace <workspace> --profile C2 --offline-script <script.json>
uv run qa-agents run --workspace <workspace> --profile C3 --offline-script <script.json>
```

O modo offline ainda executa os gates, snapshots, hashes, ownership e validações reais; ele apenas
substitui respostas do modelo por uma sequência finita e determinística.

## Configuração segura da OpenRouter

Não escreva a chave em argumentos, scripts, histórico do shell ou `.env.example`. Use entrada
oculta:

```sh
uv run qa-agents configure-openrouter
```

O comando preserva as demais linhas de `<state_root>/.env` e não imprime a chave. No checkout,
`state_root` é `.qa-agents/` e precisa estar ignorado; na wheel instalada, use `QA_AGENTS_HOME` ou o
padrão privado do usuário (`~/.qa-agents`). Depois valide uma chamada pequena:

```sh
uv run qa-agents doctor --online
uv run qa-agents provider-probe --profile C2 --mode balanced
```

O probe executa doze verificações separadas e grava o relatório sanitizado em
`.qa-agents/provider-probe.json`. Ele é a única etapa de aceite que deve ficar pendente até a chave
ser fornecida.

### Variáveis suportadas

Copie somente os nomes necessários de `.env.example` para o ambiente/secret store; deixe valores
secretos vazios no arquivo de exemplo.

| Variável | Padrão/função |
| --- | --- |
| `OPENROUTER_API_KEY` | Obrigatória apenas para chamadas online. |
| `OPENROUTER_RELAY_TOKEN` | Token efêmero do relay; quando presente, tem precedência sobre a chave real. |
| `OPENROUTER_API_BASE` | `https://openrouter.ai/api/v1`; aceita URL HTTP(S) sanitizada de relay interno. |
| `OPENROUTER_MODEL` | `deepseek/deepseek-v4-flash`. |
| `OPENROUTER_APP_TITLE` | `QA API Agents`. |
| `OPENROUTER_APP_URL` | URL opcional da aplicação. |
| `OPENROUTER_PROVIDER_ONLY` | Lista separada por vírgulas; benchmark exige exatamente um slug verificado. |
| `OPENROUTER_PROVIDER_SORT` | Estratégia de ordenação opcional aceita pelo OpenRouter. |
| `OPENROUTER_REQUIRE_PARAMETERS` | `true` por padrão. |
| `OPENROUTER_DATA_COLLECTION` | `deny` por padrão. |
| `OPENROUTER_ZDR` | `false` por padrão. |
| `LANGSMITH_TRACING` | `false` por padrão; tracing local não depende de LangSmith. |
| `LANGSMITH_API_KEY` | Somente para integração LangSmith explicitamente habilitada. |
| `LANGSMITH_PROJECT` | Projeto opcional; padrão `qa-api-agents`. |
| `LANGSMITH_ENDPOINT` | Endpoint LangSmith opcional. |
| `QA_AGENTS_HOME` | State/registry/env gravável da instalação; padrão `~/.qa-agents`. |
| `QA_AGENTS_RESOURCE_ROOT` | Override absoluto de desenvolvimento para `configs/` + `prompts/`; deixe ausente na wheel. |

Parâmetros não secretos também vivem em `configs/models.yaml`, `profiles.yaml`, `limits.yaml` e
`policies.yaml`. Variáveis de ambiente têm precedência para a configuração OpenRouter.

Uma execução online precisa de alguma credencial: `OPENROUTER_RELAY_TOKEN` para um relay autorizado
ou `OPENROUTER_API_KEY` para o endpoint público. O relay apenas troca base URL/autenticação; não é um
proxy aberto e não relaxa `require_parameters`, data collection, ZDR, seleção de provider, schemas,
budgets ou observabilidade. URLs com userinfo, query, fragmento, esquema não HTTP(S) ou caracteres de
controle são recusadas sem ecoar seu valor.

## C2, C3 e roteamento de provider

| Perfil | Discovery | Planner | Builder | Execution analyst | Auditor | Repairer |
| --- | --- | --- | --- | --- | --- | --- |
| C2 | xhigh | xhigh | xhigh | xhigh | xhigh | xhigh |
| C3 | xhigh | xhigh | high | high | xhigh | high |

Todos usam `deepseek/deepseek-v4-flash` por padrão. C2 e C3 diferem apenas na configuração de
modelo/reasoning; regras, tools, prompts, gates e topologia são os mesmos.

O modo `balanced` permite fallback e registra o provider efetivo. O modo `benchmark` exige um único
slug real em `OPENROUTER_PROVIDER_ONLY`, desabilita fallback e falha se a configuração não for
reproduzível:

```sh
uv run qa-agents run --workspace <workspace> --profile C2 --mode balanced
uv run qa-agents run --workspace <workspace> --profile C2 --mode benchmark
```

Não transforme o nome exibido de um provider em slug por suposição. Descubra e valide o slug pelos
endpoints oficiais da OpenRouter antes do benchmark.

## Integração com um run do laboratório

A aplicação recebe apenas o workspace público. Este é o comando canônico fornecido pelo laboratório;
substitua somente os placeholders:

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

- Monte backend, Cypress, skills e, quando aplicável, task/schema público.
- Não monte vault, gold, mutantes ou avaliação privada.
- Use `--backend`, `--cypress`, `--skills` e `--task` quando a descoberta por nome for ambígua.
- O backend pode ser apontado explicitamente, mas permanece somente leitura e hash-verificado.
- O Cypress deve estar dentro do workspace público e não pode sobrepor o backend.
- O run ID deve corresponder exatamente a `^[a-z0-9][a-z0-9-]{2,95}$`; o mesmo valor identifica CLI,
  registro, diretório, checkpoint/thread, artefatos, submission e usage. Colisões não sobrescrevem.
- O único schema de submission reconhecido é `lab-submission.schema.json`, localizado por uma lista
  pública, exata e não recursiva; a instância usa camelCase e JSON Schema draft 2020-12.
- A submission autoritativa é `<workspace>/cypress/lab-submission.json`. Uma cópia referenciada pode
  existir no run, mas não substitui esse arquivo.
- Ausência ou invalidade de schema, divergência de cenários ou mapeamento de teste não verificável
  bloqueia aprovação; títulos de testes nunca são inventados.
- Exporte também usage pública e validada:

```sh
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
```

Consulte [Operações](docs/operations.md) para layout, retenção e inspeção de artefatos.

## CLI

| Comando | Uso |
| --- | --- |
| `qa-agents doctor [--workspace PATH] [--online]` | Diagnóstico local; rede apenas com `--online`. |
| `qa-agents configure-openrouter` | Captura oculta e grava segura da chave. |
| `qa-agents provider-probe [--profile C2] [--mode balanced]` | Probe online sanitizado. |
| `qa-agents snapshot-skills --workspace PATH [--skills PATH]` | Cria snapshot imutável isolado. |
| `qa-agents plan --workspace PATH ...` | Para após planner e manifest gate. |
| `qa-agents run --workspace PATH ...` | Executa o fluxo completo. |
| `qa-agents resume --run-id ID --action ACTION` | Retoma um checkpoint interrompido. |
| `qa-agents status --run-id ID` | Exibe status e próximos nós. |
| `qa-agents inspect --run-id ID` | Exibe estado compacto e sanitizado. |
| `qa-agents export-usage --run-id ID` | Reconstrói usage, CSV, trajetória e resumo. |
| `qa-agents export-lab-usage --run-id ID [--schema PATH]` | Gera `<run_dir>/lab-usage.json` e valida draft 2020-12. |
| `qa-agents validate-run --run-id ID` | Verifica hashes, backend, traces, segredos e vault. |
| `qa-agents list-runs` | Lista o registro local ignorado pelo Git. |

Use `uv run qa-agents <comando> --help` como fonte da assinatura instalada.

## Runs, checkpoints e retomada

`plan` e `run` aceitam `--run-id`. Quando informado pelo laboratório, ele é validado e preservado
sem tradução; somente na ausência da opção é gerado um UUID canônico. O identificador também é o
`thread_id`. Os arquivos ficam em:

```text
<workspace>/.agents/state/qa-api-agents/<run_id>/
```

O registro que permite localizar runs fica em `<state_root>/registry.json`: `.qa-agents/registry.json`
no checkout ou `QA_AGENTS_HOME`/`~/.qa-agents` na instalação. Para retomar:

```sh
uv run qa-agents list-runs
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
uv run qa-agents resume --run-id <id> --action repair
uv run qa-agents resume --run-id <id> --action approve_plan_change --target-id <target-id>
uv run qa-agents validate-run --run-id <id>
```

Ações materiais são `confirm_non_production`, `approve_plan_change`, `repair`,
`accept_product_defect` e `stop`. A aprovação de plan change exige cada `--target-id` explícito;
depois disso somente os paths derivados do work unit podem ser alterados.
Mudanças que tentem converter um target `naoAplica`/pendente/bloqueado sem um novo oracle e revisão
planner-owned encerram de forma bloqueada (`PLAN-CHANGE-REPLAN-REQUIRED`), nunca como aprovação.
`confirm_non_production` só se aplica ao interrupt correspondente do preflight. Nunca aceite defeito
de produto sem evidência e autoridade humana. Um run offline só pode ser retomado enquanto o JSON
scripted original continuar no mesmo caminho registrado.

Discovery e planning gravam a fila determinística, cada resultado de shard e o cursor no checkpoint.
Se o processo cair entre shards, a reconstrução da sessão com o mesmo run/thread continua no próximo
ordinal; reducers exigem o conjunto exato antes de publicar os agregados canônicos. O comando
`resume` acima permanece reservado aos `interrupt()` materiais mostrados por `status`.

## Artefatos

O diretório do run contém `checkpoints.sqlite`, `skill-snapshot/`, `events.ndjson` e `artifacts/`.
Conforme as fases alcançadas, são gerados:

- `endpoint-inventory.json`, filas de discovery/planning e resultados de shards versionados;
- referências/cursors de shards no checkpoint, com usage observada por shard;
- `discovery.json`, `coverage-plan.json`, `work-units.json` e índice de manifestos canônicos;
- resultados de foundation/resource builders;
- validações estáticas e execuções Cypress versionadas;
- análise de execução, auditoria e reparos versionados;
- `final-report.json` ou `incomplete-report.json`;
- `usage.json`, `usage.csv`, `trajectory.json` e `run-summary.json` no diretório do run;
- `lab-usage.json` no diretório do run, somente após validação contra o schema público de usage;
- `lab-submission.json` autoritativo no Cypress e cópia de evidência no run, somente após validação.

Referências no checkpoint incluem path relativo, SHA-256, versão e criador. Não crie
`inventario.md` ou `matriz-cobertura.md` no consumidor; inventário e matriz ficam no relatório JSON.

## Qualidade e aceite

```powershell
.\scripts\run-acceptance.ps1
```

```sh
sh scripts/run-acceptance.sh
```

O fluxo executa sync congelado, smoke da CLI, Ruff, mypy, testes, coverage e doctor offline. Probe
online, workspace real e execução Cypress exigem flags/entradas explícitas. Veja o
[Checklist de aceite](docs/acceptance-checklist.md).

O aceite offline final de 2026-08-02 executou o fixture público OrderFlow: 28 endpoints exatos, 17
shards de discovery com limite 2, 28 shards de planning, 28 work units e 336 targets sem perda,
duplicação ou colisão de path. A retomada SQLite interrompeu e reconstruiu esse mesmo caso de
28 endpoints/336 targets. Os maiores outputs estimados foram 4.100 e 7.340 tokens, respectivamente,
ambos dentro dos limites.

Os dois schemas públicos draft 2020-12 validaram 336 cenários implementados/336 vínculos estáticos e
usage `unavailable` sem métricas inventadas. A wheel foi instalada com dependências em uma venv
Python 3.12 limpa; `qa-agents --help`, `doctor`, snapshot e carregamento de policies passaram fora do
checkout. A suíte final registrou 341 passed e 5 skips explicados de symlink no Windows, cobertura
combinada de 79% (83,72% de linhas; 65,29% de branches), Ruff e mypy limpos. O probe online não foi
executado porque não havia chave OpenRouter nem token de relay configurado; nenhum resultado online
foi inferido. O hash do commit é informado no relatório de entrega, pois não pode ser
autorreferenciado de forma estável neste arquivo.

Comandos individuais:

```sh
uv run ruff format --check .
uv run ruff check .
uv run mypy src
uv run pytest
uv run pytest --cov=qa_agents --cov-report=term-missing
```

## Troubleshooting e limitações conhecidas

Consulte [Troubleshooting](docs/troubleshooting.md) antes de alterar configuração ou permissões.
Limitações que devem permanecer explícitas:

- o probe online depende de `OPENROUTER_RELAY_TOKEN` ou `OPENROUTER_API_KEY`;
- benchmark depende de um slug de provider real e previamente verificado;
- a integração LangSmith é opcional; tracing local é a fonte operacional obrigatória;
- `lab-submission.json` depende de schema público compatível fornecido pelo laboratório;
- `lab-usage.json` depende do schema público `usage.schema.json`; métricas ausentes não são estimadas;
- um roteiro offline precisa conter respostas válidas suficientes para todas as invocações, inclusive
  rodadas de reparo que o cenário alcançar;
- o run real depende de bins locais instalados de Prettier/ESLint/Cypress e pode fazer HTTP; scripts
  arbitrários de `package.json` não são executados;
- Cypress executa JavaScript e não é sandbox de SO. Use somente workspace descartável público e,
  para código consumidor não confiável, uma conta/VM isolada sem vault, `.env` do laboratório, gold,
  mutantes ou avaliação privada montados.

## Documentação

- [Arquitetura](docs/architecture.md)
- [Agentes](docs/agents.md)
- [Segurança](docs/security.md)
- [OpenRouter](docs/openrouter.md)
- [Integração com o laboratório](docs/lab-integration.md)
- [Avaliação](docs/evaluation.md)
- [Operações](docs/operations.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Troubleshooting no Windows](docs/troubleshooting-windows.md)
- [Checklist de aceite](docs/acceptance-checklist.md)
- [Runbook de exemplo](docs/example-runbook.md)
