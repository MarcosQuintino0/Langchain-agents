# Graphify

Use esta skill para instalar, validar ou executar a versão travada do Graphify usada pelas skills de
QA. O resultado é um grafo estrutural do backend, utilizado para localizar rotas, controllers,
serviços, validações e outros pontos relevantes.

## Uso principal

```bash
node .agents/skills/graphify/tools/graphify-runner.mjs --check
```

Este runner **só valida a versão instalada**. Gerar o grafo é responsabilidade do `qa-reindex` da
`qa-api`, que exclui documentação da extração e escreve fora do backend:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend <CAMINHO-DO-BACKEND>
```

Leia [Instalação e validação](instalacao.md) antes de configurar o ambiente manualmente. Depois de
gerar o grafo, use [Consultar o grafo](consulta.md) para localizar código sem grep — é o comando
que faz o mapa render valor no dia a dia, não só o `--check`/reindex.

!!! warning
    Graphify é um mapa estrutural. Ele não é a fonte final para regras de negócio, payloads, status
    HTTP ou mensagens de erro.
