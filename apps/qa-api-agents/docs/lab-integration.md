# Integração com o laboratório

## Contrato de integração

A aplicação consome um workspace **público de um run**. Ela não implementa backend, vault, gold,
mutantes ou avaliação privada. A autoridade do processo vem dos paths fornecidos na CLI e dos schemas
públicos disponibilizados no workspace/task.

Entrada principal:

```text
--workspace <workspace público>
```

Entradas opcionais explícitas:

```text
--backend <path>
--cypress <path>
--skills <path>
--task <path>
--lab-schema <path>
```

Use paths explícitos sempre que houver mais de um candidato ou convenção diferente da padrão.
`--run-id` é obrigatório no protocolo do laboratório, embora a CLI gere UUID quando ele está ausente
em uso local. O valor deve corresponder exatamente a `^[a-z0-9][a-z0-9-]{2,95}$` e é propagado sem
tradução para registro, run dir, `thread_id`, checkpoints, artefatos, submission e usage. Uma colisão
falha sem sobrescrever o run anterior.

## O que montar

| Root | Acesso | Conteúdo |
| --- | --- | --- |
| workspace | controle público | diretório isolado do run |
| backend | somente leitura | código/contrato/migrations necessários à descoberta |
| Cypress | leitura e escrita limitada | projeto consumidor onde manifests/specs serão gerados |
| skills | snapshot source | diretório com `qa-api` e `graphify` irmãs |
| task | leitura opcional | instruções e schemas públicos de submission/usage |

O Cypress deve ficar dentro do workspace. Backend e Cypress não podem se sobrepor. Backend explícito
pode estar em outro root público autorizado, mas a aplicação não sobe para pais nem faz descoberta
externa sem essa configuração.

## O que nunca montar

- vault/private vault;
- `.env` do laboratório;
- chaves/tokens ou dumps de credenciais;
- gold ou respostas esperadas privadas;
- mutantes;
- resultados/score da avaliação privada;
- dados de outros runs/tenants;
- diretório pai amplo que misture público e privado.

A barreira de path rejeita nomes de vault e `.env`, mas a principal proteção é não tornar esse
material visível ao processo.

## Layout recomendado

```text
<workspace-publico>/
├── .gitignore
├── .agents/
│   └── skills/
│       ├── qa-api/
│       └── graphify/
├── backend/
├── cypress/
└── contract/
    └── schemas/
        ├── lab-submission.schema.json
        └── usage.schema.json
```

Ignore:

```gitignore
.env
.agents/state/qa-api-agents/
```

O estado de Graphify da skill usa sua própria área pública
`.agents/state/qa-api/backend-graph.lock.json`; não substitua `qa-reindex` por um extract manual.

## Preflight do workspace

Antes de dar contexto a agentes, o preflight:

- resolve roots reais e recusa vault/non-directory;
- exige run dir dentro de `.agents/state/qa-api-agents`;
- separa backend/Cypress;
- verifica ignore quando o workspace é Git;
- aceita automaticamente apenas alvo loopback; alvo não-loopback, ausente/dinâmico ou ambíguo
  exige confirmação humana;
- grava fingerprint do alvo e o revalida antes do Cypress e em resume;
- cria/revalida snapshot imutável das skills;
- compara Graphify ativo com o manifesto;
- calcula hash do backend e do lock Graphify.

Depois do preflight, um nó determinístico inventaria endpoints em fontes/contratos públicos e cria
shards de discovery por controller/resource. Após o reducer validar todos os endpoints, planning cria
um shard por endpoint. Filas, hashes, referências e cursores são checkpointados; reducers recusam
perda, duplicação, endpoint/target inventado, manifest divergente, work unit inexata ou path
sobreposto.

Um OpenAPI passado explicitamente é autoritativo para method/route. Annotations só enriquecem pares
já presentes, portanto fragmentos sem prefixo do controller não viram endpoints. Planning deriva uma
work unit/spec por endpoint; quando o mesmo resource aparece várias vezes, IDs e nomes de spec usam
hash determinístico e mantêm `owned_paths` exclusivos, sem exceder 96 targets por unidade.

Execute antes:

```sh
uv run qa-agents doctor --workspace <workspace-publico>
```

## Planejar sem executar

```sh
uv run qa-agents plan \
  --workspace <workspace-publico> \
  --backend backend \
  --cypress cypress \
  --skills .agents/skills \
  --task contract \
  --run-id <RUN_ID_DO_LABORATORIO> \
  --profile C2 \
  --mode balanced
```

`plan` materializa os manifestos e termina após o manifest gate. Use esse modo para confirmar
inventário completo, ownership, CAT01–CAT12, CAT01 nunca N/A e CAT08 aplicável antes de permitir
execução completa.

## Experimento C2

Comando canônico fornecido pelo laboratório, reproduzido exatamente:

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

C2 seleciona `--profile C2`; usa DeepSeek V4 Flash/xhigh em todos os papéis.

## Experimento C3

```sh
qa-agents run --workspace /workspace --backend backend --cypress cypress \
  --skills .agents/skills --task contract --run-id <RUN_ID_DO_LABORATORIO> \
  --profile C3 --mode balanced
```

C3 mantém DeepSeek V4 Flash, usa xhigh em discovery/planner/auditor e high em
builder/analyst/repairer. C2 e C3 compartilham topologia, shards, prompts, policies, schemas, tools,
gates, retries e limites; somente modelo/reasoning declarados podem diferir.

### Capacidade antes da chamada

Cada shard guarda estimativas separadas de input/output, janela, completion máxima, margem e reserva
de reasoning. O grafo exige:

```text
estimated input + max output + safety margin <= context window
estimated output + reasoning reserve <= max output
```

`high`/`xhigh` consome parte do output e pode aumentar latência/custo. Configuração incompatível é
recusada antes da chamada; reduza a fatia ou use capacidades compatíveis, em vez de elevar
`max_tokens` sem considerar a janela.

Evidência final de 2026-08-02: 28 endpoints exatos, 17 shards de discovery com limite 2, 28 shards de
planning, 28 work units, 336 targets e estimates máximos de output 4.100/7.340 tokens, todos dentro
da capacidade. A retomada SQLite cobriu o mesmo volume de 28 endpoints/336 targets sem perda ou
duplicação. A submission real produziu 336 cenários implementados e 336 vínculos sem erro; usage
`unavailable` validou sem inventar métricas ausentes.

## Benchmark reprodutível

Depois de probe e seleção oficial:

```dotenv
OPENROUTER_PROVIDER_ONLY=<slug-verificado>
```

```sh
uv run qa-agents provider-probe --profile C2 --mode benchmark
uv run qa-agents run --workspace <workspace-publico> --profile C2 --mode benchmark
```

Registre slug, provider/endpoint efetivos, profile, limits, commit/hash do backend e horário. Não
compare C2/C3 se provider ou condições externas diferirem sem declarar a diferença.

### Relay compatível

`OPENROUTER_API_BASE` usa `https://openrouter.ai/api/v1` por padrão e aceita um relay interno HTTP(S)
sanitizado. Injete `OPENROUTER_RELAY_TOKEN` efêmero; se ele estiver ausente, forneça uma
`OPENROUTER_API_KEY` real. Uma das duas autenticações é necessária online. O relay não é proxy aberto
e preserva seleção/fallback de provider, `require_parameters`, data collection, ZDR, reasoning,
schemas, budgets e tracing. Userinfo, query, fragmento e credencial na URL são recusados.

## Skills e snapshot

Por run:

1. localize `qa-api` e `graphify` na mesma raiz;
2. recuse links;
3. copie para `<run_dir>/skill-snapshot/skills`;
4. calcule hashes por arquivo/árvore;
5. grave `snapshot-manifest.json`;
6. torne arquivos read-only;
7. carregue apenas policies do papel.

O snapshot é a fonte normativa daquele run. Não atualize skills no meio do experimento; inicie outro
run para nova versão.

### Aplicação instalada no runner

Instale a wheel em uma venv Python 3.12 limpa. Ela carrega configs/prompts com `importlib.resources`,
então `qa-agents --help` e `qa-agents doctor` devem funcionar a partir de um cwd fora do checkout.
Não defina `QA_AGENTS_RESOURCE_ROOT` no runner normal; ele é apenas override absoluto de
desenvolvimento. A wheel não deve conter `.env`, registry, cache, testes, run state nem arquivos
private/gold/mutantes do laboratório. Em container, monte somente `/workspace` público e injete a
credencial por secret store.

## URL, massa e identidades

O laboratório deve fornecer publicamente, sem vault:

- URL de teste;
- mecanismo seguro de credencial/identidade executora;
- identidade observadora diferente quando o oracle exigir;
- massa discriminante;
- estado inicial e cleanup;
- limites de tenant/ownership;
- regra de repetição/seed.

O seed de execução deriva do run ID. Nunca use produção. Apenas loopback segue automaticamente;
qualquer host remoto exige confirmação humana de host, ambiente e tenant. Userinfo, path, query e
fragment da URL não entram no relatório. Uma mudança de alvo depois do checkpoint exige um novo run.

O processo Cypress executa JavaScript e não constitui sandbox de sistema operacional. O workspace
deve ser descartável e conter somente material público. Para código consumidor não confiável, rode a
aplicação em conta/VM isolada sem montar diretórios privados.

## Estado do run

```text
<workspace>/.agents/state/qa-api-agents/<run_id>/
```

Contém checkpoint, snapshot, artefatos e traces. `run_id` também é `thread_id`. O registry local da
aplicação guarda os roots para `status`, `inspect` e `resume`.

Discovery/planning persistem fila, ordinal seguinte, referências hash-verificadas e usage observada
por shard. A reconstrução de sessão existente continua do próximo ordinal sem duplicar ou perder
resultados; o reducer só publica o agregado quando recebeu o conjunto exato. `qa-agents resume`
permanece reservado às decisões humanas abaixo.

Comandos:

```sh
uv run qa-agents list-runs
uv run qa-agents status --run-id <id>
uv run qa-agents inspect --run-id <id>
```

Não compartilhe diretório de run entre dois processos nem mova roots durante um interrupt.

## Interrupções

Decisões humanas materiais usam checkpoint. Ações:

```sh
uv run qa-agents resume --run-id <id> --action confirm_non_production
uv run qa-agents resume --run-id <id> --action approve_plan_change --target-id <target-id>
uv run qa-agents resume --run-id <id> --action repair
uv run qa-agents resume --run-id <id> --action accept_product_defect
uv run qa-agents resume --run-id <id> --action stop
```

`confirm_non_production` só é apropriada após verificar que o host sinalizado é de teste.
`accept_product_defect` não aprova cobertura; preserva a classificação do produto.

## Artefatos devolvidos

Quando as fases correspondentes forem alcançadas:

- inventário, filas e resultados versionados de discovery/planning;
- referências/cursors no checkpoint e usage observada por shard;
- specs Cypress;
- `_support/cobertura.json` e tags exigidas;
- inventário e matriz dentro de `final-report.json`/`incomplete-report.json`;
- relatórios de discovery, execution analysis, audit e repair;
- `usage.json`/CSV;
- `trajectory.json`;
- `run-summary.json`;
- `<run_dir>/lab-usage.json`, somente com schema público compatível;
- `<workspace>/cypress/lab-submission.json`, arquivo autoritativo, somente com schema público válido.

Não crie `inventario.md` ou `matriz-cobertura.md` no consumidor. A skill proíbe essa duplicação por
padrão.

## Submission pública

O único nome reconhecido é `lab-submission.schema.json`. A busca não é recursiva: schema explícito,
`<task>/schemas/lab-submission.schema.json`, `<workspace>/contract/schemas/lab-submission.schema.json`
e `<workspace>/schemas/lab-submission.schema.json`. Se houver mais de uma cópia, seus hashes precisam
coincidir. Paths privados/results/runs/canary/vault são proibidos.

O schema precisa declarar draft 2020-12, passar meta-validação e usar apenas referências locais. A
instância usa exatamente os campos camelCase do contrato: `schemaVersion`, `runId`, `notes` e
`scenarios`; cada cenário contém method/route/category/description, `primaryOracle`, status e seus
campos condicionais, reference/tags e test quando implementado.

As conversões de CAT01–CAT12 e status são explícitas. Um cenário `implemented` só existe quando o
target canônico foi implementado e foi verificado no Cypress por
target → spec → suite/title → tags → resultado. Não se inventa título de teste. `not_applicable`
exige `notApplicableJustification`; `blocked` exige `blockedReason`.

| Origem canônica | Submission pública |
| --- | --- |
| `CAT-01` … `CAT-12` | `CAT01` … `CAT12` |
| `naoAplica` | `not_applicable` + justificativa, sem `test` |
| `planned`/`coberta` + implementação e binding verificados | `implemented` + `test.file/title` |
| qualquer target restante | `blocked` + motivo, sem `test` |

O destino autoritativo é `<workspace>/cypress/lab-submission.json`. Schema ausente/inválido,
rastreabilidade incompleta, cenário diferente do plano ou campo extra bloqueia aprovação; não produza
um formato aproximado nem leia schema privado.

## Usage pública

O schema chama-se `usage.schema.json` e usa a mesma lista pública, exata e não recursiva de candidatos.
Exporte e valide explicitamente:

```sh
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
```

O destino é `<run_dir>/lab-usage.json`. Campos camelCase possíveis incluem `schemaVersion`, `runId`,
provider/model/modelVersion/reasoningEffort, `availability`, tokens, model/tool calls, retries,
humanInterventionMinutes, monetaryCost, events e rawReference. Campos opcionais ausentes são omitidos,
não estimados.

- `available`: todas as chamadas têm tokens base/retries completos e também foram observados modelo,
  `modelVersion` e `humanInterventionMinutes`;
- `partial`: existe alguma medição, mas cobertura/coerência é incompleta;
- `unavailable`: nenhuma métrica base foi observada e `unavailableReason` explica isso;
- `cachedInputTokens <= inputTokens`, `reasoningTokens <= outputTokens` e
  `totalTokens >= inputTokens + outputTokens` quando as bases são conhecidas;
- custo só aparece com valor, moeda e snapshot de preço/fonte/data explícitos;
- eventos agregam metadata sanitizada por papel/shard, nunca prompt, resposta, chave, header ou path
  privado.

## Validação antes da entrega

```sh
uv run qa-agents export-usage --run-id <id>
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
uv run qa-agents validate-run --run-id <id>
```

Depois revise:

- status final e blockers;
- implemented/exercised/approved separadamente;
- backend hash;
- provider/modelo efetivos;
- findings e rounds;
- ausência de segredo/vault;
- artefatos exigidos pelo schema público;
- arquivos Cypress modificados contra ownership.
- submission autoritativa validada e usage pública `available`/`partial`/`unavailable` honesta;
- stress 28 endpoints/336 targets e retomada intermediária sem perda/duplicação;
- wheel instalada em ambiente limpo e CLI/doctor executados fora do checkout.

Essas verificações foram executadas no lote final de 2026-08-02: 341 passed, 5 skips explicados de
symlink no Windows, coverage combinada 79%, schemas públicos válidos e wheel instalada/doctor externo
aprovados. O probe online permaneceu não executado exclusivamente por ausência de chave OpenRouter ou
token de relay. O hash do commit é registrado no relatório externo da entrega.

## Fronteira com a avaliação privada

O auditor é parte do sistema gerador e usa somente fontes públicas. A avaliação privada do
laboratório permanece externa e não deve ser colocada no contexto dos agentes. Métricas privadas,
gold e mutantes podem avaliar a entrega depois, mas não retroalimentam este run.

Ao comparar C2/C3, o laboratório pode anexar métricas externas por `run_id`; a aplicação não calcula
nem tenta descobrir esse resultado privado.

## Falhas honestas

Resultados possíveis incluem:

- `approved`;
- `planned`;
- `incomplete`;
- `blocked`;
- `product_defect`;
- `budget_exhausted`.

Não transforme blocker de credencial, provider, execução, schema ou decisão humana em aprovação. Se
a integração pública não fornece informação suficiente, registre a limitação e termine honestamente.
