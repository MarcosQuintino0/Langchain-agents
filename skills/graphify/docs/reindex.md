# Reindex e artefatos

O reindex atualiza o mapa estrutural do backend usado pelas skills de QA.

```bash
npm run qa:reindex
npm run qa:reindex:check
```

## O que é gerado

```text
.agents/state/qa-api/
├── backend-graph.lock.json
└── graphify-out/
    ├── graph.json
    ├── GRAPH_REPORT.md
    └── graph.html
```

| Arquivo | Para que serve |
| --- | --- |
| `backend-graph.lock.json` | Registra o backend e a versão do Graphify usados no mapa. |
| `graph.json` | Fonte estrutural que a automação consulta. |
| `GRAPH_REPORT.md` | Resumo legível, quando disponível. |
| `graph.html` | Mapa visual para leitura humana. |

## Quando reindexar

Reindexe quando o check indicar desatualização, quando o backend mudou ou antes de iniciar uma suíte
nova. Se o comando falhar, não invente o caminho do backend: confirme o local correto primeiro.

!!! note
    O grafo aponta arquivos candidatos. Abra o backend real antes de decidir status, payload,
    mensagem, validação ou permissão.
