# Instalação do Graphify

A versão do Graphify fica travada em `manifest.json` — leia-o antes de instalar; ele é a fonte de
verdade, não este arquivo.

```text
graphifyy[mcp,sql]==0.9.26
```

## Opção recomendada

No projeto consumidor que já contém a skill `graphify`, instale o CLI travado com os extras:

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
graphify --version
node .agents/skills/graphify/tools/graphify-runner.mjs --check
```

## Observações

- O pacote Python é `graphifyy`.
- O comando exposto no terminal é `graphify`.
- Durante o uso da `qa-api`, Graphify não é instalado novamente.
- A troca de versão deve ser intencional e registrada no `manifest.json`.
- Os extras fazem parte da versão travada, não são opcionais: `sql` evita que migrações somem do
  grafo em silêncio; `mcp` habilita o servidor MCP (`query_graph`, `shortest_path`, `get_node`).
  Instalar sem eles reproduz defeitos já corrigidos.

## Integração por plataforma de IA

Depois que o CLI estiver instalado, o Graphify oficial permite criar arquivos de suporte:

```bash
graphify codex install
graphify cursor install
graphify claude install
graphify agents install
```

Esses comandos são opcionais para a `qa-api`. Eles ajudam a IA a consultar o grafo em perguntas
gerais, mas não substituem `qa:reindex`.

Referência oficial:

```text
https://pypi.org/project/graphifyy/
```
