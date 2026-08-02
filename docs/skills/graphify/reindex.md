# Reindex e artefatos

O reindex atualiza o mapa estrutural do backend usado pelas skills de QA. Ele é o **único** caminho
para gerar o grafo — o runner da skill `graphify` apenas valida a versão instalada.

```bash
npm run qa:reindex
npm run qa:reindex:check
```

Os scripts npm acima existem quando o projeto foi preparado pela `qa-api`. Sem eles, a forma direta
funciona em qualquer projeto:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend <CAMINHO-DO-BACKEND>
```

O `--check` não aceita `--backend`: ele usa o backend registrado no lock.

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
