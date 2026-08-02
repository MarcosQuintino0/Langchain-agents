# Tools da Skill Graphify

## Runner

```bash
node .agents/skills/graphify/tools/graphify-runner.mjs --check
```

O runner:

- lê `graphify/manifest.json`;
- valida que `graphify --version` bate com a versão travada, usando `commandArgs` quando declarado;
- não instala dependências automaticamente;
- **não gera o grafo.**

## Por que o runner não gera o grafo

Ele já teve um modo `--backend` que executava `graphify .` dentro do backend. Era uma segunda
implementação, divergente da oficial, e quebrada em dois pontos:

- sem a lista de `--exclude` do `qa-reindex`, qualquer repositório com `README.md` ou PDF falhava
  exigindo chave de LLM para extração semântica;
- sem `--out`, escrevia `graphify-out/` dentro do backend e sujava a árvore Git — que o próprio
  `qa-reindex` exige limpa, então usar o runner impedia o reindex logo em seguida.

Gerar o grafo é responsabilidade do `qa-reindex`:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend <CAMINHO-DO-BACKEND>
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
```

Passar `--backend` ao runner hoje falha com uma mensagem que aponta para o comando correto.

## Versão travada

Atualize somente `manifest.json` quando a equipe decidir trocar a versão do Graphify. Os markdowns
que trazem comando de instalação são verificados contra ele por
`tests/skills/graphify/versao-documentada.test.mjs`.
