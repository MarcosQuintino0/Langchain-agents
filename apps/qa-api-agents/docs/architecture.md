# Arquitetura

## Visão geral

O sistema separa decisão probabilística de controle operacional:

- agentes LangChain interpretam fontes e devolvem contratos Pydantic;
- tools tipadas limitam o que cada papel consegue ler, executar ou escrever;
- um `StateGraph` do LangGraph determina ordem, fan-out, gates, reparos e interrupções;
- artefatos grandes ficam no filesystem; o estado guarda referências verificáveis;
- `SqliteSaver` persiste checkpoints locais e usa o `run_id` como `thread_id`.

Não existe supervisor LLM. Rotas condicionais são funções Python puras que leem status, blockers,
findings, orçamento e limite de reparos.

## Topologia do grafo

```mermaid
flowchart TD
    start([START]) --> preflight["preflight"]
    preflight -->|"aceito"| inventory["endpoint_inventory"]
    preflight -->|"rejeitado"| incomplete["incomplete_report"]
    inventory -->|"fila válida"| discovery["discovery_shard_agent"]
    inventory -->|"capacidade rejeitada"| incomplete
    discovery -->|"próximo ordinal"| discovery
    discovery -->|"fila completa"| reduce_discovery["reduce_discovery"]
    discovery -->|"falha/budget"| incomplete
    reduce_discovery --> discovery_gate["discovery_gate"]
    discovery_gate -->|"aceito"| prepare_planning["prepare_planning"]
    discovery_gate -->|"rejeitado"| incomplete
    prepare_planning -->|"fila válida"| planner["planner_shard_agent"]
    prepare_planning -->|"capacidade rejeitada"| incomplete
    planner -->|"próximo ordinal"| planner
    planner -->|"fila completa"| reduce_planning["reduce_planning"]
    planner -->|"falha/budget"| incomplete
    reduce_planning --> manifest_gate["manifest_gate"]
    manifest_gate -->|"plan"| final["final_report"]
    manifest_gate -->|"run aceito"| foundation["foundation_builder"]
    manifest_gate -->|"rejeitado"| incomplete
    foundation --> shard["shard_work"]
    shard --> builders["resource_builder × N"]
    builders --> merge["merge_gate"]
    shard -->|"N = 0"| merge
    merge --> format["format_and_lint"]
    format --> structural["structural_gate"]
    structural -->|"aceito"| cypress["cypress_execution"]
    structural -->|"rejeitado"| incomplete
    cypress --> analyst["execution_analyst"]
    analyst --> auditor["independent_auditor"]
    auditor --> decision["decision_gate"]
    decision -->|"final ou product_defect"| final
    decision -->|"repair"| repairer["repair_agent"]
    repairer --> format
    decision -->|"human"| human["human_interrupt"]
    human -->|"repair"| repairer
    human -->|"accept_product_defect"| final
    human -->|"stop"| incomplete
    decision -->|"incomplete ou budget_exhausted"| incomplete
    final --> finish([END])
    incomplete --> finish
```

### Edges e gates

| Origem | Gate/decisão | Destino possível |
| --- | --- | --- |
| `preflight` | paths, produção, ignores, skills, Graphify e hashes | inventário ou relatório incompleto |
| `endpoint_inventory` | enumeração estática, ordenação, hash e capacidade de discovery | fila de discovery ou incompleto |
| `reduce_discovery` | conjunto exato de shards, hashes e identidade de endpoints | discovery gate ou incompleto |
| `discovery_gate` | completude de endpoint, inputs, relações, incertezas, Graphify e drift | preparação de planning ou incompleto |
| `prepare_planning` | uma tarefa por endpoint e capacidade de output/contexto | fila de planning ou incompleto |
| `reduce_planning` | todos os endpoints/CAT01–CAT12, targets, manifests e work units exatos | manifest gate ou incompleto |
| `manifest_gate` | CAT01–CAT12, oráculos, targets, work units, ownership e validador da skill | foundation, final de plan ou incompleto |
| `structural_gate` | formato/lint, backend imutável, ownership, manifesto, segredos e padrões proibidos | Cypress ou incompleto |
| `decision_gate` | execução, auditoria, defeito, findings, orçamento e rounds | final, reparo, humano ou incompleto |
| `human_interrupt` | ação humana explícita | reparo, defeito aceito ou incompleto |

`merge_gate` consolida os retornos das branches e registra blockers de builder/target. A validação
estática subsequente continua sendo executada, mantendo evidência determinística do estado material
produzido antes de uma decisão final.

Quando um OpenAPI é fornecido explicitamente, seus pares method/route são a superfície pública
autoritativa. O scan de annotations pode enriquecer esses endpoints com fontes, mas fragmentos sem o
prefixo de controller não criam rotas adicionais. Sem contrato explícito, o inventário usa apenas as
declarações estáticas suportadas e ordenação canônica.

## Sequência das responsabilidades

| Papel/fase | Entrada principal | Saída | Tools do agente | Reasoning C2/C3 |
| --- | --- | --- | --- | --- |
| Inventário | backend/contrato público e hash | `EndpointInventory` + fila | nó Python determinístico, sem LLM | — |
| Discovery shard | fatia exata de endpoint/controller/resource | `DiscoveryShardResult` | Graphify, busca/leitura limitada, contrato e migration | xhigh/xhigh |
| Reducer de discovery | inventário, fila e todos os resultados | `DiscoveryReport` canônico | nó Python determinístico, sem LLM | — |
| Planning shard | um endpoint e sua fatia de discovery | `PlanningShardResult` | leitura limitada à fatia | xhigh/xhigh |
| Reducer de planning | fila e todos os resultados | `PlanningResult` canônico | nó Python determinístico, sem LLM | — |
| Foundation builder | plano e paths compartilhados | `BuilderResult` | work unit, fontes atribuídas e patches owned | xhigh/high |
| Resource builder | uma work unit | `BuilderResult` | mesmas tools, reduzidas ao ownership da branch | xhigh/high |
| Execution analyst | execução e plano | `ExecutionAnalysis` | leitura de backend, specs e relatórios | xhigh/high |
| Independent auditor | backend, plano, specs e execução | `AuditReport` | leitura e checks readonly | xhigh/xhigh |
| Repairer | findings aprovados e paths derivados | `RepairReport` | leitura de finding/arquivo e patch aprovado | xhigh/high |

Cada agente recebe `prompts/common.md`, seu prompt específico e somente o bundle de policies do seu
papel. O `PolicyLoader` resolve essas policies dentro do snapshot do run e registra o recebimento sem
repassar histórico integral entre agentes.

C2 e C3 usam a mesma topologia, ordem de shards, prompts, policies, schemas, tools, gates e reducers.
A comparação altera somente a configuração declarada de modelo/reasoning por papel.

## Structured output e isolamento

`AgentInvoker` cria uma invocação estruturada com o schema específico do papel. A estratégia é:

1. JSON Schema strict via `ProviderStrategy`;
2. fallback controlado para `ToolStrategy` somente quando o provider sinaliza falta de capacidade;
3. validação Pydantic em todos os casos;
4. uma única repetição de formato;
5. falha explícita se o contrato continuar inválido.

O modelo scripted segue a mesma fronteira e consome uma sequência finita de respostas. Não há ciclo
silencioso de fixtures. Para o auditor, `fresh=True` cria um grafo de agente novo, sem memória das
invocações de autoria.

Os schemas expostos ao modelo são `DiscoveryShardResult` e `PlanningShardResult`, ambos estritos,
limitados em cardinalidade e tamanho serializado. `DiscoveryReport` e `PlanningResult` são agregados
produzidos somente por reducers determinísticos; nenhum modelo devolve o documento inteiro em um run
sharded.

## Capacidade de contexto, output e reasoning

Cada tarefa persiste uma estimativa separada de input e output. Uma chamada só pode ser criada quando:

```text
estimated_input_tokens + max_output_tokens + safety_margin_tokens <= context_window_tokens
estimated_output_tokens + reasoning_reserve_tokens <= max_output_tokens
```

`context_window_tokens` mede a janela compartilhada por input e resposta; `max_output_tokens` limita
a completion. Eles não são intercambiáveis. Reasoning `high`/`xhigh` consome headroom da resposta e
tende a elevar latência/custo, por isso existe `reasoning_reserve_tokens`. Aumentar cegamente
`max_tokens` pode violar a janela ou ampliar custo sem resolver um shard grande. A correção operacional
é reduzir o shard/complexidade, ajustar limites compatíveis com capacidade publicada ou bloquear a
configuração antes da chamada.

Os defaults e overrides por papel ficam em `configs/limits.yaml`: cardinalidade máxima de shard,
janela de contexto, output máximo, reserva de reasoning, chamadas de modelo/tool e passos do grafo.

## Estado compacto

`QaRunState` é um `TypedDict` dividido conceitualmente em:

- identidade: `run_id`, `condition`, `profile`, `provider_mode`, `offline`;
- roots públicos: workspace, backend, Cypress, task, snapshot e run dir;
- integridade: hashes do backend, skills e lock do Graphify;
- referências: inventário, filas e resultados de shards, discovery, plano, work units, manifestos,
  validação, execução, triage, auditoria, reparo e relatório final;
- cursores incrementais: ordinal seguinte e contagem total de discovery/planning;
- fan-out: work units pendentes, resources, ownership e resultados dos builders;
- controle: status, decision, rounds, blockers e resposta humana;
- observabilidade: usage agregado, usage por shard, events e arquivos alterados.

Listas provenientes de branches usam reducers que retornam novas listas. Usage combina apenas
valores numéricos presentes; campos ausentes não viram zero. Artefatos grandes, prompts, código do
backend e outputs integrais de comando não entram no checkpoint.

## Referências e single writer

Uma referência de artefato contém path relativo ao run, SHA-256, versão e criador. A leitura valida
que o path permanece dentro do run e que o hash ainda coincide.

| Proprietário | Artefatos exclusivos |
| --- | --- |
| Nó de inventário | `endpoint-inventory.json` e `discovery-queue.json` |
| Discovery shards | `vN/discovery-shard.json`; reducer publica `discovery.json` |
| Preparação de planning | `planning-queue.json`; cada tarefa identifica um endpoint |
| Planning shards | `vN/planning-shard.json`; reducer publica plano/work units/manifests canônicos |
| Foundation builder | `foundation-result.json` |
| Resource builder | um resultado por `work_unit_id` |
| Execução determinística | validação estática e execução Cypress versionadas |
| Execution analyst | análise versionada |
| Auditor | auditoria versionada |
| Repairer | reparo versionado |
| Grafo | relatórios final/incompleto, cópia de submission e cópia de usage pública |
| Observabilidade | events, usage, trajetória, run summary e `<run_dir>/lab-usage.json` |

O `ArtifactStore` rejeita combinações owner/nome fora dessa tabela. Builders não escrevem os JSONs
do grafo: devolvem patches e resultados; o nó determinístico materializa apenas paths de sua
allowlist.

Filas e resultados têm hashes de input/task, ordem canônica e versão. Cada shard concluído acrescenta
uma referência imutável, atualiza seu cursor e registra usage observada antes do próximo ordinal. O
reducer recusa resultado faltante, extra, duplicado, fora da tarefa ou com hash divergente. Em
planning, ele também exige um shard por endpoint, target IDs globalmente únicos, CAT01 nunca N/A,
CAT08 aplicável, manifests coerentes, uma work unit por endpoint e ownership de paths sem
sobreposição. Se um resource possui vários endpoints, seus specs recebem sufixos hash distintos e o
manifesto permanece agregado por resource; nenhuma unidade ultrapassa o limite de 96 targets.

## Fan-out e merge

Após o foundation builder:

1. `shard_work` lê `WorkUnits` e publica o mapa de ownership;
2. `dispatch_resource_builders` cria um `Send("resource_builder", branch_state)` por unidade;
3. cada branch recebe apenas sua work unit e referências comuns mínimas;
4. o reducer agrega resultados e changed files sem compartilhar memória mutável;
5. `merge_gate` ordena por `work_unit_id` e exige retorno e targets exatos;
6. colisões entre foundation e resources já devem ter sido rejeitadas pelo manifest gate.

Um patch é recusado se usar traversal, path absoluto, link, arquivo fora do ownership, manifesto
congelado ou backend. Assim, paralelismo não amplia autoridade.

## Validação e execução

Os comandos de formato, lint, validação da skill e Cypress são executados por nós determinísticos,
não por shell irrestrito oferecido ao modelo. O executor:

- ignora scripts de `package.json` e chama bins Node locais conhecidos diretamente;
- usa argv sem shell e recusa npm/npx como fronteira de execução;
- limita cwd, executáveis, ambiente, duração e tamanho de saída;
- bloqueia primitivas Cypress/Node de processo e filesystem nas fontes executáveis;
- verifica hash do backend, ownership e mutações laterais no workspace público;
- executa smoke, recurso alterado e suíte completa como escopos distintos quando aplicável.

O executor não é um sandbox do sistema operacional. A fronteira operacional exige um workspace
descartável exclusivamente público; isolamento forte de código consumidor hostil deve ser fornecido
pela conta/VM do laboratório.

O relatório de execução distingue `passed`, `failed`, `not_executed` e `blocked`. O analyst não
edita na primeira passada; o auditor permanece read-only.

## Reparos

Somente findings do auditor com `approved_for_repair=true` alimentam o repairer. Paths permitidos
são derivados do endpoint do finding e de sua única work unit, não inventados pelo agente. O
`RepairReport` contabiliza cada finding aprovado exatamente uma vez. Finding omitido, explicitamente
não resolvido, round divergente ou patch sem delta de bytes termina bloqueado antes de nova auditoria.
Após o patch:

```text
repair_agent -> format_and_lint -> structural_gate -> Cypress -> analyst -> auditor -> decision
```

O padrão é `max_repair_rounds: 2`. Atingir orçamento ou limite não converte o run em aprovado. O
relatório termina honestamente como incomplete, blocked, product defect ou budget exhausted,
conforme evidência e rota alcançada.

## Interrupções e retomada

`interrupt()` aparece apenas em decisões materiais:

- preflight detecta possível produção ou condição que requer decisão;
- plan change e achados normativos `missing_target`/`false_na` exigem autoridade humana; o grafo
  os converte em decisões por target, deriva exatamente um work unit pelo endpoint e só então
  libera builder/repairer.

Cada transição material é persistida pelo checkpointer SQLite em
`<run_dir>/checkpoints.sqlite`. O mesmo `run_id` é sempre reutilizado como `thread_id`, inclusive
após reiniciar o processo. `status` lê `values` e `next`; `inspect` sanitiza o snapshot; `resume`
envia um `Command(resume=...)`.

Discovery e planning também fazem checkpoint a cada shard. A reconstrução de uma sessão existente
valida run dir, checkpoint, registry e run ID, recarrega referências/cursor e continua no ordinal
seguinte sem repetir os concluídos. Isso é retomada operacional entre nós; `qa-agents resume` continua
sendo a interface para interrupções humanas (`interrupt()`), não uma autorização para sobrescrever
um run. Um novo `plan/run --run-id` que colida com diretório existente falha fechado.

Não mova o workspace, o JSON scripted de um run offline ou a raiz de skills entre interrupção e
retomada. Não altere `CYPRESS_BASE_URL`, variáveis `CYPRESS_*` usadas por configuração dinâmica ou
`baseUrl`; o fingerprint de configuração e alvo faz a retomada falhar fechada. A confirmação de alvo
não local é persistida separadamente da última decisão humana e vale somente para o fingerprint
confirmado. O registro local guarda esses caminhos para reconstruir a mesma sessão.

## Observabilidade

Existem duas fontes de evento no mesmo `events.ndjson`:

- lifecycle determinístico dos nós do grafo;
- callbacks de chamadas LLM, associados ao papel correto.

`LocalTraceWriter` recarrega eventos existentes em uma retomada e gera atomicamente:

- `usage.json` e `usage.csv`;
- `trajectory.json`;
- `run-summary.json`.

Cada shard registra papel, ordinal, ID, capacidade estimada, chamadas de modelo/tool e contagens de
tokens/custo somente quando observadas. A soma pública não converte ausência em zero e não estima
tokens ou custo faltantes.

Tokens, custo, provider efetivo, modelo efetivo e fallback só são publicados quando observados ou
calculáveis por preço explicitamente fornecido. Prompt, resposta integral, chave e paths sensíveis
não fazem parte desses relatórios.

## Contratos públicos do laboratório

O identificador canônico corresponde a `^[a-z0-9][a-z0-9-]{2,95}$` e é propagado sem tradução para
registry, run dir, checkpoint/thread, eventos, artefatos, `lab-submission.json` e `lab-usage.json`.
Um UUID só é gerado quando `--run-id` está ausente.

O exporter de submission localiza somente `lab-submission.schema.json` em candidatos públicos
explícitos (`task/schemas`, `workspace/contract/schemas` e `workspace/schemas`) e valida draft 2020-12,
referências locais e instância camelCase. O arquivo autoritativo é
`<workspace>/cypress/lab-submission.json`. Cada cenário deriva de um target canônico; `implemented`
exige binding verificável target → spec → suite/title → tags → resultado, sem fabricar título.

O exporter de usage localiza `usage.schema.json`, escreve `<run_dir>/lab-usage.json` e representa
`available`, `partial` ou `unavailable` conforme dados realmente observados. Subcontagens precisam ser
coerentes (`cachedInputTokens <= inputTokens`, `reasoningTokens <= outputTokens` e total não inferior
à base conhecida). `available` exige ainda modelo/modelVersion, retries e tempo de intervenção humana
observados; caso contrário o estado permanece `partial`. Erro de schema ou rastreabilidade impede
aprovação em vez de produzir um contrato aproximado.

## Diretórios em runtime

```text
<state_root>/                 # checkout: .qa-agents; instalado: QA_AGENTS_HOME ou ~/.qa-agents
├── registry.json
└── provider-probe.json

<workspace>/.agents/state/qa-api-agents/<run_id>/
├── checkpoints.sqlite
├── events.ndjson
├── usage.json
├── usage.csv
├── lab-usage.json              # quando há schema público válido
├── trajectory.json
├── run-summary.json
├── skill-snapshot/
│   ├── snapshot-manifest.json
│   └── skills/{qa-api,graphify}/...
└── artifacts/
    ├── discovery/
    │   ├── endpoint-inventory.json
    │   ├── discovery-queue.json
    │   ├── discovery.json
    │   └── vN/discovery-shard.json
    ├── planner/
    │   ├── planning-queue.json
    │   ├── coverage-plan.json
    │   └── vN/planning-shard.json
    ├── resource_builders/
    ├── execution/vN/
    ├── auditor/vN/
    ├── repairer/vN/
    └── graph/
```

Os dois diretórios de estado devem permanecer ignorados pelo Git.

## Recursos instalados

A wheel inclui somente `qa_agents`, configs e prompts públicos de runtime. O carregamento normal usa
`importlib.resources`, portanto CLI, policies e schemas internos funcionam fora do checkout e não
dependem do cwd. `QA_AGENTS_RESOURCE_ROOT` permite override absoluto e validado para desenvolvimento;
um root incompleto, relativo, sensível ou com traversal é recusado. `.env`, registry, caches, testes,
runs e material privado do laboratório não pertencem à wheel.
