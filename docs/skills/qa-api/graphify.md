# Graphify e reindexação

Graphify é o mapa estrutural usado para localizar controllers, DTOs, validações, autenticação e
persistência. Ele aponta onde investigar; não transforma sozinho código ou grafo em contrato
normativo.

## Artefatos esperados

```text
.agents/state/qa-api/
├── graphify-out/graph.json
└── backend-graph.lock.json
```

`GRAPH_REPORT.md` é um resumo opcional. O HTML é apenas visual.

Esses artefatos são estado local: mantenha `.agents/state/qa-api/` no `.gitignore`. O lock novo usa
caminho relativo; paths absolutos de locks legados devem ser migrados, não publicados.

## Comandos

Com aliases já integrados pelo projeto consumidor:

```bash
npm run qa:reindex:check
npm run qa:reindex
```

Comandos diretos:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend
```

Consulte todas as opções:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --help
```

O comando de reindexação exige um repositório Git de backend limpo e registra o caminho relativo, o
commit, a versão do Graphify e os hashes do índice. Ele não instala dependências automaticamente.

Obtenha pacote, versão, requisito de Python e comandos de instalação no `manifest.json` da skill
`graphify`. O manifesto é a fonte única desses valores.

## Diagnóstico

- Grafo ausente: executar reindexação se houver autorização.
- Lock desatualizado: conferir o backend root e regenerar.
- Backend não encontrado: corrigir a configuração; não apontar para outro backend por aproximação.
- Backend com alterações locais: preservar o trabalho e confirmar qual commit deve ser indexado.
- Falha externa de instalação: registrar comando/erro e pedir a ação mínima necessária.
