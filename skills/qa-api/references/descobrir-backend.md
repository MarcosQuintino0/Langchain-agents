# Descobrir o backend

Usar esta referência antes de criar ou ampliar testes e sempre que uma revisão precisar confirmar cobertura ou comportamento.

## Sumário

- Usar as fontes
- Usar o Graphify (obrigatório por padrão) — validar, **consultar** e só então ler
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
AST, sem custo de tokens) que aponta quais arquivos, símbolos, chamadas, DTOs, validators, guards,
serviços e persistência importam para cada endpoint. Ele **estreita a leitura, não a substitui** — o
mapa localiza; a fonte confirma. Sempre ler o backend para comprovar método, rota, campos e regras.

1. Validar o mapa em cache antes de tudo, com o check determinístico (sem tokens): `npm run qa:reindex:check` no consumidor, ou `node <skill>/scripts/qa-reindex.mjs --check`.
2. Mapa válido em cache: usá-lo, **sem regenerar**.
3. Mapa ausente, com drift, corrompido ou desatualizado: **(re)gerar** com o reindex — `npm run qa:reindex`, ou `node <skill>/scripts/qa-reindex.mjs --backend <caminho-do-backend>`. Isso executa o Graphify na versão travada e organiza `graph.json`, `graph.html` e `backend-graph.lock.json` em `.agents/state/qa-api/`. Confirmar o caminho real do backend antes de rodar e nunca inventá-lo.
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
   - O grafo cobre bem o código-fonte; ele **não** reconstrói o estado final de colunas a partir das
     migrações. Constraint de banco continua vindo da leitura das migrações.
6. Não parar no que o mapa aponta: seguir do controller ao serviço, validator, middleware e repositório na própria fonte. O grafo **estreita a leitura, não a substitui**.
7. Cair na leitura direta **apenas** quando o Graphify não puder rodar por impedimento objetivo: não instalável ou não autorizado, backend que não é um repositório Git limpo, ou backend em outro volume de disco. Nesse caso, continuar pela leitura direta do backend e registrar explicitamente a limitação. A leitura direta é fallback registrado, não a norma; não bloquear todo o trabalho apenas por isso.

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
