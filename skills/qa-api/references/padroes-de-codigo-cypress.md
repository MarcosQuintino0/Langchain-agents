# Padrões de código Cypress

Usar esta referência ao criar ou revisar testes Cypress. O catálogo define **o que testar**;
esta referência define **como escrever** testes legíveis, rastreáveis e seguros. Preservar a
convenção existente do projeto quando ela não enfraquecer cobertura, oráculos ou isolamento.

## Sumário

- Princípios de leitura
- Hierarquia `describe`, `context` e `it`
- Títulos dos testes
- Rastreabilidade entre título, assertions e matriz
- Tags de rastreabilidade
- Data-driven e tags dinâmicas
- Documentação viva, AAA e comentários intencionais
- Fluxo Cypress: encadeamento plano e Arrange por helper
- Nomear o contrato para leitura em português
- Organização e helpers
- Massa, isolamento e cleanup
- Segurança e logs
- Antipadrões
- Asset de arquitetura
- Checklist final

## Princípios de leitura

- Manter visíveis no spec a condição relevante, a ação principal e a comprovação do resultado.
- Testar um comportamento principal por `it`; releitura para comprovar estado pertence ao oráculo.
- Preferir código direto a uma abstração usada uma única vez.
- Extrair repetição ou lógica difícil sem esconder o comportamento testado.
- Usar nomes de domínio, em vez de nomes genéricos como `data`, `result` ou `test1`.
- Nomear todo parâmetro de callback, inclusive capturas intermediárias, pelo domínio. Não usar uma
  letra (`r`, `e`, `x`) em `.then`: `resposta`, `consulta` ou `criacao` dizem o que a variável é.
  O validador estrutural recusa parâmetro de uma letra em `.then`.
- Não impor estrutura de pastas, cliente HTTP, schemas ou autenticação que conflitem com o projeto.
- Escrever descrições diagnósticas em todo `expect`, informando o comportamento que deveria ser
  observado e não apenas o nome técnico do campo.

## Hierarquia `describe`, `context` e `it`

| Elemento   | Responsabilidade                                        |
| ---------- | ------------------------------------------------------- |
| `describe` | Identificar o recurso ou a capacidade coberta pelo spec. |
| `context`  | Agrupar endpoint e, se necessário, comportamento.        |
| `it`       | Declarar um resultado observável sob uma condição.      |
| corpo      | Mostrar preparação relevante, ação principal e oráculo. |

No primeiro nível, preferir `context("<MÉTODO> <rota>")`. Quando o mesmo endpoint possuir vários
grupos, permitir um segundo `context` para validações, regras de negócio, segurança, paginação ou
outra categoria real. Não criar um `context` para cada teste, ultrapassar esses dois níveis nem
adicionar grupos que apenas repitam o título do pai.

```js
describe("API de solicitações", () => {
  context("POST /solicitacoes", () => {
    context("Validações de entrada", () => {
      it("deve rejeitar a criação quando projectId estiver ausente", () => {});
    });
  });
});
```

## Títulos dos testes

Usar preferencialmente uma destas formas:

```text
deve [resultado observável] ao [ação] [condição]
deve [resultado observável] quando [condição]
```

Regras:

- Começar com `deve` e escrever em português, salvo convenção explícita do projeto.
- Informar comportamento, condição e efeito funcional relevante; status isolado não é objetivo.
- Manter um único objetivo principal e um título único dentro do spec.
- Incluir o valor literal quando ele diferencia uma fronteira ou partição importante.
- Não incluir dados aleatórios, nome de construtor, helper, número do teste ou lista de assertions.
- Resolver títulos data-driven para textos completos e únicos.

```js
// Bons
it("deve criar a solicitação e persistir os dados ao enviar payload válido", () => {});
it("deve rejeitar o nome com 101 caracteres sem criar registro", () => {});
it("deve impedir alteração por outro proprietário sem modificar o registro", () => {});

// Ruins
it("deve funcionar", () => {});
it("teste 3 - POST", () => {});
it("deve retornar erro", () => {});
it("deve validar status, body, schema e banco", () => {});
```

## Rastreabilidade entre título, assertions e matriz

Comprovar explicitamente toda afirmação observável feita pelo título:

- `persistir` exige releitura e comparação com os dados esperados;
- `não criar` exige prova confiável de ausência;
- `não alterar` exige estado anterior e comparação posterior;
- `não remover` exige confirmar que o registro permanece;
- status, header, mensagem ou valor citado exige assertion exata.

Registrar na matriz de cobertura o caminho do spec e o título exato e resolvido do `it`. A linha da
matriz deve identificar endpoint, categoria, subcaso, fonte no backend, oráculo, camada-alvo,
camada exercitada, dependências reais alcançadas, limites e execução.
Não derivar categorias por regex ou palavras do `describe`, `context` ou título. O vínculo nasce do
alvo planejado e das assertions que realmente o comprovam; o agrupamento visual não é oráculo.
Cada `it` leva as tags obrigatórias `@endpoint` e `@cat` (seção seguinte) como índice de
rastreabilidade; elas alimentam o relatório de cobertura, mas não substituem a assertion — a prova
continua sendo o oráculo. Não depender de JSDoc extenso nem de comentários no código como
rastreabilidade. Se o comportamento não puder ser comprovado, ajustar o título e manter o subcaso
bloqueado ou pendente; não prometer no título o que o teste não demonstra.

## Tags de rastreabilidade

Todo `it` leva uma linha de tags logo acima dele, ligando o teste ao endpoint e à categoria do
catálogo. É o índice que o relatório de cobertura (`scripts/qa-cobertura.mjs`) usa para mostrar, por
endpoint, o que está coberto; o validador estrutural exige `@endpoint` e `@cat`.

```js
// @endpoint POST /service-requests  @cat CAT-04  @campo title  @alvo title-limite-superior
it("deve rejeitar title com 121 caracteres sem criar registro", () => {
  // ...
});
```

- `@endpoint` (obrigatória): método e rota completa como no inventário — `POST /service-requests`,
  `GET /service-requests/:id`.
- `@cat` (obrigatória): a categoria do catálogo, `CAT-01` a `CAT-12`. Uma por `it` — a categoria do
  alvo principal que o teste prova. Se um cenário provar alvos de categorias diferentes, preferir um
  `it` por alvo, em vez de acumular categorias numa única tag.
- `@campo` (obrigatória em `CAT-02`, `CAT-03` e `CAT-04`): o campo de entrada exercitado, com o mesmo
  nome do schema — `title`, `pk.id`. Aceita vários separados por vírgula quando o mesmo cenário
  comprova todos. É a **prova** da cobertura por campo: um gate estático não consegue deduzir do
  corpo do teste qual campo recebeu o valor inválido, então o carimbo é o que permite ao relatório
  responder "a `CAT-04` foi feita no campo `title`?".
- `@alvo` (opcional): um slug curto do subcaso (partição, regra), para diferenciar vários
  `it` do mesmo `@endpoint`/`@cat`/`@campo`.
- `@bug` (opcional): marca um `it` que está **vermelho por defeito confirmado do produto**, não por
  falha do teste. Exige a linha `// bug:` logo abaixo, dizendo o que o contrato exige e o que a API
  faz hoje (`QAAPI-035`):

```js
// @endpoint POST /service-requests  @cat CAT-02  @campo title  @bug
// bug: contrato exige 400 com mensagem de negócio; a API responde 500 com stack trace.
it("deve recusar criação sem title", () => { /* ... */ });
```

  A tag entra **só depois de executar e confirmar** — ver [analisar-execucao.md](analisar-execucao.md).
  Divergência apenas suspeita, sem execução que comprove, é `pendente` no manifesto e nunca `@bug` no
  spec: a leitura estática do backend não distingue "sem validação" de "validação numa camada que eu
  não abri".

  Ela existe porque, sem marcação, **vermelho esperado e regressão nova são indistinguíveis no
  código** — e uma suíte permanentemente vermelha deixa de ser lida. O relatório separa os dois, e
  avisa quando um `it` marcado `@bug` passa: ou o defeito foi corrigido (remova a tag), ou a
  assertion foi rebaixada ao comportamento defeituoso.

A tag é índice, não oráculo: ela declara o que o teste pretende cobrir; a assertion é que prova. O
relatório nunca marca algo como aprovado por causa da tag — só por execução real. Uma tag que não
corresponde à ação e às assertions do `it` é um defeito de rastreabilidade.

### Cobertura por campo (`@campo`)

O denominador dos campos vem do schema declarado em `schemaEntrada` no manifesto — não de uma lista
escrita à mão, que poderia omitir justamente o campo difícil. O gate cruza três listas: os campos do
schema, as tags `@campo` dos specs e as exceções por campo do manifesto. Campo que não aparece em
nenhuma das duas últimas é lacuna (`QAAPI-025`).

```js
// @endpoint POST /service-requests  @cat CAT-02  @campo title  @alvo omissao
it("deve rejeitar a criacao sem title sem vazar erro do banco", () => {});

// @endpoint POST /service-requests  @cat CAT-03  @campo priority  @alvo tipo-incompativel
it("deve rejeitar priority textual onde o contrato declara inteiro", () => {});
```

Nomes compostos seguem o caminho do schema (`pk.id`). Quando o sufixo identificar um único campo, o
gate aceita a forma curta (`@campo id` casa com `pk.id`).

## Data-driven e tags dinâmicas

**Regra de decisão:** mesma ação e mesmo oráculo, só muda o dado → loop `forEach` sobre lista
literal no próprio spec. Muda a semântica do que se prova → `it` explícito.

- **Sempre data-driven:** invariantes transversais idênticas a todos os endpoints (`CAT-08` de
  `transversais.cy.js`) e varreduras por campo de `CAT-02`, `CAT-03` e `CAT-04`. Escrever dezenas de
  `it` iguais à mão onde só o dado varia é cópia com variável trocada: infla o spec e esconde o caso
  divergente.
- **Nunca data-driven:** fluxos principais (`CAT-01`), regras de negócio e transições (`CAT-07`) e
  qualquer cenário com preparação ou comprovação próprias. Forçá-los numa tabela produz lógica com
  `if` por caso — o oráculo some do spec.

Dentro de um loop, título e tag interpolam a variável do caso, e o tooling resolve os dois
estaticamente, caso a caso — o relatório enxerga uma célula por execução real, igual à forma
expandida:

```js
[
  "GET /crm/recursos/all",
  "POST /crm/recursos/insert",
].forEach((endpoint) => {
  // @endpoint ${endpoint}  @cat CAT-08  @alvo sem-credencial
  it(`deve bloquear ${endpoint} sem credencial`, () => {
    invocarDoCatalogo(endpoint, { autenticado: false, failOnError: false }).then((resposta) => {
      RecursoAssert.semAutenticacao(resposta);
    });
  });
});
```

Condições que o resolvedor exige (e o gate reprova quando faltam, `QAAPI-034`):

- o array é **literal e vive no próprio spec** — array importado, `const` nomeada, `.filter(...)` ou
  spread não são legíveis estaticamente e invalidam o bloco;
- o título do `it` é template e resolve único por caso — é ele que casa com o `report.json`;
- a interpolação usa identificador simples ou acesso pontilhado (`${campo}`, `${caso.rota}`) — sem
  expressões: um ternário no título (`${vazio ? "nulo" : "vazio"}`) não resolve. Pôr o texto pronto
  como campo do caso resolve, e ainda deixa o título legível na lista.

**Valor de função dentro do caso invalida o bloco inteiro.** Um `{ descricao: "x", construir: () => …
}` faz o array deixar de ser lido como literal, e aí título e tag param de resolver juntos. O
sintoma engana: o gate aponta `QAAPI-034` na **tag**, quando a causa costuma estar no **título** ou
na função escondida na lista. Manter na lista só dado — texto, número, booleano, `null`, objeto e
array desses — e deixar a construção da massa para o corpo do `it`.

Em **qualquer** loop data-driven, cada caso declara a entrada que exercita, a expectativa própria e
texto suficiente para formar título único — vale tanto para varredura por campo quanto para
invariante transversal por endpoint.

Em varredura por campo, usar além disso `@campo ${campo}` por iteração, em vez de acumular todos os
campos numa única tag: cada caso deve provar exatamente o campo que exercitou.

```js
[
  { campo: "projectId", valor: null, esperado: "nulo" },
  { campo: "projectId", valor: "abc", esperado: "tipo inválido" },
].forEach(({ campo, valor, esperado }) => {
  // @endpoint POST /crm/recursos/insert  @cat CAT-03  @campo ${campo}
  it(`deve rejeitar ${campo} com ${esperado} sem criar registro`, () => {
    // executar e comprovar este caso específico
  });
});
```

O corpo do loop segue as mesmas regras de qualquer teste — AAA reconhecível, oráculo visível,
mensagem diagnóstica com o dado do caso. **Não juntar regras, campos ou oráculos diferentes apenas
para diminuir linhas**, e não criar DSL própria (`testarCrudPadrao(...)`) para "economizar" além
disso: abstração que esconde ação e oráculo custa mais em manutenção do que economiza em linhas.

Na matriz, referenciar o **título resolvido** de cada caso, nunca o template com `${...}`.

## Documentação viva, AAA e comentários intencionais

Iniciar cada arquivo `*.cy.js` com uma descrição curta antes dos imports. O cabeçalho deve orientar
o leitor sobre a API coberta: o recurso, a capacidade e o objetivo funcional, e quando útil uma
regra de contrato não óbvia (um estado terminal, uma trava, um efeito). Não transformar o cabeçalho
em catálogo de campos nem em lista de endpoints — os `context("<MÉTODO> <rota>")` já enumeram os
endpoints e não desatualizam. Essa posição é obrigatória quando a arquitetura-base e seu gate
estrutural forem usados.

```js
/**
 * Valida criação, consulta, atualização e exclusão de solicitações de serviço.
 * Os cenários exercitam a API integrada e confirmam o estado persistido.
 */
```

Não exigir JSDoc extenso, lista de endpoints, tags próprias ou cópia da matriz no código. O
cabeçalho deve continuar correto quando um teste for adicionado ao mesmo arquivo.

Tornar Arrange, Act e Assert reconhecíveis em todo teste. Usar comentários AAA quando houver
preparação de estado ou identidade, duas ou mais chamadas relevantes, releitura de persistência,
fluxo alternativo ou encadeamento cuja intenção não seja evidente.

Escrever uma frase curta depois do marcador, em vez de usar somente o rótulo:

```js
it("deve impedir alteração por outro proprietário sem modificar o registro", () => {
  // Arrange: cria o registro com o proprietário e preserva seu estado original.
  criarRegistro({ identidade: proprietario }).then(({ id, original }) => {
    const estadoAntes = {
      nome: original.nome,
      descricao: original.descricao,
    };
    registrarParaLimpeza(id);

    // Act: tenta alterar o registro usando uma identidade sem titularidade.
    atualizarRegistro({
      identidade: outroUsuario,
      id,
      body: { nome: "Alterado" },
    }).then((resposta) => {
      // Assert: comprova o bloqueio e relê com o proprietário para provar preservação.
      expect(
        resposta.status,
        "alteração por outro proprietário deve ser bloqueada",
      ).to.eq(contrato.statusSemPermissao);
      buscarRegistro({ identidade: proprietario, id }).then((consulta) => {
        expect(
          consulta.status,
          "proprietário deve conseguir reler o registro protegido",
        ).to.eq(contrato.statusConsulta);
        expect(consulta.body.id, "consulta deve retornar o mesmo registro").to.eq(id);
        expect(
          consulta.body.nome,
          "tentativa sem permissão não deve alterar o nome",
        ).to.eq(estadoAntes.nome);
        expect(
          consulta.body.descricao,
          "tentativa sem permissão não deve alterar a descrição",
        ).to.eq(estadoAntes.descricao);
      });
    });
  });
});
```

O `GET` de confirmação é parte do Assert, não uma segunda ação principal. Cleanup não substitui
essa confirmação. Em teste curto com uma request e validação direta, omitir marcadores AAA para
evitar ruído.

Usar comentários para explicar apenas informação não evidente:

- origem de limite, sentinela ou regra do produto;
- razão de uma ordem crítica, como registrar cleanup antes das assertions;
- comportamento de campo ignorado, derivado ou imutável;
- workaround, decisão de ambiente ou defeito conhecido.

Manter a fonte técnica exata da regra na matriz. No teste, explicar seu significado para o leitor.
Não comentar linhas óbvias como `// cria payload` sobre `criarPayload()` e não exigir JSDoc extenso.
Comentar função somente quando o nome e a assinatura não explicarem uma regra, ordem obrigatória,
efeito colateral ou decisão de segurança.

Mensagens de assertion devem permitir localizar a falha sem abrir o helper:

```js
expect(id, "criação deve retornar o ID da solicitação")
  .to.be.a("string")
  .and.not.be.empty;
```

Evitar descrições vagas como `"id persistido"`, `"status HTTP"` ou `"resposta válida"`.

## Fluxo Cypress: encadeamento plano e Arrange por helper

O Cypress enfileira comandos na ordem em que aparecem e espera cada um antes do próximo. Use isso a
favor da leitura: abrir `.then` apenas para **ler um valor** já resolvido — o corpo de uma resposta,
o id criado, a releitura —, nunca para **ordenar** dois comandos que o runner já sequencia. Aninhar
`.then` só para sequenciar produz a pirâmide de callbacks que empurra o código para a direita e
esconde o fluxo AAA que os comentários prometem.

- **Arrange por helper de setup.** Preparar massa com um helper que já cria e registra o cleanup, em
  vez de repetir `criar(...).then(... registrar ...)` e um `if (resposta.body?.id)` dentro do spec.
  Duas variantes cobrem os casos: uma devolve um recurso válido para agir em cima; a outra dispara a
  criação como sujeito do teste, devolvendo a resposta sem assertar para o próprio `it` ser o
  oráculo. Ambas registram o cleanup.
- **`.then` só para ler valor resolvido.** Um nível por valor consumido; não abrir callback para
  encadear comandos que o Cypress já ordena.
- **Assert é statement, não elo de cadeia.** Escrever `Assert.x(resposta)` como comando; o próximo
  comando é o próximo statement, não um `.then` pendurado no assert.
- **Sem `return` da cadeia de comandos Cypress.** O runner espera pela fila; devolver a cadeia é
  ruído e sugere, falsamente, que é preciso encadear. Devolver valor apenas de helpers que compõem
  dados para o chamador.
- **≤ 2 níveis de aninhamento no caso comum** (criar → agir → reler). Precisou de três ou mais,
  extrair a preparação para `helpers.js`.

Antes — pirâmide, `if` de cleanup inline e assert encadeado:

```js
return RegistroApi.criar(payload, { identidade }).then((resposta) => {
  const id = resposta.body?.id;
  if (typeof id === "string") registrarParaLimpeza(id);
  return RegistroAssert.criado(resposta).then(() =>
    buscarRegistro({ identidade, id }).then((consulta) => {
      expect(consulta.body.detalhe, "releitura confirma o default nulo").to.equal(null);
    }),
  );
});
```

Depois — Arrange por helper, comandos irmãos, um nível por valor lido:

```js
// Arrange: cria o registro (o helper registra o cleanup).
criarRegistroDeTeste({ payload, identidade }).then(({ resposta, id }) => {
  // Assert: resposta e releitura confirmam o default nulo.
  RegistroAssert.criado(resposta);
  buscarRegistro({ identidade, id }).then((consulta) => {
    expect(consulta.body.detalhe, "releitura confirma o default nulo").to.equal(null);
  });
});
```

## Nomear o contrato para leitura em português

Nomes de campo, status e códigos vêm do backend e não podem ser traduzidos: se a API devolve
`status: "CANCELLED"` ou o campo `cancellationReason`, o teste precisa usar exatamente esse texto,
senão passa a verificar algo que não existe. Para não deixar o QA preso ao inglês, dar significado
por constantes nomeadas em português, preservando o valor literal do contrato:

```js
const STATUS_CANCELADO = "CANCELLED"; // valor exato devolvido pelo backend

expect(resposta.body.status, "solicitação deve ir para cancelada").to.equal(STATUS_CANCELADO);
```

Traduzir apenas variáveis locais, helpers, factories, títulos e constantes de contrato. Manter as
chaves de payload e de resposta idênticas às do backend; não renomear o campo nem criar alias que
divirja do que a API realmente envia.

## Organização e helpers

Ler [organizar-codigo.md](organizar-codigo.md) antes de definir a estrutura. Preservar um padrão
coerente do consumidor; quando ele não existir, adotar a arquitetura de
`assets/cypress-api-base/` em vez de inventar módulos diferentes durante a implementação.

- Centralizar `cy.request` no client compartilhado e expor operações do recurso por `_support/api.js`.
- Manter construção de entrada em `factories.js`; criar funções nomeadas para payload válido,
  ausência, nulidade, tipos, fronteiras e arquivos quando essas partições forem aplicáveis.
- Criar `helpers.js` quando houver massa criada pela API, identidade específica, setup, cleanup,
  restauração ou preparação repetida.
- Criar `asserts.js` para invariantes e blocos repetidos; assertions específicas de um único cenário
  permanecem inline.
- Não usar `expect`, `.should()` ou helper de assertion em `api.js`, `factories.js` ou `helpers.js`;
  guards de setup e cleanup falham com `throw` e não contam como oráculo funcional.
- Factories constroem somente entradas. Entidades persistidas devem nascer de requests reais.
- Não criar `contrato.js` nem `perfis.js` por padrão.
- Fazer helper de request retornar a chain ou resposta real usada pelo teste.
- Não executar request dentro de helper de assertion.
- Não misturar request, assertion funcional e cleanup em um helper opaco.
- Preferir objeto nomeado quando um helper receber três ou mais valores.
- Manter rotas, credenciais, status e mensagens contratuais centralizados quando houver repetição.
- Usar constantes nomeadas para limites e sentinelas, documentando a regra de origem.
- Não criar agregador como `criarEAtualizar` por padrão. Criá-lo apenas para preparação realmente
  repetida e profunda, sem esconder a releitura nem o oráculo.
- Fornecer um helper de setup que cria e já registra o cleanup do recurso, como Arrange canônico.
  Oferecer duas variantes quando útil: uma que devolve um recurso válido para agir em cima e outra
  que dispara a criação como sujeito do teste, devolvendo a resposta sem assertar. Não repetir
  criação e registro de cleanup inline em cada spec.

Helpers escondem detalhes técnicos, não o comportamento. O spec precisa continuar mostrando a
operação principal, a consulta usada como prova e a assertion específica do cenário. Se entender
um teste exigir seguir uma cadeia de helpers opacos, reduzir a abstração.

## Massa, isolamento e cleanup

- Fazer cada `it` executar sozinho e não depender da ordem ou do resultado de outro teste.
- Gerar dados únicos por execução ou obter um valor livre de forma determinística.
- Não compartilhar IDs por `Cypress.env`, variável global mutável ou efeito de teste anterior. Id de registro preexistente vira constante na factory com comentário de procedência, ou `fixtures/massas/<recurso>.json`; o gate reprova `Cypress.env` em `factories.js` (`QAAPI-030`).
- Registrar recurso criado para cleanup antes de qualquer assertion que possa interromper o fluxo.
- Executar cleanup em `afterEach` ou mecanismo equivalente, inclusive após falha normal do teste. Se uma interrupção ou refresh puder impedir o hook e afetar o próximo teste, reconciliar ou resetar a massa antes desse próximo teste.
- Restaurar configuração global ao valor anterior em vez de apenas apagá-la.
- Preparar identidades e estados explicitamente para o cenário.
- Em operação rejeitada, registrar também criação indevida caso o backend devolva um identificador.

## Segurança e logs

- Bloquear execução mutável contra produção e confirmar o ambiente antes da suíte.
- Obter credenciais por configuração segura; nunca gravá-las em spec, fixture ou relatório.
- Evitar logs de request quando puderem expor tokens, cookies, senhas ou dados sensíveis.
- Mascarar `Authorization`, `Cookie`, `password`, `accessToken`, `refreshToken` e equivalentes.
- Não usar `cy.log(JSON.stringify(response))` nem imprimir headers ou payloads sem sanitização.
- Usar `failOnStatusCode: false` apenas quando o teste fizer assertions explícitas sobre o erro.
- Usar identidades distintas para autorização e isolamento; não simular perfis inexistentes.

## Antipadrões

Não aceitar:

- `it.only`, `describe.only`, `context.only`, `.skip`, teste vazio ou comentado;
- `cy.wait` com tempo fixo para sincronizar estado;
- assertion apenas de `status < 500`, `body existe` ou `success === true`;
- substring genérica como único oráculo de erro;
- título que promete persistência ou preservação sem releitura;
- teste negativo que não prova ausência de efeito quando existe leitura segura;
- duas ações principais independentes no mesmo `it`;
- helper que esconde a request e todas as assertions;
- pirâmide de `.then` aninhado apenas para sequenciar comandos que o Cypress já ordena;
- parâmetro de callback de uma letra em `.then` (`.then((r) => ...)`), que esconde o que a variável representa;
- criação e registro de cleanup repetidos inline no spec em vez de um helper de setup;
- router harness, serviço em memória, repositório falso ou outra reconstrução da API;
- rota, status, envelope, autenticação ou paginação inventados;
- adequar a expectativa ao defeito do backend apenas para deixar a suíte verde.

## Asset de arquitetura

`assets/cypress-api-base/` contém um mini-projeto executável com imports resolvidos: `package.json`,
Cypress, ESLint, Prettier, client, rotas, autenticação, asserts base, AJV, `_support/api.js`,
`factories.js`, `helpers.js`, `asserts.js` e specs de CRUD, validações, segurança e arquivos.

Usar essa base quando o projeto não possuir padrão equivalente. Ela define responsabilidades e
fluxo de dependências, não o contrato da API alvo. Antes de copiar:

- confirmar no backend rota, transporte, autenticação, status, envelope, campos e regras;
- substituir todos os valores ilustrativos do recurso;
- remover specs e módulos não aplicáveis;
- adaptar upload raw para multipart ou outro transporte em `_support/api.js`;
- criar schemas em `fixtures/schemas/<recurso>/` somente a partir de contrato confirmado;
- combinar AJV com assertions de valores, regras e persistência;
- manter os imports resolvidos e executar os specs resultantes.

Não copiar a árvore inteira por obrigação nem deixar `/recursos`, campos, perfis ou mensagens do
exemplo no consumidor. Não usar novamente imports fictícios que transfiram a arquitetura para um
arquivo inexistente.

## Checklist final

- Todo título descreve um comportamento e é comprovado pelas assertions.
- Todo spec possui cabeçalho curto e todo `expect` possui mensagem diagnóstica.
- AAA está legível e comentários aparecem apenas quando agregam intenção.
- Encadeamento plano: `.then` só para ler valor, Arrange por helper de setup, sem `return` da cadeia Cypress e ≤2 níveis de aninhamento no caso comum.
- Nenhum parâmetro de callback de uma letra; capturas intermediárias usam nome de domínio.
- Ação principal e oráculo continuam visíveis no spec.
- Helpers retornam respostas reais, cleanup é efetivo e responsabilidades não se misturam.
- `api.js`, `factories.js` e `helpers.js` não contêm assertions; `asserts.js` não faz requests.
- Na arquitetura-base, não há specs por operação e o validador estrutural foi aprovado.
- Imports relativos existem e exports usados pelos specs são compatíveis.
- `cy.request` está centralizado; `api.js`/`factories.js` não têm assertions e `asserts.js` não faz requests.
- Cada caso data-driven possui título único e expectativa própria.
- Massa é única, testes são independentes e cleanup sobrevive a falhas.
- Segredos não aparecem no código, runner ou artefatos.
- Não há testes ignorados, esperas fixas ou assertions superficiais.
- Não há router harness, serviço em memória, pasta `doubles/` ou entidade persistida artificial.
- Matriz referencia arquivo e título exato de cada teste coberto.
- Specs alterados foram formatados, executados e tiveram o resultado registrado.
