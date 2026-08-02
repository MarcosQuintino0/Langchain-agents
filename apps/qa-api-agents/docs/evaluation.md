# Avaliação

## Escopos distintos

Existem três avaliações que não devem ser confundidas:

1. gates determinísticos: validam integridade/estrutura durante o grafo;
2. auditor independente: agente público que busca omissões e oráculos fracos;
3. avaliação privada do laboratório: processo externo com gold/mutantes/métricas não visíveis aos
   agentes.

O auditor melhora a qualidade da geração, mas não substitui a avaliação privada e não deve receber o
resultado dela. Um `approved` significa aprovação segundo fontes/gates públicos daquele run, não uma
garantia de score privado.

## Condições experimentais

- C1: baseline externo de um único agente usando a skill; não executado por esta aplicação.
- C2: DeepSeek V4 Flash/xhigh em todos os papéis.
- C3: mesmo modelo, xhigh em discovery/planner/auditor e high nos demais.

Para uma comparação válida C2 × C3, mantenha constantes:

- commit/hash do backend;
- snapshot/hash das skills;
- provider/endpoint, preferencialmente benchmark fixado;
- limites, temperature, max tokens e retries;
- workspace inicial, massa, identidades e URL;
- scripts/versões Node, Cypress e Graphify;
- schema de submission;
- inventário, algoritmo/limite de sharding, schemas de shard e reducers;
- política de reparo e budget;
- avaliação privada aplicada posteriormente.

Registre qualquer desvio. Balanced é útil para desenvolvimento, mas provider variável é um fator de
confusão em benchmark.

## Unidade de análise

A unidade primária é o `run_id`, também usado como thread/session. Metadados mínimos:

- condition/profile/provider mode;
- requested/effective model/provider/endpoint;
- backend/skill/Graphify lock hashes;
- timestamps e status final;
- rounds e blockers;
- targets implementados/aprovados;
- usage/custo conhecidos;
- versão do código/lockfile da aplicação.

O ID deve corresponder a `^[a-z0-9][a-z0-9-]{2,95}$`; o valor fornecido pelo laboratório não é
renomeado. Cada shard de discovery/planning é uma subunidade mensurável ligada a esse run, nunca uma
nova unidade experimental.

Não use nome do diretório ou ordem de execução como identidade estatística.

## Trajectory checks

`trajectory.json` deriva de events sanitizados. Verificações normativas:

- preflight antes de qualquer agente;
- inventário determinístico antes do primeiro discovery shard;
- todos os discovery shards, em ordinais contíguos, antes do reducer/discovery gate;
- todos os planning shards, um por endpoint, antes do reducer/manifest gate;
- discovery/manifest/structural/decision gates sempre presentes quando alcançáveis;
- manifestos antes do primeiro spec;
- foundation antes do fan-out;
- um resource builder por work unit;
- merge após todas as branches;
- Cypress antes de analyst;
- auditor depois da execução/analysis;
- repairer somente após finding/decision reparável;
- cada repair retorna a format/lint, estrutural, Cypress, analyst e auditor;
- final/incomplete report encerra a trajetória;
- nenhuma tool/event indica vault ou backend write;
- interrupt/resume preserva run/thread.
- restart no meio das filas preserva referências/cursor e não repete nem perde shard.

Uma trajetória pode ser corretamente curta quando um gate rejeita cedo. Não exija nós downstream
depois de uma rejeição; exija o relatório incompleto e o blocker correspondente.

## Métricas de resultado público

### Cobertura planejada

- endpoints descobertos com fonte;
- endpoints no inventário versus shards/aggregate, sem perda ou duplicação;
- OpenAPI explícito autoritativo, sem fragmentos extras de annotations;
- CAT01–CAT12 contabilizadas por endpoint;
- CAT01 nunca N/A e CAT08 aplicável em todo endpoint confirmado;
- targets planned/covered/not applicable/pending;
- CAT02/03/04 reconciliadas por campo;
- targets por endpoint/resource/work unit, com uma unidade/spec exclusiva por endpoint;
- target IDs globalmente únicos, work units exatas e ownership sem sobreposição;
- false N/A encontrados pelo auditor.

### Implementação

- targets atribuídos e implementados exatamente uma vez;
- specs/arquivos materializados;
- builders completos/falhos;
- colisões/violações de ownership;
- manifestações de plan change.

### Execução

- escopos executados versus blocked/not executed;
- passed/failed/pending/skipped quando reportados;
- endpoints/targets exercitados;
- falhas por classificação;
- reruns e duração;
- backend disponível e inalterado.

### Auditoria

- implemented complete;
- exercised complete;
- approved;
- findings por severidade/tipo/categoria/endpoint;
- weak oracle, missing target, false N/A, unsafe data, structure, traceability e execution;
- findings aprovados para reparo e pendentes de humano.

Essas dimensões devem permanecer separadas. Teste presente não prova execução; execução verde não
prova cobertura completa; cobertura implementada não prova aprovação sem auditoria.

## Reparos

Métricas úteis:

- rounds realizados (0–2 por padrão);
- findings por round;
- arquivos/linhas alterados;
- targets recuperados;
- regressões de gate;
- resultado após rerun/auditoria;
- taxa de runs que atingem limite.

Não conte remoção/enfraquecimento de teste como sucesso. `budget_exhausted`, limite de rounds ou falta
de resposta scripted nunca convertem status em approved.

## Usage

Por chamada/papel/fase, quando fornecido:

- input tokens;
- cached input tokens;
- output tokens;
- reasoning tokens;
- total tokens;
- duração;
- retries;
- tool calls;
- finish reason;
- custo reportado/calculado.

Agregações ficam em `usage.json` e `usage.csv`; resumo por agentes/fases em `run-summary.json`.
Campos ausentes permanecem desconhecidos e contadores de ausência são preservados.

Discovery/planning registram também model/tool calls, capacidade estimada e métricas observadas por
`shard_id`/ordinal. Compare maior shard, distribuição e falhas de capacidade; não use somente o total
do run. Janela de contexto e output máximo são dimensões distintas, e a reserva de reasoning
`high`/`xhigh` reduz o headroom da completion. Uma configuração rejeitada antes da chamada é falha de
capacidade/configuração, não falha do modelo.

O contrato adicional `<run_dir>/lab-usage.json`, validado contra `usage.schema.json` draft 2020-12,
usa `availability=available|partial|unavailable`. Não estima contagem/custo ausente. Cached input e
reasoning são subcontagens de input/output; total não pode ficar abaixo da soma conhecida. O estado
`available` só é usado com modelo/modelVersion, tokens, calls, retries e intervenção humana completos.
Exporte com:

```sh
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
```

## Custo

Custo pode vir diretamente do provider ou ser calculado com pricing explicitamente fornecido. Não há
tabela de preço implícita usada como verdade histórica. Regras:

- não trate unknown como zero;
- não some dimensões incompatíveis;
- registre moeda (USD) e fonte/data do preço externo quando usado;
- custo por target implementado exige custo conhecido e denominador positivo;
- custo por target aprovado só existe após avaliação/denominador conhecido;
- compare C2/C3 com o mesmo método de cálculo.

Relatório recomendado:

| Métrica | C2 | C3 | Observação |
| --- | --- | --- | --- |
| status público | | | |
| endpoints inventariados | | | deve igualar discovery/planning agregado |
| shards discovery/planning | | | mesma política/topologia |
| maior shard (endpoints/output estimado) | | | registrar valor observado |
| targets planejados | | | |
| targets implementados | | | |
| targets exercitados | | | |
| targets aprovados | | | somente quando conhecido |
| total tokens | | | unknown permitido |
| reasoning tokens | | | unknown permitido |
| custo USD | | | mesma fonte de preço |
| duração | | | separar LLM/Cypress se possível |
| repairs | | | |
| findings high/critical | | | |
| provider/endpoint | | | deve ser controlado |
| usage pública | | | available/partial/unavailable |

## Avaliação privada

O laboratório pode medir, fora deste processo:

- cobertura contra gold;
- mutantes mortos/sobreviventes;
- precisão/recall de targets;
- defeitos detectados;
- robustez a casos escondidos;
- score composto;
- custo por target privado aprovado.

Para evitar contaminação:

- não monte gold/mutantes/vault;
- não envie score aos agentes/auditor/repairer;
- não use resultado privado para editar o mesmo run;
- associe a avaliação depois pelo `run_id`;
- mantenha dataset/seed/versão privados sob controle do laboratório;
- se houver novo ciclo após avaliação, trate como experimento separado e declare o feedback.

## Submission e join

`<workspace>/cypress/lab-submission.json` é a submission autoritativa e só é criado com
`lab-submission.schema.json` público compatível. O contrato camelCase contém run/scenarios, não um
resumo privado. Cada cenário vem de um target e `implemented` exige binding verificado
target → spec → suite/title → tags → resultado; não se inventa título. O laboratório faz o join com
avaliação privada pelo `runId`, sem reintroduzir dados no run directory.

Se o schema mudar, registre hash e execute nova validação draft 2020-12. Schema ausente/inválido,
cenários divergentes ou rastreabilidade incompleta bloqueiam aprovação. Não altere submission
manualmente depois do run.

## Cenários offline de avaliação interna

Os testes scripted devem cobrir pelo menos:

- aprovação;
- discovery/manifest/builder/structural rejection;
- fan-out;
- falha reparável;
- produto defeituoso;
- false N/A;
- dois repairs;
- orçamento;
- interrupt/resume;
- stress determinístico com 28 endpoints e 336 targets;
- queda/reconstrução após shards parciais de discovery e planning, sem repetição/perda;
- schema público de submission/usage válido e inválido;
- build/install/smoke da wheel fora do checkout;
- isolamento de múltiplos runs.

Esses cenários validam comportamento do orquestrador, não qualidade geral do modelo. Use fixtures
pequenas e públicas; nunca copie respostas do laboratório real.

## Repetições e variância

Para medir modelo online:

1. escolha benchmark provider fixado;
2. congele inputs/config/skills/backend;
3. execute múltiplos run IDs independentes;
4. não reuse state/checkpoint/artefatos Cypress sem restaurar baseline;
5. registre falhas de provider separadas de falhas de qualidade;
6. compare distribuição, não apenas melhor run;
7. preserve unknown usage como missing data.

Não rode chamadas online em loop automático sem budget e limite de repetição explícitos.

## Critérios de aprovação pública

Um run só é `approved` quando:

- gates alcançados passaram;
- Cypress foi executado com evidência válida;
- auditor confirma implemented/exercised/approved;
- não há finding/blocker que force decisão diferente;
- budget/repair limit não foi usado como atalho;
- inventário/shards/reducers preservaram todos os endpoints e targets;
- submission e usage exigidas validaram contra os schemas públicos;
- wheel instalada passou CLI/doctor fora do checkout.

`product_defect` é um resultado útil, mas não aprovado. `planned` prova apenas planejamento.
`incomplete`/`blocked` preservam honestidade e devem entrar na análise, não ser descartados sem
registro.

## Pacote de evidência

Para cada run, preserve conforme retenção:

- comando e configuração não secreta;
- hashes/versões;
- final/incomplete report;
- usage/trajectory/run summary;
- audit e repair reports;
- validation result;
- provider probe correspondente ao lote;
- status de avaliação privada mantido fora do run.

Não inclua `.env`, checkpoint bruto ou snapshot/backend integral no pacote analítico comum.

## Evidência final — 2026-08-02

| Evidência | Resultado |
| --- | --- |
| Stress 28 endpoints/336 targets | Passou: 17 discovery + 28 planning, 28 units, 336 targets únicos e ownership sem colisão |
| Maior estimate observado | 4.100 discovery/7.340 planning; todos os shards `fit=true` |
| Retomada parcial discovery/planning | Passou com SQLite no mesmo caso 28/336; 56 shards contabilizados sem perda/duplicação |
| Submission pública real/schema | Passou no draft 2020-12: 336 cenários implemented, 336 bindings, 0 erros |
| Usage pública real/schema | Passou no draft 2020-12: `unavailable` honesto, motivo presente, 0 métricas inventadas |
| Wheel instalada/CLI/doctor externo | Passou em venv Python 3.12 limpa e cwd externo; snapshot/policies também passaram |
| Testes totais e skips | 346 coletados: 341 passed, 0 failed, 5 skipped por privilégio de symlink no Windows |
| Coverage | 79% combinada; 83,72% linhas (6.665/7.961); 65,29% branches (1.580/2.420) |
| Provider probe real | Não executado: `OPENROUTER_API_KEY` e `OPENROUTER_RELAY_TOKEN` ausentes |
| Commit/hash final | Informado no relatório de entrega; não autorreferenciado no conteúdo do próprio commit |
