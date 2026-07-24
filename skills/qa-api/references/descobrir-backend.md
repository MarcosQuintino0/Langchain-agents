# Descobrir o backend

Usar esta referência antes de criar ou ampliar testes e sempre que uma revisão precisar confirmar cobertura ou comportamento.

## Usar as fontes

- Tratar contrato aprovado, requisito formal e regra aprovada como expectativa normativa.
- Tratar o backend como evidência da implementação. Quando ele for a única fonte disponível, caracterizar explicitamente o comportamento implementado.
- Tratar testes existentes como pistas, nunca como inventário completo nem fonte suficiente de verdade.
- Usar Graphify para localizar arquivos, símbolos, chamadas, DTOs, validators, guards, serviços e persistência. Confirmar método, rota, campos e regras no código-fonte.
- Sinalizar divergência entre contrato e implementação como possível defeito; não rebaixar a expectativa para acompanhar o código.

## Usar o Graphify sem criar dependência artificial

1. Procurar o mapa e o resumo já disponíveis no projeto consumidor.
2. Conferir se o mapa corresponde ao backend atual por commit, hash, data ou comparação dos arquivos relevantes, quando essas informações existirem.
3. Consultar a skill irmã `graphify` e seu `manifest.json` antes de instalar, atualizar ou executar o CLI.
4. Gerar ou atualizar o mapa pelo reindex do projeto: `npm run qa:reindex` executa o Graphify na versão travada e organiza `graph.json`, `graph.html` e `backend-graph.lock.json` em `.agents/state/qa-api/`. Usar `npm run qa:reindex:check` para só validar se o mapa está atualizado, sem reindexar. Se o consumidor não tiver esse script, chamar `scripts/qa-reindex.mjs` da skill (que depende da graphify instalada); confirmar o caminho real do backend antes de rodar e nunca inventá-lo. Além de orientar a descoberta, esse `graph.json` alimenta o gate: quando presente, o `validar-suite-gerada.mjs` cruza as rotas do backend com os endpoints do manifesto (QAAPI-023) e avisa sobre rota fora do plano ou endpoint sem rota.
5. Usar consultas e caminhos do grafo para reduzir a área de leitura, não para substituir a leitura do código.
6. Se o mapa estiver ausente, incompleto ou desatualizado e não puder ser regenerado, continuar pela leitura direta do backend e registrar a limitação. Não bloquear todo o trabalho apenas por isso.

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
