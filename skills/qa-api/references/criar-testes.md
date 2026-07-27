# Criar testes

Usar esta referência depois de concluir o inventário do backend e aplicar o catálogo. Antes de implementar, ler também [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md).

## Sumário

- Planejar antes de codificar
- Montar a matriz compacta
- Liberar cada cenário
- Implementar
- Comprovar o comportamento
- Executar

## Planejar antes de codificar

1. Listar todos os endpoints do escopo.
2. Para cada endpoint, decompor as categorias em subcasos ou alvos verificáveis e registrar campo, partição, regra, estado, relacionamento, perfil, filtro ou capacidade, além da fonte e do oráculo necessário.
3. Preparar dados, identidades, estados e cleanup antes da primeira mutação.
4. Resolver dependências entre operações sem criar dependência entre testes.
5. Separar expectativa confirmada de hipótese ou comportamento apenas observado.

## Montar a matriz compacta

Criar um bloco por endpoint. Registrar uma vez no cabeçalho os dados comuns e, abaixo, listar as
categorias e expandir somente os campos, partições, regras, estados, perfis, filtros ou capacidades
aplicáveis.

```markdown
### `<MÉTODO> <rota>`

- Handler e fonte: `<símbolo>` — `<arquivo:linha>`
- Camada-alvo: `API integrada`
- Camada exercitada e limites: `<resultado comum ou —>`
- Execução: `<resultado comum>`

- `CAT-01 — Fluxo principal e resposta`
  - `[coberta] <alvo>` — esperado: `<resultado>`; oráculo: `<resposta + estado>`;
    teste: `<spec > título exato e resolvido do `it`>`
- `CAT-02 — Ausência, nulidade e campos opcionais`
  - `[bloqueada] <alvo>` — `<impedimento e fonte necessária>`
- `CAT-12 — Upload e download`
  - `[não se aplica]` — `<evidência concreta>`
```

Não repetir endpoint, handler, camada ou execução em cada subcaso quando forem comuns ao bloco.
Compactar significa herdar esses dados do cabeçalho, nunca esconder subcasos aplicáveis. Registrar
uma única justificativa por categoria integralmente não aplicável.

A matriz é o planejamento humano da cobertura e vive na conversa — no fechamento da resposta —,
não como arquivo no projeto consumidor. Além dela, a cobertura é rastreada por
tags nos testes (`@endpoint` e `@cat`, ver [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md))
e por um manifesto do esperado (`_support/cobertura.json`), que alimentam o relatório gerado por
`scripts/qa-cobertura.mjs`. Esse gerador mostra o que os testes **declaram** cobrir e o que a
**execução** comprovou: uma célula só fica aprovada com execução real, nunca por causa da tag. Ele
não julga a força do oráculo — essa revisão continua obrigatória e não é substituída pelo relatório.
Não classificar cobertura pelo texto do título: o vínculo nasce da tag explícita e da assertion que
realmente prova o alvo.

Escrever o manifesto **antes** dos specs, derivado do backend: é o gabarito da cobertura. Para cada
endpoint, contabilizar as 12 categorias — cada uma em `cats` (será testada) ou em `naoAplica` com uma
justificativa real.

**Decidir a profundidade antes de escrever o gabarito.** A descoberta do backend já mostra se o
controller herda os endpoints de um handler genérico (ex.: `extends ServiceControllerAbstract`) —
essa observação não custa leitura extra. Quando herdar:

1. Ler o registro versionado `.agents/config/qa-api/handlers.json` na raiz do projeto consumidor
   (arquivo pequeno; nunca varrer a suíte procurando quem já cobriu o quê).
2. Handler **sem campeão registrado** → este recurso é o campeão: declarar no manifesto
   `"handlerCompartilhado": "<NomeDoHandler>"` com `"profundidade": "completa"` e criar ou
   atualizar o registro com `cobertoPor` (este recurso) e `provaEm` (o diretório dele).
3. Handler **com campeão registrado**, e este recurso herda **sem reimplementar a validação** →
   declarar `"handlerCompartilhado"`, `"profundidade": "contrato"` e `"handlerCobertoPor"` igual ao
   campeão do registro. Só `CAT-03` continua por campo; ausência, nulidade e limites são herdados
   da prova do campeão.
4. Recurso com **validação própria** em qualquer campo de entrada — sobrescrita do método,
   validador dedicado, middleware ou decorator só dele → `"profundidade": "completa"`, mesmo que o
   handler já tenha campeão. O código executado deixou de ser o provado, então não há prova a
   herdar. **A profundidade é do recurso, não do campo:** declarar `contrato` e tentar provar um
   campo "por fora" não funciona — a reconciliação dispensa `CAT-02` e `CAT-04` em todos os campos
   do recurso, e o teste extra não aparece como cobertura. Na dúvida, `completa`.

O registro tem o formato `{ "handlers": { "<NomeDoHandler>": { "cobertoPor": "<recurso>",
"provaEm": "cypress/e2e/apis/<recurso>" } } }`. Ele é fonte de verdade versionada e revisável em
PR — por isso mora em `.agents/config/`, nunca em `.agents/state/` (que é derivado e ignorado pelo
git). O gate confronta manifesto e registro (`QAAPI-032`) e reprova redução sem campeão, campeão
sem registro e prova completa duplicada. O gate `node <skill>/scripts/validar-suite-gerada.mjs <recurso> --so-manifesto`
exige essa contabilidade completa (QAAPI-021) e rejeita justificativa genérica (QAAPI-022). Escrever o gabarito primeiro é o
que torna a **lacuna** confiável: ela passa a medir "planejei e não entreguei", em vez de um gabarito
ajustado aos testes depois. O relatório final ainda acende alertas de integridade se o manifesto for
alterado depois dos specs, se a execução estiver desatualizada ou se houver títulos de `it` repetidos.

Estados de cobertura permitidos: `pendente`, `coberta`, `bloqueada` e `não se aplica`. Não combinar
estados. Para esta skill, a camada-alvo é a API integrada por HTTP. `API integrada` significa que o Cypress envia HTTP à aplicação
configurada e percorre roteamento, middlewares, validação, serviços e persistência reais disponíveis.

- Todo alvo aplicável começa `pendente`.
- Marcar `coberta` somente quando existir teste ativo que execute a ação correta, consuma a resposta
  real e possua oráculo suficiente para aquele alvo.
- Referenciar o título final do runner. Em data-driven, registrar cada título resolvido.
- Não inferir cobertura por palavra no agrupamento ou título.
- Um teste só pode fechar vários alvos quando uma prova distinta e identificável sustentar cada
  vínculo. Não repetir a mesma referência apenas para aumentar a contagem.
- Registrar cobertura e execução separadamente. Teste escrito mas não executado não foi exercitado.
- Reservar `bloqueada` para fonte ou dependência objetivamente indisponível que impede definir ou
  implementar o alvo. Impedimento somente de execução pertence à execução.
- Usar `aprovado` somente a partir da execução real da versão atual. `falhou por produto` preserva a
  expectativa; `falhou por teste`, `inconclusiva`, `não executado` e `impedida pelo ambiente` não
  permitem declarar o alvo exercitado.
- `falhou por produto` significa que ação e oráculo daquela linha foram alcançados e que o resultado
  real divergiu da expectativa sustentada pela fonte. Marcar cenários dependentes posteriores como
  `inconclusiva`, sem atribuir a eles o mesmo defeito automaticamente.
- Se a aplicação não puder ser iniciada, não criar uma API falsa. Manter a execução como `não executado`
  ou `impedida pelo ambiente` e registrar os limites.
- Justificar `não se aplica` pela fonte e `bloqueada` pelo impedimento concreto.

## Liberar cada cenário

Antes de criar o `it`, preencher o gate semântico de
[validar-respostas.md](validar-respostas.md). Somente implementar expectativas sustentadas pelas
fontes. Ação, resposta, estado e identidades necessárias precisam estar definidos; desconhecimento
não pode ser convertido em assertion.

## Implementar

- Definir a estrutura com [organizar-codigo.md](organizar-codigo.md) antes de criar muitos specs e seguir as invariantes de [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md).
- Sem padrão coerente do consumidor, criar uma única vez os specs-base aplicáveis. Exigir
  `crud.cy.js`, `validacoes.cy.js` e `seguranca.cy.js` em recurso CRUD protegido; documentar toda
  omissão e ajustar `--specs-base` no gate. Não criar specs por operação como `criacao.cy.js`,
  `listagem.cy.js`, `consultas.cy.js`, `atualizacao.cy.js`, `atribuicao.cy.js`,
  `respostas.cy.js` ou `cancelamento.cy.js`.
- Manter validações negativas e segurança de endpoints de capacidade nos specs-base; deixar no
  arquivo de capacidade o fluxo positivo e suas invariantes próprias.
- Aplicar a regra de decisão data-driven de
  [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md): mesma ação e mesmo oráculo com dado
  variando → loop sobre lista literal com título e tag template (`@campo ${campo}` por iteração);
  semântica própria (`CAT-01`, `CAT-07`) → `it` explícito. Invariantes transversais são sempre
  data-driven.
- Usar `failOnStatusCode: false` somente quando o teste validar explicitamente o resultado.
- Quando o projeto não possuir padrão equivalente, adaptar somente os módulos aplicáveis de `assets/cypress-api-base/`. Não copiar a árvore inteira por obrigação.
- Criar `_support/api.js` sempre que a arquitetura-base for usada.
- Criar `helpers.js` quando houver massa, identidade específica, setup, cleanup, restauração ou preparação repetida. Não esconder a ação principal nem o oráculo funcional.
- Criar `factories.js` quando houver corpos de requisição, partições, limites ou dados únicos. Ele representa somente entradas enviadas pelo cliente; nunca fabricar entidades já persistidas.
- Criar `asserts.js` somente para invariantes ou blocos de validação repetidos. Manter no spec a assertion específica de um único cenário.
- Manter constantes contratuais privadas em `asserts.js` quando sustentarem seus oráculos; não criar `contrato.js` como depósito genérico.
- Preparar estado chamando a própria API. Não usar factories para simular persistência e não criar `perfis.js`, `router-harness.js`, `services.js`, pasta `doubles/` ou equivalentes.
- Não copiar a árvore inteira nem manter rota, campo, status, mensagem, perfil ou transporte ilustrativo que a API não possui.

## Comprovar o comportamento

- Aplicar [validar-respostas.md](validar-respostas.md) a todos os cenários.
- Reconsultar estado depois de escrita quando houver leitura segura.
- Reconsultar estado depois de tentativa rejeitada quando ela puder produzir efeito.
- Validar conteúdo funcional de listas, filtros, arquivos e transições, não apenas forma ou status.
- Manter o teste vermelho quando ele revelar um defeito confirmado; relatar o defeito sem enfraquecer a expectativa.

## Executar

1. Quando a arquitetura-base for usada, executar
   `node <skill>/scripts/validar-suite-gerada.mjs <diretorio-do-recurso>` e corrigir todos os erros.
2. Confirmar novamente o ambiente antes de requests mutáveis.
3. Executar primeiro o menor comando que cobre os arquivos alterados.
4. Corrigir falha de código do teste, massa ou configuração quando houver evidência.
5. Não adaptar a expectativa ao comportamento incorreto apenas para obter verde.
6. Executar a suíte mais ampla quando for segura e proporcional ao escopo.
7. Informar exatamente o que não pôde ser executado e por quê.
8. Atualizar a coluna de execução sem transformar falha, impedimento ou teste não executado em execução aprovada.
9. Gerar o relatório de cobertura com `scripts/qa-cobertura.mjs` a partir das tags, do manifesto `_support/cobertura.json` e, quando houver, do `report.json` da execução. Comando: `node <skill>/scripts/qa-cobertura.mjs cypress/e2e/apis --report cypress/logs/report.json` (o `--report` é opcional; sem ele, nada aparece como aprovado). Por padrão o HTML vai para a pasta de estado não versionada `.agents/state/qa-api/cobertura/apis/<recurso>/cobertura.html` — não commitar; usar `--out` para escolher outro caminho. O relatório mostra declarada, aprovada, falhou e lacuna; ele não decide a força do oráculo nem marca algo como aprovado sem execução real.
10. Apresentar inventário e matriz detalhada **na resposta de fechamento**, sempre — independentemente do tamanho do escopo — e gerar o relatório HTML de cobertura, informando o caminho e todos os bloqueios ou pendências. **Não criar `inventario.md`, `matriz-cobertura.md` nem equivalente no projeto consumidor**, exceto quando o usuário pedir explicitamente aquele arquivo. O registro durável da cobertura já tem três pernas melhores: `_support/cobertura.json` (gabarito canônico, validado por gate), as tags nos specs (a prova) e o relatório HTML (a visão). Uma quarta cópia em Markdown duplica as três, custa tokens para escrever e reler, e — pior — apodrece em silêncio: nenhum alerta de integridade cobre esses arquivos, então eles seguem parecendo autoridade depois que o backend muda. A evidência de arquivo/linha que o inventário carrega é sempre re-derivável pelo Graphify e pela leitura do backend, que o fluxo exige confirmar de qualquer forma (`QAAPI-035`).
