# Graphify e reindexação

Graphify é um mapa estrutural do backend: aponta, para cada símbolo, quais arquivos, controllers,
funções, DTOs, validators, guards, serviços e persistência importam. Gerar o mapa é uma leitura
local do código e **não consome tokens nem exige chave de API**. É o **ponto de partida obrigatório
por padrão** da descoberta na `qa-api` — só cai para leitura direta quando não pode rodar por
impedimento objetivo (ver [Ausência ou desatualização](#ausencia-ou-desatualizacao)).

## Papel na QA API

- localizar, numa única consulta, o conjunto que a descoberta de um endpoint precisa: controller,
  entidade, service, serviceImpl e DAO, com **arquivo e linha**;
- revelar a superclasse de que o controller herda e os métodos que ele sobrescreve;
- revelar entidades que **referenciam** o recurso — relação que um grep pelo nome do recurso não
  mostra, e que sustenta a regra de FK reversa de `CAT-07`;
- acelerar a navegação pelo backend sem precisar de grep recursivo como primeiro passo.

Graphify não é contrato final. Método, rota, prefixos, campos e regras precisam ser confirmados no código ou em fonte aprovada. Ele também não reconstrói o estado final de colunas a partir de migrações — constraint de banco continua vindo da leitura das migrações.

## Consultar o grafo (não só validar)

Validar o mapa em cache não é usá-lo. Depois do `--check`, a etapa que efetivamente estreita a
leitura é a consulta:

```bash
graphify query "<Símbolo>" --graph "<caminho-do-graph.json-do-alvo>"
```

O `--graph` é obrigatório: sem ele, o Graphify procura em `./graphify-out` a partir do diretório
atual e falha com `graph file not found` — o caminho costumeiro é
`.agents/state/qa-api/graphify-out/graph.json`, gerado pelo `qa:reindex`.

Uma consulta pelo nome do controller devolve, numa única chamada, o mapa completo daquele handler:
controller, entidade, service, DAO, a superclasse de que ele herda e quem o referencia. Use o nome
exato como está no código — a busca é literal, não entende sinônimo.

## Ausência ou desatualização {#ausencia-ou-desatualizacao}

Graphify é obrigatório por padrão. A IA só cai para leitura direta do backend quando ele não pode
rodar por um impedimento objetivo — não instalável ou não autorizado, backend fora de um
repositório Git limpo, ou backend em outro volume de disco — e nesse caso registra explicitamente
a limitação. Se houver permissão para instalar ou atualizar, use a versão travada na skill irmã
`graphify`.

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
