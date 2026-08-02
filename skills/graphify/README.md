# Graphify Skill

Skill compartilhada para validar e executar a versão travada do Graphify usada pelas skills de QA.

## Versão travada

Consulte sempre `manifest.json` — é a fonte de verdade da versão e dos extras.

```text
graphifyy[mcp,sql]==0.9.26
```

O extra `sql` é obrigatório: sem ele, migrações não geram nó no grafo e o `extract` termina em
silêncio como se tivesse funcionado.

## Instalação recomendada

No projeto consumidor que já contém a skill `graphify`, instale somente o CLI travado, com os extras:

```bash
uv tool install "graphifyy[mcp,sql]==0.9.26"
```

Alternativas:

```bash
pipx install "graphifyy[mcp,sql]==0.9.26"
pip install "graphifyy[mcp,sql]==0.9.26"
```

## Validação

```bash
node .agents/skills/graphify/tools/graphify-runner.mjs --check
```

## Uso com qa-api

Mantenha as skills como irmãs:

```text
.agents/skills/
- qa-api/
- graphify/
```

O `qa:reindex` organiza:

- `graph.json`, obrigatório para a IA navegar pelo backend;
- `backend-graph.lock.json`, obrigatório para localizar o backend real;
- `graph.html`, visual humano e não bloqueante;
- `GRAPH_REPORT.md`, complementar quando existir.

## Configuração por plataforma de IA

O Graphify oficial tem comandos opcionais de integração para várias IAs:

```bash
graphify codex install
graphify cursor install
graphify claude install
graphify agents install
```

Esses comandos não instalam outra versão do Graphify. Eles criam arquivos de suporte para consultas
gerais ao grafo. Para o fluxo da `qa-api`, são opcionais e não substituem `qa:reindex`.

Documentação oficial:

```text
https://pypi.org/project/graphifyy/
```
