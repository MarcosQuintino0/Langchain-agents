# Estado e artefatos

O estado do LangGraph guarda apenas coordenação: identificadores, paths públicos, hashes, referências de artefatos, status, bloqueios, uso agregado e eventos compactos. Código de specs, conteúdo do backend, prompts extensos e relatórios grandes ficam fora dos checkpoints.

Cada run usa `.agents/state/qa-api-agents/<run_id>/`. O `thread_id` deriva do `run_id`, e o checkpointer SQLite permite consultar e retomar interrupções. Nos testes, o grafo usa checkpointer em memória.

## Contrato de referências

Uma referência de artefato registra path relativo ao diretório do run, SHA-256, versão, criador, timestamp e status. Ao ler uma referência, a aplicação volta ao filesystem e valida o artefato. O state de um builder contém somente `work_unit_id`, `artifact_ref` e `changed_files`; o patch completo nunca entra no checkpoint.

## Propriedade única

- Discovery possui `discovery.json`.
- Planner possui `coverage-plan.json`, `work-units.json` e os manifestos iniciais.
- Foundation possui somente arquivos compartilhados previamente alocados.
- Cada resource builder possui uma pasta sem sobreposição.
- Execution analyst possui `execution-analysis.json`.
- Auditor possui `audit-report.json` e não escreve código.
- Repairer possui `repair-report.json` e somente paths vinculados a findings aprovados.
- O grafo possui eventos, métricas e relatórios finais.

Toda escrita de código passa por `WorkspaceWriter`, que resolve o path real, impede traversal e symlink/junction escape, recusa backend e paths privados e aplica allowlists de ownership. O merge recarrega patches pelos artefatos e verifica colisões antes de escrever.

## Observabilidade

`events.ndjson` é o log anexável comum às fases do grafo e callbacks de modelo. Ao finalizar, ele origina `usage.json`, `usage.csv`, `trajectory.json` e `run-summary.json`. Valores de uso ausentes continuam ausentes; custos não são inventados. A execução também produz o relatório final e, somente quando existe schema público compatível, `lab-submission.json`.

## Retomada

Uma interrupção persiste sua pergunta e ações permitidas no checkpoint. `qa-agents resume --run-id <id>` envia exclusivamente uma ação permitida. Respostas normativas inválidas finalizam de forma honesta como `incomplete`; não criam loops nem aprovam o run por esgotamento de orçamento.
