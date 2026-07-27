# Handlers compartilhados e profundidade

## O problema

Muitos backends expõem dezenas de recursos que **não têm código próprio de endpoint**: todos herdam
os mesmos métodos de um controller abstrato. No CRM, oito controllers concretos herdam de
`ServiceControllerAbstract`, e cada um ganha os mesmos 17 endpoints (`all`, `findById`, `insert`,
`update`, `remove`, `generateCsv`, …).

Quando a IA gera testes para o quarto recurso desse grupo, o teste *"criar sem o campo obrigatório"*
executa exatamente a mesma linha de Java que os três recursos anteriores já executaram. A suíte
cresce, o tempo de CI cresce, a revisão cresce — e a informação nova é zero.

!!! danger "Como isso aparece na prática"
    No CRM, 70 testes (`it`) espalhados por cinco recursos provam comportamento que 43 testes de um
    único recurso já provavam. Se o handler quebrar, os 70 falham juntos e 69 deles não dizem nada
    que o primeiro já não tenha dito.

## A ideia em uma frase

**Um recurso prova o handler a fundo; os outros herdam essa prova e testam só o que é próprio deles.**

O recurso que faz a prova completa é o **campeão** do handler. Quem registra essa decisão é o
arquivo versionado `.agents/config/qa-api/handlers.json`, no projeto consumidor.

```mermaid
flowchart TD
    H["ServiceControllerAbstract<br/>(17 endpoints herdados)"]
    H --> C["category — CAMPEÃO<br/>profundidade: completa<br/>CAT-02 + CAT-03 + CAT-04 campo a campo"]
    H --> R["reason<br/>profundidade: contrato"]
    H --> S["sub-reason<br/>profundidade: contrato"]
    H --> O["channel, sentiment, category-reason<br/>profundidade: contrato"]
    C -. "prova herdada por" .-> R
    C -. "prova herdada por" .-> S
    C -. "prova herdada por" .-> O
```

## Por que o arquivo mora em `.agents/config/`

A skill usa duas pastas com significados opostos, e o registro precisa da versionada:

| Pasta | Natureza | Git |
| --- | --- | --- |
| `.agents/context/` | conhecimento em prosa que a IA lê | versionada |
| `.agents/config/` | **decisões estruturadas que os scripts leem** | versionada |
| `.agents/state/` | derivados regeneráveis (grafo do Graphify, relatórios HTML) | ignorada |

O registro é **fonte de verdade**, não derivado: se ele sumir, a próxima geração de testes toma a
decisão errada e reintroduz a duplicação. Por isso ele é versionado e revisado em *merge request*,
como qualquer código.

## Formato do registro

```json title=".agents/config/qa-api/handlers.json"
{
  "handlers": {
    "ServiceControllerAbstract": {
      "cobertoPor": "category",
      "provaEm": "cypress/e2e/apis/category",
      "observacao": "Handler generico do artefato externo service-core. Herdam dele CategoryController, CategoryReasonController, ChannelController, ReasonController, SentimentController, SentimentTypeController, SubReasonController e SubReasonPriorityController.",
      "evidenciaDoCampeao": "category/validacoes.cy.js concentra 43 testes campo a campo de CAT-02/CAT-03/CAT-04 sobre 8 endpoints herdados e 10 campos."
    }
  }
}
```

| Chave | Obrigatória | O que é |
| --- | --- | --- |
| `cobertoPor` | sim | nome do recurso campeão, igual ao campo `recurso` do manifesto dele |
| `provaEm` | sim | diretório do campeão, relativo à raiz do projeto — o gate confere que existe |
| qualquer outra | não | campos livres de documentação (`observacao`, `evidenciaDoCampeao`, …) |

!!! tip "Use os campos livres"
    `observacao` e `evidenciaDoCampeao` não afetam a validação, mas são o que faz um revisor
    entender a escolha seis meses depois. Registre quais controllers herdam do handler e os números
    que sustentaram a escolha do campeão.

## O que cada manifesto declara

O registro sozinho é inerte: quem o aciona é o `_support/cobertura.json` de cada recurso.

=== "Campeão"

    ```json title="cypress/e2e/apis/category/_support/cobertura.json"
    {
      "recurso": "category",
      "handlerCompartilhado": "ServiceControllerAbstract",
      "profundidade": "completa",
      "endpoints": [ "..." ]
    }
    ```

    Prova tudo campo a campo. É a referência dos outros.

=== "Herdeiro"

    ```json title="cypress/e2e/apis/reason/_support/cobertura.json"
    {
      "recurso": "reason",
      "handlerCompartilhado": "ServiceControllerAbstract",
      "profundidade": "contrato",
      "handlerCobertoPor": "category",
      "endpoints": [ "..." ]
    }
    ```

    Só `CAT-03` continua exigida campo a campo. `handlerCobertoPor` precisa bater com o
    `cobertoPor` do registro.

=== "Recurso independente"

    ```json title="cypress/e2e/apis/protocolador/_support/cobertura.json"
    {
      "recurso": "protocolador",
      "endpoints": [ "..." ]
    }
    ```

    Não declara nada. O mecanismo é inerte para ele — profundidade completa por padrão.

## O que muda na cobertura exigida

| Prova por campo | `completa` (campeão) | `contrato` (herdeiro) |
| --- | --- | --- |
| `CAT-02` — campo ausente / nulo | exigida por campo | **herdada do campeão** |
| `CAT-03` — tipo incompatível | exigida por campo | **continua exigida por campo** |
| `CAT-04` — limites e magnitude extrema | exigida por campo | **herdada do campeão** |

!!! question "Por que só a `CAT-03` sobrevive?"
    Porque o **tipo é a única coisa que muda entre entidades** — é o schema delas. O teste de tipo
    errado no campo `description` do sub-motivo prova duas coisas que o campeão não consegue provar:
    que aquele campo existe naquela entidade e que está ligado à coluna certa. Já *"o que a API faz
    quando falta um campo obrigatório"* é comportamento do handler genérico, idêntico para todos.

### O que nunca é reduzido

Mesmo em `contrato`, continuam exigidos por recurso, porque descrevem a entidade e não o handler:

- **`CAT-01`** — fluxo principal (prova que os dados persistem na tabela certa);
- **`CAT-06`** — relacionamentos (o vínculo sub-motivo → motivo só existe no sub-motivo);
- **`CAT-07`** — regras de negócio próprias;
- **`CAT-08`** — autenticação, autorização e os transversais de segurança por rota;
- **schemas de resposta** de cada entidade.

!!! warning "A exceção que impede o tiro no pé"
    `contrato` só vale se o recurso realmente passa pelo código do pai. Se ele tem **validação
    própria** em qualquer campo de entrada — método sobrescrito, validador dedicado, middleware ou
    decorator só dele —, o código exercido deixou de ser o do campeão e não há prova a herdar: o
    recurso inteiro volta a `completa`.

    A regra prática: herdou sem reimplementar → `contrato`; reimplementou qualquer coisa →
    `completa`.

!!! danger "A profundidade é do recurso, nunca do campo"
    Não existe forma de declarar um campo `completa` dentro de um recurso `contrato`. A
    reconciliação recebe **uma** profundidade por recurso e a aplica a todos os campos; as exceções
    por campo (`naoAplica`, `pendente`, `bloqueada`) só **fecham** categorias, nunca reabrem.

    Consequência prática: num recurso `contrato`, escrever testes de `CAT-02`/`CAT-04` para um campo
    específico **não aparece como cobertura** — as células continuam `dispensada`. O trabalho é
    feito e some do relatório. Se um campo precisa dessa prova, o recurso precisa ser `completa`.

## Quando a IA lê isso

O ponto que mais gera dúvida: a IA **não varre a suíte** procurando quem já testou cada campo — isso
seria lento e caro. Ela lê um arquivo pequeno, na etapa em que já está lendo o backend de qualquer
forma.

```mermaid
flowchart TD
    A["Prompt: 'faça testes para a API X<br/>usando a skill qa-api'"] --> B[Descoberta no backend<br/>Graphify + leitura do controller]
    B --> C{"O controller herda de<br/>um handler genérico?<br/>(extends ...)"}
    C -- não --> D[Profundidade completa<br/>o registro não se aplica]
    C -- sim --> E["Lê .agents/config/qa-api/handlers.json<br/>(~30 linhas, custo desprezível)"]
    E --> F{Já existe campeão<br/>para esse handler?}
    F -- não --> G["Este recurso VIRA o campeão:<br/>profundidade completa<br/>+ grava o registro"]
    F -- sim --> H["Profundidade contrato<br/>+ handlerCobertoPor = campeão"]
    G --> I[Escreve o manifesto e roda o gate]
    H --> I
    I --> J{"Gate QAAPI-032<br/>aprovou?"}
    J -- não --> K[Mensagem diz exatamente<br/>o que corrigir]
    K --> I
    J -- sim --> L[Implementa os specs]
```

A informação decisiva — `extends ServiceControllerAbstract` — está na **primeira linha da classe**,
no arquivo que a IA já abriu para inventariar o endpoint. O custo extra da decisão é ler um JSON
pequeno; o custo evitado é gerar, revisar e executar dezenas de testes redundantes para sempre.

!!! note "Onde isso está escrito para a IA"
    A regra de decisão vive em `references/criar-testes.md`, seção *“Decidir a profundidade antes de
    escrever o gabarito”*, e é referenciada no passo 6 do fluxo obrigatório do `SKILL.md`. O
    `references/catalogo-de-testes.md` explica o efeito nas categorias.

## O gate: `QAAPI-032`

Nada disso depende da IA lembrar. O `scripts/validar-suite-gerada.mjs` confronta manifesto e
registro; incoerência reprova e a suíte não avança.

| Situação | Mensagem | Como corrigir |
| --- | --- | --- |
| `contrato` sem `handlerCompartilhado` | *precisa declarar `handlerCompartilhado`…* | diga **qual** handler foi reduzido — sem isso não há o que confrontar |
| `contrato` e o registro não existe | *nenhum recurso provou esse handler…* | gere o campeão primeiro, em profundidade completa |
| `contrato` e o handler não está no registro | *sem campeão registrado não existe prova para herdar* | registre o campeão ou use profundidade completa aqui |
| `handlerCobertoPor` ≠ campeão do registro | *não confere com o registro: o campeão é `X`* | aponte o campeão real |
| Campeão declarando `contrato` de si mesmo | *está registrado como campeão, mas declara `contrato`* | o campeão é quem faz a prova completa |
| `completa` num handler que já tem outro campeão | **prova duplicada** | use `contrato` + `handlerCobertoPor`, ou troque o campeão no registro |
| Campeão sem registro criado | *crie `.agents/config/qa-api/handlers.json`…* | a mensagem já traz o JSON pronto para copiar |
| `provaEm` apontando pasta inexistente | *não existe a partir de …* | corrija o caminho: o registro estaria autorizando reduções contra uma prova que não está lá |

O gate também valida o formato do próprio registro (`handlers` presente, `cobertoPor` e `provaEm`
não vazios) e reprova JSON inválido apontando o arquivo.

!!! info "Limite honesto do gate"
    O gate enxerga apenas o projeto de testes, **nunca o backend** — ele não tem como descobrir
    sozinho que um controller herda de outro. Quem declara `handlerCompartilhado` é a etapa de
    descoberta. O que o gate garante é que, **uma vez declarado**, o conjunto seja coerente: campeão
    existente, único e apontado corretamente. Recurso que não declara nada não é afetado, o que
    mantém a compatibilidade com suítes anteriores ao mecanismo.

## Como escolher o campeão

Critério: o recurso cuja suíte tem a **prova de campo mais completa** daquele handler — não o maior
em número absoluto de testes.

!!! example "A escolha real no CRM"
    O maior recurso da suíte é `sub-reason`, com 261 `it`. Mesmo assim ele **não** é o campeão: dos
    261, 70 são transversais de segurança e 14 são de combobox (que não herda do handler), restando
    34 provas campo a campo. O campeão é `category`, com 43 — o maior total, líder em `CAT-03` e
    `CAT-04`, e o único da suíte que prova `insertAll` campo a campo.

    | Recurso | CAT-02 | CAT-03 | CAT-04 | total campo a campo |
    | --- | --- | --- | --- | --- |
    | **category** | 10 | **17** | **16** | **43** |
    | reason | **17** | 11 | 8 | 36 |
    | sub-reason | 13 | 10 | 11 | 34 |
    | category-reason | 14 | 8 | 1 | 23 |
    | sentiment | 0 | 0 | 6 | 6 |
    | channel | 0 | 0 | 0 | 0 |

    Volume bruto engana; conte os `it` que carregam a tag `@campo` junto de `CAT-02`, `CAT-03` ou
    `CAT-04`.

Trocar o campeão depois é barato: edite `cobertoPor` e `provaEm` no registro e ajuste os manifestos
afetados. O gate aponta cada incoerência restante.

## Adotar num projeto que já tem suíte

O mecanismo é opt-in por declaração, então a adoção pode ser gradual:

1. Escolha o campeão de cada handler com os números acima.
2. Crie o `.agents/config/qa-api/handlers.json`.
3. Declare `handlerCompartilhado` (e `profundidade`/`handlerCobertoPor`) nos manifestos.
4. Rode `validar-suite-gerada.mjs <recurso> --so-manifesto` em cada recurso até tudo ficar verde.
5. **Depois, como decisão separada**, remova os testes que passaram a ser herdados.

!!! warning "Declarar não apaga teste"
    `profundidade` diz o que o gate **exige**, não o que existe. Declarar `contrato` num recurso que
    ainda tem os testes completos não quebra nada — a cobertura extra não é penalizada. A limpeza é
    um passo posterior e deliberado, feito com o diff sob revisão.

## A qualidade do campeão é vigiada (`QAAPI-033`)

O registro garante a coerência da declaração, mas a prova herdada só vale se o campeão realmente a
fez. Por isso, todo recurso `contrato` recebe um **aviso** `QAAPI-033` quando o campeão apontado:

- não tem manifesto legível no diretório `provaEm`;
- declara `contrato` no próprio manifesto (ninguém está fazendo a prova completa);
- tem campos com `CAT-02`/`CAT-04` marcados como `pendente` ou `bloqueada` — buracos que o herdeiro
  estaria herdando como se fossem prova.

Com `--manifesto-estrito`, o aviso vira erro e bloqueia o gate.

## Economia dupla

Esta página corta a **repetição entre recursos**; a seção *Data-driven e tags dinâmicas* de
`references/padroes-de-codigo-cypress.md`, na skill, corta a **repetição dentro de cada spec**. As
duas se somam: num recurso herdeiro típico, juntas reduzem em cerca de 25% o código gerado, revisado
e relido — sem remover uma célula do relatório.
