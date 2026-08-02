# Runbook de exemplo

Este runbook mostra um ciclo seguro e reproduzível. Substitua placeholders por paths públicos. Nunca
use o workspace original da fixture diretamente: trabalhe em uma cópia descartável ou em um run
público autorizado.

## 1. Defina o cenário

Escolha uma das modalidades:

- `plan` offline: valida discovery/plano/manifestos sem LLM nem Cypress; padrão recomendado para o
  primeiro contato;
- `run` offline: sem LLM, mas executa validações e comandos Cypress reais do workspace;
- `run` online: usa OpenRouter e executa Cypress real;
- testes de integração: usam fixture e executor in-process, sem API/chave.

Offline não significa sem efeitos no filesystem: planner materializa manifestos e builders podem
escrever specs. Full run também pode fazer HTTP.

## 2. Prepare uma cópia pública

Layout mínimo:

```text
<workspace>/
├── .gitignore
├── .agents/skills/qa-api/...
├── .agents/skills/graphify/...
├── backend/...
└── cypress/
    ├── package.json
    └── cypress.config.*
```

No `.gitignore` do workspace:

```gitignore
.env
.agents/state/qa-api-agents/
```

Checklist:

- [ ] não existe vault/gold/mutante/avaliação privada na árvore;
- [ ] backend e Cypress são diretórios distintos;
- [ ] URL Cypress foi confirmada como teste;
- [ ] package/lock do Cypress estão instalados;
- [ ] skills são públicas e irmãs;
- [ ] Graphify 0.9.26 está ativo.

## 3. Instale e diagnostique

PowerShell:

```powershell
Set-Location C:\Agents\apps\qa-api-agents
.\scripts\setup.ps1
.\scripts\doctor.ps1 -Workspace C:\lab\runs\qa-publico
```

Shell:

```sh
cd /c/Agents/apps/qa-api-agents
sh scripts/setup.sh
sh scripts/doctor.sh --workspace /lab/runs/qa-publico
```

Não prossiga com check falho. `openrouter=skipped` é esperado no doctor offline.

## 4. Prepare o roteiro offline

O arquivo é JSON UTF-8. A raiz é um objeto por papel, e cada valor é uma lista finita, não vazia, de
respostas na ordem das invocações:

```json
{
  "discovery": [{ "...": "DiscoveryReport válido" }],
  "planner": [{ "...": "PlanningResult válido" }],
  "builder": [
    { "mode": "foundation", "...": "BuilderResult válido" },
    { "mode": "resource", "work_unit_id": "build-users", "...": "BuilderResult válido" }
  ],
  "execution_analyst": [{ "...": "ExecutionAnalysis válido" }],
  "auditor": [{ "...": "AuditReport válido" }],
  "repairer": [{ "round": 1, "...": "RepairReport válido" }]
}
```

O trecho é deliberadamente esquemático e não deve ser executado como fixture. Gere os objetos pelos
schemas em `src/qa_agents/schemas/` ou por helpers de teste públicos. Regras importantes:

- discovery precisa usar o hash SHA-256 real do backend nos campos before/after;
- o plano precisa referenciar o hash do artefato canônico de discovery;
- cada CAT01–CAT12 deve estar contabilizada por endpoint;
- work units precisam cobrir targets aplicáveis exatamente uma vez;
- paths de patches precisam coincidir com ownership;
- foundation vem antes dos resources;
- analyst/auditor/repairer precisam ter uma resposta para cada round alcançado;
- respostas de builder são roteadas pelo payload: foundation por `mode=foundation` e cada resource
  por `mode=resource` + `work_unit_id`; a ordem da lista não precisa reproduzir o agendamento das
  branches, mas cada unidade precisa ter exatamente uma resposta correspondente;
- não inclua segredo, URL privada ou conteúdo do laboratório real.

Os testes em `tests/scenario_helpers.py` são a referência de construção de cenários públicos. Eles
usam o `ScriptedChatModel` real, incluindo o mesmo roteamento de builders utilizado pela CLI. O
executor Cypress dos testes é scripted; a CLI usa o executor local real.

## 5. Execute `plan` offline

PowerShell:

```powershell
.\scripts\run-example.ps1 `
  -Workspace C:\lab\runs\qa-publico `
  -Backend backend `
  -Cypress cypress `
  -Skills .agents\skills `
  -OfflineScript C:\lab\fixtures\qa-approved.json `
  -Profile C2
```

Shell:

```sh
sh scripts/run-example.sh \
  --workspace /lab/runs/qa-publico \
  --backend backend \
  --cypress cypress \
  --skills .agents/skills \
  --offline-script /lab/fixtures/qa-approved.json \
  --profile C2
```

O wrapper força `OPENROUTER_API_KEY` vazio e `LANGSMITH_TRACING=false` no processo filho. O comando
padrão é `plan` e o mode é balanced.

Resultado esperado:

- status `planned`;
- `run_id` e `run_dir` impressos;
- snapshot das skills;
- discovery/plano/work units/manifest index;
- manifestos no Cypress;
- relatório final de planejamento;
- events/usage/trajectory/summary sanitizados.

## 6. Inspecione imediatamente

Copie o `run_id` do JSON de saída:

```sh
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
uv run qa-agents export-usage --run-id <id>
uv run qa-agents validate-run --run-id <id>
```

Confirme também:

- o hash do backend não mudou;
- somente manifestos/paths autorizados mudaram no Cypress;
- não há arquivo Markdown de inventário/matriz no consumidor;
- não há segredo ou path de vault nos relatórios;
- `trajectory.json` preserva preflight → discovery → gate → planner → gate → final.

## 7. Execute o grafo completo offline

Primeiro confirme que os scripts Cypress da cópia são seguros e que o host não é produção.

PowerShell:

```powershell
.\scripts\run-example.ps1 `
  -Workspace C:\lab\runs\qa-publico `
  -Backend backend `
  -Cypress cypress `
  -Skills .agents\skills `
  -OfflineScript C:\lab\fixtures\qa-approved.json `
  -Profile C3 `
  -Command run `
  -AllowCypressExecution
```

Shell:

```sh
sh scripts/run-example.sh \
  --workspace /lab/runs/qa-publico \
  --backend backend \
  --cypress cypress \
  --skills .agents/skills \
  --offline-script /lab/fixtures/qa-approved.json \
  --profile C3 \
  --command run \
  --allow-cypress-execution
```

Não reutilize a mesma cópia após o plan se o roteiro presume diretório inicial vazio; crie outra cópia
ou adapte os manifests de forma deliberada.

Resultado aprovado esperado:

- foundation e resource spec materializados;
- validação estrutural verde;
- Cypress realmente executado;
- analyst sem failure não resolvida;
- auditor aprovado e independente;
- status final `approved`;
- relatório final, usage e trajectory válidos.

## 8. Cenário de reparo

Use outra cópia. O roteiro deve fornecer, em ordem:

1. execução/analysis com falha de teste;
2. auditoria com finding `approved_for_repair=true` e path owned;
3. repair report round 1 ligado ao mesmo finding;
4. segunda analysis após rerun;
5. segunda auditoria.

Confirme na trajetória:

```text
decision_gate -> repair_agent -> format_and_lint -> structural_gate
-> cypress_execution -> execution_analyst -> independent_auditor -> decision_gate
```

Confirme diretórios `artifacts/repairer/v1` e `artifacts/execution/v2`. O teste não pode ser removido ou
enfraquecido para obter verde.

## 9. Interrupção e resume

Quando um finding exigir decisão humana, o run termina a chamada com checkpoint pendente:

```sh
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
```

Após aprovação humana documentada:

```sh
uv run qa-agents resume --run-id <id> --action repair
```

Para aprovar uma mudança normativa solicitada por um builder, use somente os targets exibidos no
interrupt (repita `--target-id` quando necessário):

```powershell
uv run qa-agents resume --run-id <id> --action approve_plan_change --target-id <target-id>
```

Para encerrar:

```sh
uv run qa-agents resume --run-id <id> --action stop
```

Para registrar defeito de produto aceito:

```sh
uv run qa-agents resume --run-id <id> --action accept_product_defect
```

Se o preflight interromper por suspeita de produção e uma autoridade confirmar que o host é de teste,
use a ação específica:

```sh
uv run qa-agents resume --run-id <id> --action confirm_non_production
```

Preserve o mesmo workspace e offline script. Valide o run após a retomada.

## 10. Testes de cenário sem CLI

Para validar a implementação sem chave, filesystem externo ou HTTP:

```sh
uv run pytest tests/integration tests/trajectories tests/contract -q
```

Esses testes criam cópias temporárias de `tests/fixtures/lab-workspace` e usam respostas/executor
scripted. Eles cobrem aprovação, rejeições, fan-out, reparos, defeito, false N/A, orçamento,
interrupt/resume e isolamento de runs. Não usam o backend real do laboratório.

## 11. Migre para online

Somente após o offline e o doctor estarem verdes:

```sh
uv run qa-agents configure-openrouter
uv run qa-agents doctor --online
uv run qa-agents provider-probe --profile C2 --mode balanced
```

Planejamento online C2:

```sh
uv run qa-agents plan --workspace <workspace> --backend backend --cypress cypress --profile C2
```

Experimento C2:

```sh
uv run qa-agents run --workspace <workspace> --backend backend --cypress cypress --profile C2
```

Experimento C3:

```sh
uv run qa-agents run --workspace <workspace> --backend backend --cypress cypress --profile C3
```

Para benchmark, configure um slug oficial único e acrescente `--mode benchmark`. Não mude modelo,
provider ou limits entre repetições.

## 12. Entrega ao laboratório

Entregue apenas os caminhos públicos solicitados:

- specs Cypress e `_support/cobertura.json` por recurso;
- relatório final/incompleto da skill;
- `lab-submission.json`, quando criado por schema público;
- `usage.json`, `trajectory.json` e `run-summary.json`;
- códigos de blockers/limitações relevantes.

Não entregue checkpoint, `.env`, snapshot integral, vault, gold, mutantes ou avaliação privada sem uma
regra explícita de coleta. Registre profile, mode, provider/modelo efetivos, `run_id`, commit/hash do
backend e comandos executados.
