# Consultar o grafo

Gerar ou validar o mapa (`reindex`/`--check`) não é o mesmo que usá-lo. O comando que efetivamente
substitui grep recursivo no backend é a consulta:

```bash
graphify query "<Símbolo>" --graph "<caminho-do-graph.json-do-alvo>"
```

## O `--graph` é obrigatório

Sem ele, o Graphify procura o grafo em `./graphify-out`, a partir do diretório de trabalho atual, e
falha com `graph file not found`. No fluxo da `qa-api`, o caminho costumeiro é:

```text
.agents/state/qa-api/graphify-out/graph.json
```

## O que uma consulta devolve

Uma consulta pelo nome de um controller ou de uma entidade — no vocabulário exato do código, sem
sinônimo nem linguagem natural, porque o matcher é literal — devolve em uma única chamada:

- o arquivo e a linha do símbolo;
- a superclasse de que ele herda e os métodos que sobrescreve;
- service, serviceImpl, DAO e entidade relacionados;
- getters e campos da entidade;
- outras entidades que **referenciam** o símbolo consultado, quando existirem.

O custo típico fica em torno de 2.000 tokens por consulta — muito abaixo do custo de varrer o
backend inteiro por grep.

## Orçamento e truncamento

A resposta tem orçamento (padrão ~2.000 tokens) e avisa quando trunca. Truncou e o alvo não
apareceu: aumente com `--budget` ou consulte o símbolo específico — não recorra ao grep como
alternativa.

```bash
graphify query "CancellationController" --graph ".agents/state/qa-api/graphify-out/graph.json" --budget 4000
```

## O que evitar

- Grep recursivo no backend como primeiro passo: é o último recurso, não o primeiro.
- Grep dentro do próprio `graph.json`: o arquivo tem dezenas de MB e não é feito para leitura direta.
- Linguagem natural na consulta ("o controlador de cancelamento"): o matcher não faz stemming nem
  reconhece sinônimo, então a busca não encontra nada e parece que o grafo "não sabe".

## Limite do grafo

O grafo cobre bem o código-fonte, mas não reconstrói o estado final de colunas a partir de
migrações. Constraint de banco (`NOT NULL`, tamanho de coluna, chave estrangeira) continua vindo da
leitura direta das migrações.
