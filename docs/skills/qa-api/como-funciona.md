# Como funciona

## Fluxo

```mermaid
flowchart LR
    B[Backend local] --> I[Inventário de endpoints]
    G[Graphify] --> I
    I --> C[Catálogo por endpoint]
    C --> O[Oráculos]
    O --> P[Padrões Cypress]
    P --> T[Testes Cypress]
    T --> V[Gate estrutural]
    V --> E[Execução]
    E --> R[Revisão final]
```

### 1. Descoberta

A IA localiza controllers, routers e registros HTTP, resolve prefixos e monta uma lista de método, rota, handler e arquivo/linha. Depois segue cada handler até validators, guards, serviços e persistência.

Graphify reduz a área de leitura, mas não substitui o código. Se o mapa estiver indisponível, a IA continua pela leitura direta do backend.

### 2. Catálogo

O catálogo possui 12 áreas:

1. fluxo principal e resposta;
2. ausência, nulidade e campos opcionais;
3. tipos, formatos e valores permitidos;
4. limites;
5. entrada e transporte inválidos;
6. recurso ou relacionamento inexistente;
7. regras de negócio e transições;
8. autenticação, autorização e isolamento;
9. campos controlados pelo servidor;
10. listagem, filtros, ordenação e paginação;
11. repetição, idempotência e concorrência funcional;
12. upload e download.

Cada área é avaliada para cada endpoint. Uma categoria só recebe “não se aplica” quando as fontes provam a ausência da capacidade.

Quando vários recursos herdam os mesmos endpoints de um controller abstrato do backend, as
categorias 2 e 4 provariam o mesmo código em cada recurso. A skill evita essa duplicação com o
registro de campeões descrito em [Handlers compartilhados](handlers-compartilhados.md): um recurso
prova o handler a fundo e os demais herdam essa prova, mantendo por entidade apenas o que é próprio
delas.

### 3. Oráculos

A skill usa quatro formas de comprovação:

- resultado confirmado: status, headers, estrutura, tipos e valores;
- estado determinístico: reconsulta para provar criação, alteração, preservação ou ausência;
- segurança configurada: identidade, permissão, ownership e tenant;
- robustez segura: ausência de 5xx, vazamento e corrupção.

Robustez segura é complementar e não encerra uma expectativa funcional desconhecida.

Para respostas JSON com contrato confirmado, AJV ou o validador equivalente já adotado valida
estrutura, tipos, campos e formatos. Depois, assertions específicas comprovam valores, regras de
negócio e persistência.

Antes de implementar cada cenário, a IA registra fonte, defeito detectável, prova da resposta,
prova do estado e identidades da ação e da verificação. Comportamento de serviço sem fonte fica
`pendente` enquanto houver investigação segura e `bloqueada` quando a fonte necessária estiver
objetivamente indisponível; nunca é inferido pela ausência de regra no router.

### 4. Padrões de código

Os testes usam títulos que descrevem comportamento, condição e resultado, deixam preparação, ação e validação identificáveis e mantêm rastreabilidade entre matriz, spec e título exato do `it`. Cada spec possui um cabeçalho curto, todo `expect` tem mensagem diagnóstica e comentários AAA são usados em fluxos complexos, não como ruído em testes curtos.

Quando o projeto não possui padrão equivalente, `assets/cypress-api-base/` oferece um mini-projeto
executável com Cypress, ESLint, Prettier, client HTTP, rotas, factories, helpers, assertions, AJV e
os specs-base aplicáveis. Recurso CRUD protegido exige `crud.cy.js`, `validacoes.cy.js` e
`seguranca.cy.js`; a IA não cria specs separados por operação. Depois da formatação e do lint, o
script `scripts/validar-suite-gerada.mjs` verifica layout, imports, responsabilidades, antipadrões e
código sem consumidor dentro da subárvore do recurso.

### 5. Implementação e revisão

Os testes seguem as convenções do consumidor, usam massa isolada, não dependem de ordem e limpam somente dados próprios. Estado é preparado pela própria API; a skill não gera router harness, serviços em memória ou outro backend falso. Ao final, a IA revisa novamente endpoint por endpoint e categoria por categoria.

## Componentes da skill

- `SKILL.md`: fluxo e invariantes.
- `references/catalogo-de-testes.md`: cenários obrigatórios.
- `references/validar-respostas.md`: oráculos.
- `references/descobrir-backend.md`: inventário e leitura do código.
- `references/padroes-de-codigo-cypress.md`: títulos, AAA, helpers e rastreabilidade.
- `references/organizar-codigo.md`: arquitetura padrão e responsabilidade de cada módulo.
- `assets/cypress-api-base/`: scaffold opcional, coerente e adaptável para projetos sem padrão equivalente.
- `scripts/validar-suite-gerada.mjs`: gate estrutural para suítes baseadas no scaffold.
- `scripts/cobertura/handlers.mjs`: registro de handlers compartilhados e reconciliação de profundidade (`QAAPI-032`).
- demais referências: preparo, implementação, organização, segurança, revisão e análise de execução.
- `scripts/qa-reindex.mjs`: integração opcional com o estado Graphify.
