# Agentes

## Fronteira comum

Os seis papéis usam a mesma classe-base `RoleAgent`, mas cada invocação recebe:

- prompt comum + prompt específico;
- bundle de policies resolvido dentro do snapshot imutável;
- lista exata de tools daquele papel;
- payload compacto com paths/referências necessários;
- schema Pydantic próprio;
- callback de observabilidade identificado pelo papel;
- modelo/reasoning definido pelo profile.

O agente nunca recebe o histórico global do grafo. Outputs grandes são persistidos como artefatos e
as fases seguintes recebem referências verificáveis. Structured output é obrigatório: JSON Schema
strict, fallback controlado para tool calling, validação Pydantic e no máximo uma repetição de formato.

## Matriz de modelos

| Papel | C2 | C3 | Modelo padrão |
| --- | --- | --- | --- |
| Discovery | xhigh | xhigh | `deepseek/deepseek-v4-flash` |
| Planner | xhigh | xhigh | `deepseek/deepseek-v4-flash` |
| Builder | xhigh | high | `deepseek/deepseek-v4-flash` |
| Execution analyst | xhigh | high | `deepseek/deepseek-v4-flash` |
| Auditor | xhigh | xhigh | `deepseek/deepseek-v4-flash` |
| Repairer | xhigh | high | `deepseek/deepseek-v4-flash` |

`OPENROUTER_MODEL` substitui o modelo efetivo de todos os papéis. C2/C3 devem continuar diferindo
somente por modelo/reasoning; topologia, ordem/tamanho dos shards, tools, regras, prompts, schemas,
reducers e gates não mudam.

Reasoning `high` e `xhigh` não aumenta a janela nem o limite de completion: ele reserva parte do
headroom de output e pode aumentar latência/custo. Antes de cada chamada, o grafo estima input e
output separadamente e recusa a configuração quando a soma com margens não cabe. O operador deve
reduzir o shard ou ajustar capacidades compatíveis, nunca apenas elevar `max_tokens` às cegas.

## Discovery

### Objetivo

Reconstruir o contrato efetivo de uma fatia exata de endpoints com fontes, incertezas e relações
suficientes para o planner. Um nó Python anterior cria e ordena o inventário por inspeção pública
estática, agrupa discovery por controller/resource e define shards pequenos e não sobrepostos. O
agente deve consultar Graphify pelo fluxo `qa-reindex` antes de buscas recursivas amplas, salvo
impedimento objetivo registrado.

### Inputs

- `run_id`;
- `backend_path` e `workspace_path` públicos;
- hash inicial do backend;
- `shard_id`, ordinal, hash da tarefa/inventário e somente os endpoints/fonte atribuídos ao shard;
- estimativas/limites separados de contexto, output, margem e reserva de reasoning;
- exigência explícita de `qa-reindex --check` e reindex quando necessário;
- prompt/policies de discovery.

### Output

`DiscoveryShardResult`, com `shard_id`, hashes e somente os endpoints esperados, persistido como
`discovery/vN/discovery-shard.json`. O schema limita cardinalidade e tamanho serializado. Depois de
todos os shards, um reducer sem LLM exige conjunto exato, rejeita perda/duplicação/invenção e publica
o `DiscoveryReport` canônico em `discovery.json`.

### Tools

- `graphify_check`;
- `graphify_reindex`;
- `graphify_query`;
- `graphify_affected`;
- `search_source`;
- `read_source`;
- `read_contract`;
- `read_migration`.

### Permissões e proibições

Pode ler backend/contrato/migrations dentro da atribuição e devolver somente o resultado de shard.
Não escreve specs, não altera backend, não amplia sua lista de endpoints e não acessa `.env`/vault.
Buscas, leituras, chamadas de tools e outputs têm limites por shard.

### Policies

- common: `skills/qa-api/SKILL.md`;
- `references/descobrir-backend.md`;
- `references/seguranca-e-dados.md`.

### Gate subsequente

Recusa drift, endpoint incompleto/duplicado, input ausente em write, relação desconhecida, incerteza
convertida em ausência ou Graphify omitido sem blocker.

## Planner

### Objetivo

Transformar um endpoint validado em cobertura CAT01–CAT12 e oráculos, sem receber o agregado completo
como contrato de saída. Cada endpoint forma um shard de planning independente; o reducer posterior
constrói manifests e work units sem colisão. Planeja casos normativos e adversariais, não somente o
caminho fácil.

### Inputs

- `run_id`;
- `shard_id`, ordinal, hash da tarefa/discovery e fatia imutável de um endpoint;
- resource e `spec_path` determinísticos atribuídos;
- roots backend/Cypress;
- regra de que manifestos precedem specs;
- policies do planner.

### Output

`PlanningShardResult`, limitado a um `EndpointCoverage`, seu `CoverageManifestEndpoint` e propostas de
handler, é persistido em `planner/vN/planning-shard.json`. O reducer puro exige exatamente um resultado
por endpoint e então materializa o `PlanningResult` canônico em:

- `coverage-plan.json`;
- `work-units.json`;
- `handlers-proposal.json`;
- `manifest-index.json`;
- `_support/cobertura.json` de cada recurso.

O reducer valida CAT01–CAT12 para cada endpoint, proíbe CAT01 N/A e CAT08 inteiramente N/A, exige IDs
de target globalmente únicos, spec paths atribuídos, manifests coerentes e work units/ownership exatos
e não sobrepostos. O plano inclui source, expected behavior, defeito detectável, prova de resposta/estado, executor,
observador, massa, estado inicial, cleanup, status e spec path por target.

### Tools

- leitura da fatia de discovery atribuída;
- `read_source`;
- `read_contract`;
- `write_plan_artifact`;
- `write_manifest`.

### Permissões e proibições

Pode ler apenas a fatia de discovery/contrato/fontes atribuída e devolver o contrato de shard. Não
escreve specs/manifests canônicos e não cria ownership sobre paths sobrepostos; a materialização é do
reducer/grafo.

### Policies

- common;
- `references/catalogo-de-testes.md`;
- `references/validar-respostas.md`;
- `references/criar-testes.md`.

### Gate subsequente

Revalida CAT01–CAT12, reconciliação CAT02/03/04 por campo, sources, oráculos, target IDs, work units,
ownership, ordem manifesto/spec e o script oficial `validar-suite-gerada.mjs`.

## Ciclo incremental de discovery e planning

Cada shard usa uma invocação nova e mensurável. O estado persiste fila, referências imutáveis,
`next_ordinal`/cursor e usage conhecida antes de avançar:

```text
inventário → discovery shard N → checkpoint → reducer de discovery
           → planning shard N  → checkpoint → reducer de planning
```

Após reinício, a sessão existente preserva `run_id == thread_id`, valida hashes e continua no próximo
ordinal. Ela não chama novamente shards já referenciados nem aceita trocar uma referência parcial. Os
reducers ordenam por fila, não pela ordem de chegada, e recusam faltantes, extras e duplicados.

`ShardUsage` separa model/tool calls e tokens/custo observados por shard. Campo não fornecido pelo
provider permanece ausente; não é estimado nem convertido em zero. Os limites
`max_model_calls_per_shard` e `max_tool_calls_per_shard` impedem que uma fatia pequena vire um loop
aberto.

## Builder

O mesmo papel é invocado em dois modos, sempre depois do manifest gate.

### Foundation builder

Recebe plano e `foundation_owned_paths`. Cria somente infraestrutura compartilhada previamente
autorizada, como support/config/helpers. Seu `BuilderResult(mode="foundation")` é materializado antes
do fan-out e registrado em `foundation-result.json`.

### Resource builder

Cada branch recebe uma única `WorkUnit`, incluindo:

- `work_unit_id` derivado do endpoint e `resource`;
- target IDs atribuídos;
- backend source paths atribuídos;
- paths Cypress de ownership exclusivo;
- referência do plano.

O reducer cria uma work unit por endpoint. Quando vários endpoints compartilham o mesmo resource,
cada unidade recebe `work_unit_id`, nome de spec com hash do endpoint e `owned_paths` exclusivos. Isso
mantém a lista de targets dentro do limite de 96 e impede que um builder possua o spec de outro
endpoint; o manifesto continua agregado por resource.

Retorna `BuilderResult(mode="resource")` com patches, targets implementados, errors e possíveis
solicitações de plan change. O ID de retorno precisa coincidir com a branch.

Quando o auditor independente encontra `missing_target` ou `false_na`, o grafo cria uma
`PlanChangeRequest` ainda não aprovada. O target só entra no contexto do repairer após
`approve_plan_change --target-id ...`; a allowlist continua derivada do work unit do endpoint.
Cada request informa `endpoint_id`, uma categoria válida CAT01–CAT12 e um `spec_path` já pertencente
ao work unit. Se endpoint/path não resolverem para um único owner, nenhuma reparação é oferecida.

### Tools

- `read_work_unit`;
- `read_assigned_source`;
- `read_owned_file`;
- `apply_owned_patch`;
- `request_plan_change`.

### Permissões e proibições

Pode editar apenas paths owned abaixo do Cypress. Não altera backend, plano ou manifesto congelado;
não lê fonte não atribuída; não resolve plan change sozinho; não escreve arquivo de outro builder.

### Policies

- common;
- `references/criar-testes.md`;
- `references/organizar-codigo.md`;
- `references/padroes-de-codigo-cypress.md`;
- `references/seguranca-e-dados.md`.

### Merge

O contrato do planner exige exatamente uma work unit por endpoint, que todos os seus targets
aplicáveis resolvam para essa unidade e que `WorkUnit.resource` coincida com o resource de cada target
atribuído. O manifest gate repete essas validações independentemente antes de qualquer fan-out.

O merge exige exatamente um retorno por work unit, todos os targets aplicáveis exatamente uma vez e
nenhum builder marcado como falho. Changed files são revalidados por ownership.

## Execution analyst

### Objetivo

Classificar evidência de execução sem editar código na primeira passada. Distingue falha de teste,
produto, infraestrutura, auth, massa, flake e ausência de execução.

### Inputs

- referência da execução Cypress;
- referência do coverage plan;
- `read_only_first_pass=true`;
- relatórios/static evidence disponíveis.

### Output

`ExecutionAnalysis`, versionado como `execution-analysis.json`. Para cada falha inclui spec/título,
endpoint/target quando resolvidos, expected/observed, evidência, classificação, confiança, causa,
ação e necessidade de rerun/tag.

### Tools

- `read_backend`;
- `read_specs`;
- `read_reports`.

### Permissões e proibições

Read-only. Não altera teste, backend, tag, plano ou resultado bruto. `blocked`/`not_executed` nunca são
convertidos em pass.

### Policies

- common;
- `references/analisar-execucao.md`;
- `references/validar-respostas.md`;
- `references/reproduzir-falha.md`.

## Auditor independente

### Objetivo

Refutar omissões e oráculos fracos depois da execução. Revalida inventário, false N/A, targets,
segurança diferencial, identidades, persistência, ordenação, idempotência, workflow, cleanup e
dependência de ordem. Separa implementada, exercitada e aprovada.

### Inputs

- backend público;
- referências de discovery, coverage plan, execução e triage;
- specs Cypress;
- policies do auditor.

Não recebe defesa/raciocínio dos builders, custo, gold, mutantes, resultado privado ou histórico das
invocações de autoria. `fresh=True` cria a invocação independente.

### Output

`AuditReport`, versionado como `audit-report.json`. Findings têm severidade, endpoint, categoria,
arquivo/linha, evidência no backend, consequência, correção, tipo, decisão humana e aprovação para
reparo.

### Tools

- `read_backend`;
- `read_plan`;
- `read_specs`;
- `read_reports`;
- `run_readonly_check`.

### Permissões e proibições

Somente leitura/checks determinísticos. Não corrige spec nem altera status para facilitar aprovação.

### Policies

- common;
- `references/revisar-testes.md`;
- `references/auditar-cobertura.md`;
- `references/descobrir-backend.md`;
- `references/catalogo-de-testes.md`;
- `references/validar-respostas.md`.

## Repairer

### Objetivo

Aplicar a menor correção ligada a findings aprovados e retornar ao ciclo completo de validação.

### Inputs

- `run_id` e número do próximo round;
- findings estruturados `approved_for_repair=true`;
- expected fix;
- paths derivados do finding/plano/work unit;
- root Cypress.

### Output

`RepairReport`, versionado em `repairer/vN/repair-report.json`, com ações ligadas a finding IDs e
patches. O número do relatório deve coincidir com o estado do grafo; actions e
`unresolved_finding_ids` devem formar uma partição exata de todos os findings aprovados. Qualquer
unresolved encerra o run como bloqueado, e uma action sem mudança efetiva de bytes é rejeitada.

### Tools

- `read_approved_finding`;
- `read_owned_file`;
- `apply_approved_patch`.

### Permissões e proibições

Pode corrigir código/assertion/massa/cleanup/organização dentro da allowlist. Não pode:

- modificar backend;
- atuar sem finding ou fora de path derivado;
- usar arquivo pertencente à work unit de outro endpoint;
- remover teste porque falhou;
- enfraquecer expectativa;
- transformar pendência em `naoAplica`;
- aplicar plan change não aprovado.

### Policies

- common;
- `references/criar-testes.md`;
- `references/organizar-codigo.md`;
- `references/padroes-de-codigo-cypress.md`;
- `references/seguranca-e-dados.md`;
- `references/analisar-execucao.md`.

## Nós não agentes

Preflight, inventário, criação das filas, reducers de discovery/planning, gates, sharding de builders,
materialização, format/lint, Cypress, decisão, interrupt e reporting são nós determinísticos. Eles não
usam modelo para enumerar a superfície, decidir ordem ou aceitar evidência. Essa separação é parte do
limite de segurança: agentes propõem contratos/patches, o grafo valida e aplica.

## Invariantes recebidos por todos

- não inventar contrato;
- não acessar produção/vault nem expor segredos;
- não modificar backend;
- exercitar API real por HTTP no run autorizado;
- não criar backend falso;
- não enfraquecer expectativa para obter verde;
- desconhecimento não significa `naoAplica`;
- cobertura e execução são estados diferentes;
- saída estruturada é obrigatória;
- respeitar escopo de leitura/escrita.
