# Graphify

Use esta skill para instalar, validar ou executar a versão travada do Graphify usada pelas skills de
QA. O resultado é um grafo estrutural do backend, utilizado para localizar rotas, controllers,
serviços, validações e outros pontos relevantes.

## Uso principal

```bash
node .agents/skills/graphify/tools/graphify-runner.mjs --check
node .agents/skills/graphify/tools/graphify-runner.mjs --backend ../backend
```

Leia [Instalação e validação](instalacao.md) antes de configurar o ambiente manualmente.

!!! warning
    Graphify é um mapa estrutural. Ele não é a fonte final para regras de negócio, payloads, status
    HTTP ou mensagens de erro.
