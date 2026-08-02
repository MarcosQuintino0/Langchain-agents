# Descobrir o backend

Usar esta referência antes de criar ou ampliar testes e sempre que uma revisão precisar confirmar cobertura ou comportamento.

## Sumário

- Usar as fontes
- Usar o Graphify (obrigatório por padrão) — validar, **consultar**, perguntar **quem depende** e só então ler
- Inventariar todos os endpoints
- Rastrear cada endpoint
- Conferir completude

## Usar as fontes

- Tratar contrato aprovado, requisito formal e regra aprovada como expectativa normativa.
- Tratar o backend como evidência da implementação. Quando ele for a única fonte disponível, caracterizar explicitamente o comportamento implementado.
- Tratar testes existentes como pistas, nunca como inventário completo nem fonte suficiente de verdade.
- Usar Graphify para localizar arquivos, símbolos, chamadas, DTOs, validators, guards, serviços e persistência. Confirmar método, rota, campos e regras no código-fonte.
- Sinalizar divergência entre contrato e implementação como possível defeito; não rebaixar a expectativa para acompanhar o código.

## Usar o Graphify (obrigatório por padrão)

O Graphify é o ponto de partida obrigatório da descoberta: um mapa estrutural (gerado por extração
AST local, sem custo de tokens) que aponta quais arquivos, símbolos, chamadas, DTOs, validators,
guards, serviços e persistência importam para cada endpoint. Ele **estreita a leitura, não a substitui** — o
mapa localiza; a fonte confirma. Sempre ler o backend para comprovar método, rota, campos e regras.

1. Validar o mapa em cache antes de tudo, com o check determinístico (sem tokens): `npm run qa:reindex:check` no consumidor, ou `node <skill>/scripts/qa-reindex.mjs --check`.
2. Mapa válido em cache: usá-lo, **sem regenerar**.
3. Mapa ausente, com drift, corrompido ou desatualizado: **(re)gerar** com o reindex — `npm run qa:reindex`, ou `node <skill>/scripts/qa-reindex.mjs --backend <caminho-do-backend>`. Isso executa o Graphify na versão travada e organiza `graph.json`, `graph.html` e `backend-graph.lock.json` em `.agents/state/qa-api/`. Confirmar o caminho real do backend antes de rodar e nunca inventá-lo. **Sempre pelo reindex, nunca chamando `graphify extract` na mão:** o reindex passa `--code-only`, sem o qual o `extract` faz extração semântica por LLM — exige chave de API e, quando ela existe no ambiente, roda extração paga sobre o backend inteiro sem avisar.
4. Graphify não instalado: instalar a versão travada seguindo a skill irmã `graphify` e seu `manifest.json`, sob a mesma regra de instalações sob autorização do projeto; depois gerar o mapa.
5. **Consultar o grafo antes de procurar no backend.** Validar o mapa não é usá-lo: o comando de
   consulta é este, e o `--graph` é obrigatório (sem ele o Graphify procura em `./graphify-out` a
   partir do diretório atual e falha com `graph file not found`):

   ```bash
   graphify query "<Símbolo>" --graph "<caminho-do-graph.json-do-alvo>"
   ```

   Uma consulta pelo nome do controller devolve, em ~2.000 tokens e uma única chamada, o conjunto
   que a descoberta precisa: controller, entidade, service, serviceImpl e DAO com **arquivo e
   linha**, a superclasse de que o controller herda, os métodos sobrescritos e os getters da
   entidade. Costuma revelar também as entidades que **referenciam** o recurso — relação que um
   grep pelo nome do recurso não mostra.

   Regras de uso:
   - **Grep recursivo no backend é último recurso**, não primeiro passo. O que o grafo responde,
     pergunta-se ao grafo.
   - Usar o **vocabulário do código** (`CancellationController`, `Cancellation`), não linguagem
     natural: o matcher é literal, sem stemming nem sinônimos.
   - A resposta tem orçamento (padrão ~2.000 tokens) e avisa quando trunca. Truncou e o alvo não
     apareceu: aumentar com `--budget` ou consultar o símbolo específico — não recorrer ao grep.
   - **Nunca fazer grep dentro do `graph.json`**: são dezenas de MB. Ou `graphify query`, ou leitura
     do código.
   - **Consultar o símbolo específico quando o alvo herda de um controller abstrato.** A travessia é
     BFS em profundidade 2: partindo do controller ela sobe na superclasse e desce em todos os
     irmãos. Medido num recurso com 30 controllers sobre o mesmo abstrato, `query "<X>Controller"`
     devolveu 49 nós — 30 de outros recursos — e ainda avisou de truncamento, gastando o orçamento
     descrevendo o produto em vez do alvo. Consultar a entidade ou o método concreto evita o desvio.
   - O grafo cobre bem o código-fonte; ele **não** reconstrói o estado final de colunas a partir das
     migrações. Constraint de banco continua vindo da leitura das migrações.
6. **Perguntar ao grafo quem depende do recurso, antes de concluir que ninguém depende.** O `query`
   responde "o que este símbolo usa"; a pergunta inversa — "quem usa este símbolo" — é do `affected`,
   e é ela que sustenta `CAT-06` e `CAT-07`:

   ```bash
   graphify affected "<Entidade>" --depth 1 --graph "<caminho-do-graph.json-do-alvo>"
   ```

   Consultar pelo nome da **entidade** (`Cancellation`), não do controller: a dependência que impede
   uma exclusão mora em outra entidade que aponta para esta. A resposta traz cada dependente com
   relação, arquivo e linha.

   Regras de uso:
   - **Rodar sem `--relation` primeiro.** O vocabulário de arestas depende do extrator da linguagem,
     e filtrar por um nome adivinhado devolve `No affected nodes found` — vazio com aparência de
     resposta legítima, que se lê como "não há dependente". Ler os rótulos entre colchetes da saída
     não filtrada e só então filtrar. Em Java, herança sai como `inherits`; `extends` é aceito pelo
     comando e nunca aparece.
   - **Usar `--depth 1` para a pergunta de dependência.** O padrão é 2 e traz alcance transitivo que
     mistura quem depende do recurso com quem depende dos dependentes.
   - **`No unique node match` é nome ambíguo, não ausência de dependente.** Cerca de um quinto dos
     rótulos do grafo se repete — `Contact`, `ContactForm`, `ContactFilter` e `ContactView` convivem
     no mesmo pacote —, e diante do empate o comando se recusa a escolher. Reconsultar com o nome
     exato da classe alvo, ou com o `ID:` do nó. Em nenhuma hipótese converter a recusa em "não há
     dependente": são respostas opostas, e o comando tem uma frase própria para o vazio real
     (`No affected nodes found`).
   - **Conferir o nome resolvido no cabeçalho da resposta.** Quando o nome pedido não existe mas um
     só parecido existe, o comando resolve por aproximação: `affected "Contact"` num grafo que só
     tem `ContactForm` responde `Affected nodes for ContactForm` — dependentes reais, de outra
     classe. O cabeçalho é o aviso; ignorá-lo é atribuir ao recurso a dependência do vizinho.
     **Não usar `graphify explain` para desambiguar:** no empate ele não recusa nem avisa, escolhe
     um dos candidatos e segue. Onde `affected` responde `No unique node match`, `explain` devolve
     um nó com aparência de resposta certa.
   - O resultado inclui os próprios arquivos do recurso (controller, service, DAO). O que interessa
     para `CAT-07` é o que está **fora** deles.
   - Achou dependente: `CAT-07` é aplicável nos endpoints de exclusão. Não achou: isso sustenta a
     conclusão, mas continua valendo conferir a migração — `affected` enxerga a referência no
     código, e é a migração que diz se o banco bloqueia a exclusão ou apaga em cascata.
   - `--relation inherits` (em Java) lista os herdeiros de um controller abstrato: é o caminho
     determinístico para confirmar `handlerCompartilhado`, em vez de depender de reparar no
     `extends` da primeira linha da classe.
7. Não parar no que o mapa aponta: seguir do controller ao serviço, validator, middleware e repositório na própria fonte. O grafo **estreita a leitura, não a substitui**.
8. Cair na leitura direta **apenas** quando o Graphify não puder rodar por impedimento objetivo: não instalável ou não autorizado, backend que não é um repositório Git limpo, ou backend em outro volume de disco. Nesse caso, continuar pela leitura direta do backend e registrar explicitamente a limitação. A leitura direta é fallback registrado, não a norma; não bloquear todo o trabalho apenas por isso.

## Inventariar todos os endpoints

Antes de escrever testes:

1. Localizar pontos de entrada HTTP, controllers, routers, decorators e registros de rota.
2. Resolver prefixos globais, versões, routers montados e caminhos compostos para obter a rota completa.
3. Enumerar cada combinação de método e rota separadamente.
4. Registrar durante o trabalho:

| Informação | Conteúdo mínimo |
| --- | --- |
| Endpoint | método e rota completa |
| Handler | função, método ou símbolo responsável |
| Evidência | arquivo e linha aproximada |
| Entrada | path, query, headers, body e arquivos |
| Acesso | público, autenticado, permissões, ownership ou tenant |
| Comportamento | validações, regras, estados, respostas e efeitos |

Não exigir um arquivo permanente de inventário. Manter a lista como controle de trabalho e apresentá-la sempre no fechamento, inclusive quando algum endpoint ou rota dinâmica não puder ser resolvido.

## Rastrear cada endpoint

Para cada handler:

- localizar validações de obrigatoriedade, nulidade, tipo, formato, enum e limites;
- localizar body parsers, upload, serialização e tratamento de erro;
- seguir chamadas até regras de negócio, transições de estado e persistência;
- localizar autenticação, autorização, permissões, ownership e isolamento por tenant;
- identificar campos preenchidos ou sobrescritos pelo servidor;
- identificar efeitos persistidos, eventos, integrações e cleanup possível;
- identificar status, headers e estrutura de resposta realmente sustentados pelas fontes.

Não parar no controller quando a regra estiver em serviço, domínio, validator, middleware ou repositório.

## Conferir completude

Antes de implementar:

- revisitar todos os arquivos candidatos a rotas;
- conferir routers e controllers importados ou montados indiretamente;
- conferir que nenhum endpoint do inventário ficou sem análise;
- registrar como pendência qualquer rota dinâmica ou comportamento que não pôde ser resolvido;
- não declarar descoberta completa com base apenas nos endpoints já testados.
