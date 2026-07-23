# Graphify e reindexação

Graphify é um mapa estrutural do backend. Ele ajuda a localizar controllers, funções, DTOs, validators, guards, serviços e relações de chamada.

## Papel na QA API

- acelerar a navegação pelo backend;
- encontrar arquivos relacionados ao handler;
- seguir chamadas até regra e persistência;
- fornecer evidência de símbolo, arquivo e linha.

Graphify não é contrato final. Método, rota, prefixos, campos e regras precisam ser confirmados no código ou em fonte aprovada.

## Ausência ou desatualização

A ausência do mapa não bloqueia a criação dos testes. A IA deve ler diretamente o backend e registrar a limitação. Se houver permissão para atualizar, use a versão travada na skill irmã `graphify`.

## Reindexação opcional

Consulte a ajuda antes de executar:

```powershell
node .agents/skills/qa-api/scripts/qa-reindex.mjs --help
```

Validar o estado existente:

```powershell
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
```

Regenerar somente quando autorizado e com o backend correto:

```powershell
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend
```

Mantenha `.agents/state/qa-api/` ignorado pelo Git. Não publique caminhos absolutos nem detalhes internos do backend.
