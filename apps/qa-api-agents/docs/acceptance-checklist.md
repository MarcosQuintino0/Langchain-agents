# Checklist de aceite

Use este checklist para uma release ou experimento. Um item só deve ser marcado após registrar a
evidência indicada. “Teste passou” não substitui verificações que dependem de chave, workspace ou
julgamento humano.

## 1. Escopo e repositório

- [ ] A aplicação está em `C:\Agents\apps\qa-api-agents`.
- [ ] `git status --short -- apps/qa-api-agents` foi registrado antes/depois.
- [ ] Nenhum arquivo fora da aplicação foi alterado pela instalação.
- [ ] Nenhum push ou publicação de pacote foi realizado.
- [ ] Skills originais `C:\Agents\skills\qa-api` e `graphify` permanecem inalteradas.
- [ ] Nenhum backend, vault, gold, mutante ou avaliação privada foi criado/modificado.

Evidência sugerida: status/diff revisado, lista de arquivos e declaração do operador.

## 2. Ambiente e dependências

- [ ] Python ativo é 3.12.x.
- [ ] `uv` está disponível.
- [ ] `uv.lock` existe e `uv lock --check` passa.
- [ ] `uv sync --frozen --all-groups` passa em ambiente limpo.
- [ ] Node >= 20.19 e Git >= 2.30.
- [ ] Graphify ativo é exatamente 0.9.26.
- [ ] Manifesto da skill Graphify declara version 0.9.26/package `graphifyy`.
- [ ] SQLite/checkpointer consegue criar, gravar e reler um banco.
- [ ] `.env`, `.qa-agents/` e run state estão ignorados.

Comando:

```sh
uv run qa-agents doctor
uv run qa-agents doctor --workspace <fixture-ou-workspace-publico>
```

Resultado esperado: exit code 0; OpenRouter pode ficar `skipped` sem `--online`.

## 3. Estrutura e configuração

- [ ] Existem configs de models, profiles, policies e limits.
- [ ] Existem prompts common + seis papéis.
- [ ] C2 usa o mesmo modelo/reasoning xhigh para todos.
- [ ] C3 usa xhigh em discovery/planner/auditor e high nos demais.
- [ ] C2 e C3 não alteram prompts, policies, tools ou grafo.
- [ ] Modelo efetivo padrão é `deepseek/deepseek-v4-flash`.
- [ ] `OPENROUTER_MODEL` substitui o modelo efetivo de todos os papéis quando definido.
- [ ] Balanced permite fallback e benchmark exige provider único/fallback off.
- [ ] Limits incluem no máximo duas rodadas de reparo por padrão.
- [ ] Limits separam contexto, output, margem e reserva de reasoning por papel.
- [ ] Discovery/planning recusam capacidade incompatível antes da chamada; `high`/`xhigh` não é
  tratado como output gratuito.
- [ ] LangSmith é opcional e false por padrão.
- [ ] `OPENROUTER_API_BASE` tem default público e aceita somente relay HTTP(S) sanitizado.
- [ ] `OPENROUTER_RELAY_TOKEN` tem precedência sobre a chave real, e alguma autenticação é exigida
  online.
- [ ] Relay preserva policies, routing, schemas, budgets e observabilidade.

Evidência: testes de configuração e inspeção dos YAMLs.

## 4. Papéis e contratos

- [ ] Existem discovery, planner, builder, execution analyst, auditor e repairer.
- [ ] Cada papel recebe apenas seu bundle de policies.
- [ ] Cada papel recebe somente sua allowlist de tools.
- [ ] Todo output é validado por schema Pydantic strict.
- [ ] Discovery/planner retornam schemas de shard limitados; agregados canônicos são reducers sem LLM.
- [ ] ProviderStrategy strict é preferida.
- [ ] Fallback para ToolStrategy ocorre apenas por incompatibilidade de capacidade.
- [ ] Existe exatamente uma repetição de formato.
- [ ] Texto livre inválido é recusado.
- [ ] Auditor usa invocação nova e não recebe defesa/histórico do builder.
- [ ] Repairer só atua sobre finding aprovado e paths derivados.

Evidência: testes unitários/contract de agentes, models e tools.

## 5. Grafo e trajetória

- [ ] O grafo começa em preflight.
- [ ] Inventário determinístico precede discovery e usa OpenAPI explícito como superfície autoritativa.
- [ ] Discovery é particionado por endpoint/controller/resource, checkpointado e reduzido antes do gate.
- [ ] Planning usa um shard por endpoint e é reduzido antes do manifest gate.
- [ ] Reducers recusam shard faltante, extra, duplicado ou com hash/endpoint divergente.
- [ ] CAT01–CAT12 existem por endpoint; CAT01 nunca é N/A e CAT08 permanece aplicável.
- [ ] Target IDs são únicos, manifests exatos e nenhum resultado parcial se perde.
- [ ] Planner/manifest gate precedem qualquer spec.
- [ ] Foundation precede resource builders.
- [ ] Fan-out usa `Send` e merge determinístico.
- [ ] Gates não podem ser pulados por agente.
- [ ] Cypress precede analyst e auditor.
- [ ] Auditor precede decision.
- [ ] Repairer só é alcançado após finding reparável.
- [ ] Cada reparo retorna a format/lint e nova auditoria.
- [ ] Limite de duas rodadas termina honestamente.
- [ ] Budget exhausted nunca vira approved.
- [ ] Human interrupt só ocorre em decisão material.

Cenários scripted necessários:

- [ ] caminho aprovado;
- [ ] discovery rejeitado;
- [ ] manifesto rejeitado;
- [ ] fan-out com builders paralelos;
- [ ] falha de um builder;
- [ ] falha Cypress corrigível;
- [ ] defeito de produto;
- [ ] false N/A encontrado pelo auditor;
- [ ] duas rodadas de reparo;
- [ ] budget exhausted;
- [ ] human interrupt;
- [ ] checkpoint e resume.
- [ ] queda após discovery parcial e após planning parcial retoma o próximo ordinal sem duplicação.
- [ ] stress com 28 endpoints produz exatamente 336 targets.
- [ ] recurso com múltiplos endpoints recebe work unit/spec/ownership exclusivos por endpoint.

Evidência: testes marcados `integration`/`trajectory` e `trajectory.json` dos cenários.

Registro parcial do ensaio de escala, ainda sem marcar aceite global: OpenAPI explícito produziu 28
endpoints exatos; `max_endpoints_per_shard=2` produziu 17 shards de discovery; planning produziu 28
shards, 28 work units e 336 targets; maiores estimates observados foram 4.100 tokens em discovery e
7.340 em planning, ambos dentro dos limites configurados.

## 6. Estado, artefatos e resume

- [ ] Estado contém somente campos compactos/referências.
- [ ] Referências incluem path, hash, versão e criador.
- [ ] Filas, refs de shard, cursores e usage por shard sobrevivem à reconstrução do processo.
- [ ] ArtifactStore impõe single writer.
- [ ] Snapshot inclui qa-api/graphify, hashes e manifesto; symlink é recusado.
- [ ] Builders não colidem nem escrevem fora da allowlist.
- [ ] SQLite é persistente em uso local; memória é usada somente em testes adequados.
- [ ] `thread_id` deriva do/é igual ao `run_id`.
- [ ] `plan/run --run-id` preserva o ID do laboratório, valida
  `^[a-z0-9][a-z0-9-]{2,95}$`, gera UUID só quando ausente e recusa colisão sem overwrite.
- [ ] `status` e `inspect` leem o checkpoint correto.
- [ ] `resume` preserva run/thread e aceita somente ações implementadas.
- [ ] Dois runs não compartilham estado.
- [ ] Final report contém inventário/matriz sem criar Markdown duplicado no consumidor.
- [ ] Submission autoritativa só é gerada em `<workspace>/cypress/lab-submission.json` com
  `lab-submission.schema.json` público draft 2020-12 válido.
- [ ] Mapeamento target → spec → suite/title → tags → resultado é verificado; título não é inventado.

Comandos:

```sh
uv run qa-agents list-runs
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
uv run qa-agents export-usage --run-id <id>
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
uv run qa-agents validate-run --run-id <id>
```

## 7. Segurança

- [ ] Traversal e paths absolutos de tool são bloqueados.
- [ ] Escape por symlink/junction é bloqueado ou testado conforme capacidade do SO.
- [ ] Backend/Cypress/run não podem se sobrepor indevidamente.
- [ ] Escrita no backend é bloqueada e hash drift é detectado.
- [ ] `.env` e vault são bloqueados para leitura/contexto.
- [ ] Shell irrestrito não é entregue a agente.
- [ ] Executáveis, cwd, ambiente, timeout e output são limitados.
- [ ] Manifesto existe antes do primeiro spec e fica protegido.
- [ ] Auditor não escreve; builder não altera plano; repairer exige finding.
- [ ] Secret scan e vault scan do run passam.
- [ ] Full example exige confirmação da URL/execução Cypress.
- [ ] Schemas são procurados somente em candidatos públicos exatos; private/results/runs/canary e
  `$ref` externo são recusados.
- [ ] Relay URL não aceita userinfo/query/fragmento e erros não ecoam credenciais.
- [ ] `lab-usage.json` não contém prompts, respostas, headers, tokens de auth ou paths privados.

Comando por run:

```sh
uv run qa-agents validate-run --run-id <id>
```

Skips de symlink no Windows só são aceitáveis quando a conta realmente não possui privilégio para
criar link e todos os demais testes de path passam; registre o skip.

## 8. Observabilidade

- [ ] `events.ndjson` é append-only durante o run e pode ser recarregado.
- [ ] Cada chamada LLM associa o callback ao papel correto.
- [ ] Requested/effective model, provider e endpoint são registrados quando conhecidos.
- [ ] Reasoning, duração, tool calls, finish reason, fallback e erro sanitizado são representados.
- [ ] Input/cached/output/reasoning/total tokens não são inventados.
- [ ] Custo retornado é preservado; cálculo usa somente pricing explícito.
- [ ] Existem `usage.json`, `usage.csv`, `trajectory.json`, `run-summary.json`.
- [ ] `<run_dir>/lab-usage.json` valida com `usage.schema.json` draft 2020-12.
- [ ] `available`/`partial`/`unavailable` refletem presença real; cached/reasoning/total respeitam
  relações de subcontagem e base.
- [ ] Usage por shard associa ordinal/ID/capacidade e não estima métricas ausentes.
- [ ] Resumo inclui agentes sem usage e fases com erro.
- [ ] Custo por target só existe com denominador e custo conhecidos.
- [ ] Prompt/resposta/chave/vault não aparecem nos relatórios.
- [ ] LangSmith off não causa rede; quando on, usa run_id/thread, metadata mínima e oculta I/O.

Evidência: testes de observabilidade + inspeção sanitizada de um run scripted.

## 9. Qualidade automatizada

Execute:

```sh
uv run ruff format --check .
uv run ruff check .
uv run mypy src
uv run pytest
uv run pytest --cov=qa_agents --cov-report=term-missing
```

- [x] Ruff format passa.
- [x] Ruff lint passa.
- [x] Mypy strict passa em `src`.
- [x] Todos os testes offline passam sem `OPENROUTER_API_KEY`.
- [x] Coverage foi gerada e registrada no relatório final do trabalho.
- [x] Não há warnings/skips inexplicados; os 5 skips são a limitação WinError 1314 de symlink.
- [x] Wheel foi construída e instalada numa venv Python 3.12 limpa.
- [x] `qa-agents --help` e `qa-agents doctor` da wheel passam em cwd fora do checkout, sem
  `PYTHONPATH`/`QA_AGENTS_RESOURCE_ROOT`.
- [x] Wheel contém configs/prompts públicos e exclui `.env`, registry/state, caches, testes e dados
  privados do laboratório.

Automação equivalente:

```powershell
.\scripts\run-acceptance.ps1
```

```sh
sh scripts/run-acceptance.sh
```

## 10. Exemplo scripted e laboratório público

- [x] O exemplo usa exclusivamente fixture pública.
- [x] O roteiro offline cobre todas as invocações do cenário.
- [x] O backend fixture continua com o mesmo hash.
- [x] Manifestos, specs e relatórios esperados foram gerados.
- [x] Fan-out ocorreu sem colisão.
- [x] Um cenário de reparo retornou aos gates.
- [x] Um cenário interrompido foi retomado pelo SQLite.
- [x] O stress de 28 endpoints produz 17 shards de discovery (`max=2`), 28 de planning, 28 work
  units, 336 targets e nenhum target/path duplicado.
- [x] Maior estimate observado (4.100 discovery/7.340 planning) cabe nos limites do ensaio.
- [x] `lab-submission.json` real valida, usa camelCase e fica no Cypress autoritativo.
- [x] `lab-usage.json` real valida e preserva ausência honesta de token/custo.
- [x] Um segundo run não herdou artefato/model cursor/checkpoint do primeiro.

Use [Runbook de exemplo](example-runbook.md). Um run completo pode fazer HTTP; use somente API fixture
ou laboratório autorizado.

Comando canônico do laboratório:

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

## 11. OpenRouter online — pendente até a chave

Configure sem expor:

```sh
uv run qa-agents configure-openrouter
```

Depois:

```sh
uv run qa-agents doctor --online
uv run qa-agents provider-probe --profile C2 --mode balanced
```

- [ ] Chamada textual.
- [ ] Tool calling.
- [ ] Tool strict.
- [ ] Structured Pydantic.
- [ ] `create_agent` com tool + structured output.
- [ ] Reasoning high.
- [ ] Reasoning xhigh.
- [ ] Usage metadata.
- [ ] Modelo/provider/endpoint efetivos.
- [ ] Fallback observado ou inconclusive honesto.
- [ ] `require_parameters=true`.
- [ ] `data_collection=deny`.
- [ ] Relatório não contém chave nem prompts completos.

Para benchmark:

- [ ] Slug foi obtido de fonte oficial, não inferido.
- [ ] Exatamente um provider está configurado.
- [ ] Fallback está off.
- [ ] Repetições usam mesmo provider/profile/limits.

## 12. Comandos finais obrigatórios

```sh
# Qualidade offline
uv sync --frozen --all-groups
uv run ruff format --check .
uv run ruff check .
uv run mypy src
uv run pytest
uv run pytest --cov=qa_agents --cov-report=term-missing
uv run qa-agents doctor

# Probe — somente depois de configurar chave/token e autorizar chamada faturável
uv run qa-agents provider-probe --profile C2 --mode balanced

# Wheel
uv build --wheel

# Experimento C2
qa-agents run --workspace /workspace --backend backend --cypress cypress --skills .agents/skills \
  --task contract --run-id <RUN_ID_C2> --profile C2 --mode balanced

# Experimento C3
qa-agents run --workspace /workspace --backend backend --cypress cypress --skills .agents/skills \
  --task contract --run-id <RUN_ID_C3> --profile C3 --mode balanced

# Usage pública (repita por run)
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
```

No relatório de aceite registre ainda:

- dependências/versões e instalações realizadas;
- comandos executados, testes, coverage e skips;
- arquivos modificados;
- limitações e itens pendentes pela chave/laboratório;
- resultado de `git status`/diff, commit e push.

## 13. Registro final — 2026-08-02

Os campos abaixo registram somente saídas da execução final coordenada:

| Campo | Valor |
| --- | --- |
| Status de aceite | Aceite offline aprovado; probe online separado e não executado sem credencial |
| Total de testes/pass/fail/skip | 346 coletados; 341 passed; 0 failed; 5 skipped (WinError 1314/symlink) |
| Coverage total e branch | 79% combinada; 83,72% linhas; 65,29% branches |
| Ruff format/lint e mypy | Todos passaram |
| Stress/restart executados no lote final | Passou: 28 endpoints, 17+28 shards, 28 units, 336 targets; resume SQLite 28/336 |
| Submission pública real validada | Passou: 336 cenários/bindings, 0 erros, draft 2020-12 |
| Usage pública real validada | Passou: `unavailable` honesto, sem métricas inventadas, draft 2020-12 |
| Wheel instalada/CLI/doctor externo | Passou: venv Python 3.12 limpa, cwd externo, snapshot e 3 policies |
| Provider probe (ou motivo honesto de ausência) | Não executado: chave OpenRouter e token de relay ausentes |
| `git status`/diff final revisado | Revisão final restrita a `apps/qa-api-agents`; detalhes no relatório de entrega |
| Commit/hash final | Informado no relatório de entrega; não autorreferenciado neste commit |

Só marque a entrega pronta quando stress, retomada, submission, usage e wheel instalada estiverem
verdes junto dos checks finais. A existência dos testes não substitui essa execução.
