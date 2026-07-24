---
name: qa-api
description: Criar, ampliar, corrigir e revisar suítes Cypress de regressão integrada para APIs HTTP. Usar quando for necessário ler um backend local, usar o mapa do Graphify, inventariar todos os endpoints do escopo, aplicar um catálogo de testes funcionais e de segurança e implementar testes rastreáveis com oráculos fortes, padrões de código, isolamento de dados e cleanup seguro. Não usar para testes isolados de handler com doubles, fuzzing ou property-based testing (usar qa-api-fuzz), carga, performance, UI ou automação sem Cypress.
---

# QA API

Entregar cobertura verificável de todos os endpoints do escopo. Usar o catálogo para decidir **o que testar**, os oráculos para decidir **como comprovar** e os padrões Cypress para decidir **como expressar** o teste com clareza e rastreabilidade.

## Carregar o contexto

1. Determinar a raiz do projeto consumidor. Não confundir essa raiz com a raiz da skill.
2. Ler integralmente `.agents/context/qa-api.md` quando existir. Se não existir, continuar com as regras genéricas.
3. Preservar comandos, organização, autenticação e convenções já adotados pelo projeto.
4. Não permitir que contexto local, teste existente ou resposta observada enfraqueça uma regra confirmada.

## Rotear a tarefa

- **Criar ou ampliar testes**: ler, nesta ordem, [descobrir-backend.md](references/descobrir-backend.md), [catalogo-de-testes.md](references/catalogo-de-testes.md), [validar-respostas.md](references/validar-respostas.md), [criar-testes.md](references/criar-testes.md), [organizar-codigo.md](references/organizar-codigo.md) e [padroes-de-codigo-cypress.md](references/padroes-de-codigo-cypress.md). Ler também [seguranca-e-dados.md](references/seguranca-e-dados.md) para autenticação, escrita ou dados sensíveis.
- **Preparar um projeto**: ler [preparar-projeto.md](references/preparar-projeto.md). Se o preparo incluir testes, seguir também o fluxo de criação e usar os assets somente quando o projeto não possuir padrão equivalente.
- **Revisar cobertura ou corrigir testes**: ler, nesta ordem, [descobrir-backend.md](references/descobrir-backend.md), [catalogo-de-testes.md](references/catalogo-de-testes.md), [validar-respostas.md](references/validar-respostas.md), [criar-testes.md](references/criar-testes.md), [revisar-testes.md](references/revisar-testes.md), [padroes-de-codigo-cypress.md](references/padroes-de-codigo-cypress.md) e [organizar-codigo.md](references/organizar-codigo.md). Em revisão explicitamente restrita a estilo ou a uma execução, não emitir parecer de cobertura nem declaração de completude sem carregar o fluxo integral. Para uma auditoria semântica independente — verificar se as justificativas de `naoAplica` se sustentam e se os oráculos das células verdes realmente provam o alvo —, usar [auditar-cobertura.md](references/auditar-cobertura.md) quando o custo se justificar (API crítica, antes de release).
- **Analisar uma execução**: ler [analisar-execucao.md](references/analisar-execucao.md). Não editar arquivos sem pedido de correção.

## Fluxo obrigatório para criar testes

1. Examinar o backend local e o mapa do Graphify, quando disponível.
2. Inventariar todos os endpoints do escopo antes de escrever testes. Registrar durante o trabalho método, rota completa, handler e evidência de arquivo/linha.
3. Para cada endpoint, rastrear entradas, validações, autenticação, autorização, regras de negócio, estado, persistência, resposta e efeitos colaterais.
4. Aplicar todas as categorias de `catalogo-de-testes.md` a cada endpoint e decompor cada uma em subcasos ou alvos verificáveis: campo, partição, regra, estado, relacionamento, perfil, filtro ou capacidade. Não selecionar somente os casos mais fáceis ou representativos.
5. Controlar cada combinação endpoint × categoria × subcaso/alvo como `coberta`, `não se aplica`, `bloqueada` ou `pendente`. Agrupar o checklist por endpoint e categoria, expandindo somente os alvos aplicáveis; registrar uma única justificativa verificável para a categoria não aplicável. Usar `API integrada` como camada-alvo e registrar separadamente a camada realmente exercitada, as dependências reais alcançadas e os limites da prova. Usar um único estado por alvo e registrar a execução à parte.
6. Persistir esse plano como o gabarito da cobertura em `_support/cobertura.json` **antes** de escrever specs, derivado do backend: para cada endpoint, contabilizar as 12 categorias — cada uma em `cats` (será testada) ou em `naoAplica` com justificativa real do porquê não se aplica. Validar o gabarito com `node scripts/validar-suite-gerada.mjs <recurso> --so-manifesto` e só avançar quando passar. Escrever o gabarito primeiro, a partir do contrato, é o que torna a lacuna confiável: ela mede "planejei e não entreguei", não um gabarito ajustado aos testes depois.
7. Definir o oráculo antes de implementar o cenário. Para cada alvo aplicável, registrar comportamento esperado, fonte, defeito detectável, prova da resposta, prova do estado, identidade executora e identidade observadora. Se a fonte ainda puder ser localizada, manter `pendente`; usar `bloqueada` somente quando a fonte ou dependência necessária estiver objetivamente indisponível. Nunca concluir a semântica pela ausência de uma regra. Não considerar uma categoria coberta quando houver apenas status flexível, mera existência do corpo ou ausência de erro `5xx`. Marcar `coberta` somente depois de existir teste ativo com ação e oráculos suficientes.
8. Definir a arquitetura antes de escrever specs. Preservar um padrão coerente do consumidor; se ele não existir, adaptar a arquitetura-base executável de `assets/cypress-api-base/`, incluindo `package.json`, Cypress, ESLint e Prettier quando a preparação estiver no escopo. Em recurso CRUD protegido, criar `crud.cy.js`, `validacoes.cy.js` e `seguranca.cy.js`; nos demais recursos, criar somente os specs-base aplicáveis e registrar as omissões. Adicionar apenas arquivos de capacidades reais, como `workflow.cy.js` e `anexos.cy.js`. Em recurso grande e composto — sub-recursos aninhados ou ciclo de vida —, escalar para subpastas por sub-domínio com um `_support/` único na raiz do recurso e um `transversais.cy.js` para invariantes idênticas a todos os endpoints, conforme `organizar-codigo.md`. Não dividir por operação em `criacao.cy.js`, `listagem.cy.js` ou equivalentes. Centralizar `cy.request` no client compartilhado, caminhos em `support/api/rotas.js` e operações do recurso em `_support/api.js`. Criar `factories.js` para partições de entrada, `helpers.js` para setup/cleanup e `asserts.js` para oráculos repetidos; não criar `contrato.js` como depósito genérico.
9. Implementar testes independentes e determinísticos seguindo `padroes-de-codigo-cypress.md`. Manter ação principal, resposta e releitura visíveis no spec, com encadeamento plano: preparar massa por helper de setup que já registra o cleanup e abrir `.then` apenas para ler um valor resolvido, sem pirâmide de callbacks. Escrever no topo de cada `*.cy.js` uma descrição curta do recurso, da capacidade e do objetivo. Marcar cada `it` com as tags obrigatórias `@endpoint` e `@cat` do catálogo (e `@alvo` quando útil), conforme `padroes-de-codigo-cypress.md`. Em fluxo com preparação de estado ou identidade, múltiplas chamadas, releitura ou encadeamento não óbvio, escrever comentários intencionais `// Arrange:`, `// Act:` e `// Assert:`. Não copiar o contrato ilustrativo do asset.
10. Quando usar a arquitetura-base, executar Prettier, ESLint e `scripts/validar-suite-gerada.mjs` antes dos testes. O gate também revalida o gabarito (contabilidade das 12 categorias, justificativas e, quando houver `graph.json`, cruzamento com o backend). Corrigir toda violação estrutural; não tratar ferramentas estáticas como prova de cobertura ou de força semântica. Gerar o relatório de cobertura com `scripts/qa-cobertura.mjs` a partir das tags, do manifesto `_support/cobertura.json` e do `report.json` quando houver; conferir os alertas de integridade do relatório (manifesto alterado após os specs, execução desatualizada, títulos duplicados).
11. Executar os testes seguros no ambiente autorizado e revisar novamente o inventário, o catálogo e os oráculos.

## Preservar as invariantes

- Não inventar rota, payload, campo, regra, status, mensagem, credencial, permissão, massa ou cleanup.
- Tratar contrato aprovado como expectativa normativa. Quando só houver código, caracterizar o comportamento implementado e sinalizar qualquer incerteza relevante.
- Usar Graphify como mapa estrutural para localizar código; confirmar os detalhes no backend. A ausência do Graphify não impede a leitura direta do código.
- Não inferir o universo da API apenas pelos testes existentes.
- Não usar equivalência informal para deixar de testar campos, partições ou endpoints distintos.
- Não transformar informação desconhecida em `não se aplica`. Manter `pendente` ou `bloqueada` até obter evidência.
- Não inferir deduplicação, idempotência, geração de identificador ou qualquer outro comportamento de serviço somente porque o router não contém uma regra contrária.
- Em autorização diferencial, comprovar que a identidade negativa é válida em um controle positivo e difere na permissão-alvo. Em escrita rejeitada, observar o possível efeito na identidade ou no escopo em que ele poderia ter ocorrido.
- Em ordenação, preparar pelo menos dois valores distintos que invertam a sequência entre ascendente e descendente; coleção unitária ou valores empatados não comprovam ordem.
- Não considerar robustez genérica como prova do comportamento funcional esperado.
- Exercitar a API por HTTP contra a aplicação configurada. Não gerar router harness, serviço em memória, repositório falso, pasta `doubles/` nem outra reconstrução do backend.
- Se a aplicação não puder ser iniciada ou alcançada, ainda implementar testes sustentados pelo código quando possível, registrar `não executado` ou `impedida pelo ambiente` e explicar o bloqueio. Não substituir a API indisponível por uma API falsa.
- Não acessar produção, não expor segredos e não alterar dados que o teste não criou ou não possa restaurar com segurança.
- Manter a expectativa correta quando o produto apresentar defeito. Não enfraquecer a assertion para obter verde.

## Concluir o trabalho

1. No fluxo integral de criação, ampliação ou revisão de cobertura, apresentar o inventário final com método, rota completa, handler, arquivo/linha e rotas dinâmicas não resolvidas.
2. Nesse fluxo integral, apresentar o checklist compacto endpoint × categoria × subcaso/alvo, incluindo fonte, oráculo, camada-alvo, camada exercitada e limites. Para cada item coberto, incluir spec e título exato do `it`; para itens não aplicáveis ou bloqueados, incluir a evidência concreta. A matriz é o planejamento humano; o relatório de cobertura por endpoint é gerado por `scripts/qa-cobertura.mjs` a partir das tags e da execução, mostrando declarada, exercitada, aprovada e lacuna, sem marcar nada como aprovado sem execução real. Em escopos grandes, persistir o Markdown no projeto consumidor somente quando houver autorização de escrita; caso contrário, apresentar o detalhamento no fechamento.
3. Confirmar que todo endpoint inventariado possui fluxo principal coberto ou bloqueio explícito.
4. Confirmar que todas as categorias e todos os subcasos aplicáveis possuem cenários com oráculos suficientes.
5. Confirmar persistência depois de escritas e ausência de efeito depois de rejeições, quando verificáveis.
6. Confirmar limpeza, restauração de estado e ausência de testes dependentes de ordem. Quando um recurso criado não puder ser removido — ausência de endpoint de exclusão ou de restauração segura —, avisar explicitamente no relatório final quais recursos, por quê, e em que a suíte se apoia no lugar (chave única por execução, reset de ambiente).
7. Confirmar que fluxos complexos usam AAA intencional e que títulos, ações e assertions sustentam cada vínculo da matriz.
8. Confirmar que imports estão resolvidos, requests passam pelo client compartilhado, rotas estão centralizadas, helpers executam cleanup real, não há exports ou aliases sem consumidor e módulos não misturam requests, factories e assertions.
9. Quando a arquitetura-base for usada, informar o comando e o resultado de `validar-suite-gerada.mjs` e o caminho do relatório de cobertura gerado por `qa-cobertura.mjs`.
10. Informar separadamente cobertura e execução: comandos, resultados, arquivos alterados, endpoints cobertos, camadas exercitadas, bloqueios e pendências.
11. Usar três conclusões cumulativas: **cobertura implementada completa** exige todos os alvos aplicáveis cobertos na camada-alvo e nenhum item pendente ou bloqueado; **cobertura exercitada completa** exige cobertura implementada completa e ação e oráculo de cada linha coberta alcançados; **suíte aprovada** exige cobertura exercitada completa e todas essas linhas aprovadas. Falha confirmada do produto pode deixar a linha exercitada, nunca aprovada; relatar o defeito sem enfraquecer a expectativa.
