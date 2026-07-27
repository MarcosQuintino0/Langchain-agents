---
name: graphify
description: Valida e executa a versão travada do Graphify usada pelas skills de QA. Use quando precisar instalar, verificar versão, diagnosticar ou executar Graphify para gerar grafo estrutural de backend e artefatos usados por qa-api.
---

# Skill: Graphify

Use esta skill para configurar, validar ou executar Graphify no ecossistema de QA.

## Versão travada

Leia `manifest.json` antes de orientar instalação ou execução — ele é a fonte de verdade da versão
e dos extras; os números abaixo são ilustrativos e ficam desatualizados a cada bump.

```text
graphifyy[mcp,sql]==0.9.26
```

O pacote Python é `graphifyy`; o comando exposto no terminal é `graphify`. Os extras `mcp` (servidor
MCP) e `sql` (parser de migrações SQL) fazem parte da versão travada: sem `sql`, migrações não geram
nó no grafo e o `extract` termina em silêncio como se tivesse funcionado.

## Instalação recomendada

No projeto consumidor que já contém a skill `graphify`, instale somente a versão travada do CLI,
com os extras:

```bash
uv tool install "graphifyy[mcp,sql]==0.9.26"
```

Quando `uv` não estiver disponível, use `pipx install "graphifyy[mcp,sql]==0.9.26"` ou
`pip install "graphifyy[mcp,sql]==0.9.26"`.

## Uso padronizado

Use `tools/graphify-runner.mjs` apenas para validar a versão instalada:

```bash
node .agents/skills/graphify/tools/graphify-runner.mjs --check
```

**Gerar o grafo é responsabilidade do `qa-reindex`, não deste runner.** Ele exclui documentação da
extração e escreve fora do backend, mantendo limpa a árvore Git que a própria checagem exige:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend <CAMINHO-DO-BACKEND>
```

## Relação com qa-api

Graphify deve ficar como skill irmã:

```text
.agents/skills/
- qa-api/
- graphify/
```

Não copie Graphify para dentro de `qa-api`.

O `qa:reindex` da `qa-api` organiza `graph.json`, `graph.html`, `GRAPH_REPORT.md` quando existir, e `backend-graph.lock.json` em `.agents/state/qa-api/`.

## Regras

- Graphify é mapa estrutural, não contrato final.
- Não aceite versão diferente da travada sem atualizar `manifest.json`.
- Não exponha tokens, cookies, senhas ou credenciais em logs.
- Comandos oficiais por plataforma de IA (`graphify codex install`, `graphify cursor install`, etc.) são opcionais para `qa-api`; eles não substituem `qa:reindex`.
