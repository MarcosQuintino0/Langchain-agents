# Organizar o código Cypress

Usar esta referência ao criar ou refatorar a estrutura Cypress. Aplicar também
[padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md) para títulos, corpo dos testes,
comentários e rastreabilidade.

## Sumário

- Escolher entre o padrão existente e a arquitetura-base
- Arquitetura-base
- Dividir specs por recurso e capacidade
- Escalar para sub-domínios em recurso grande e composto
- Responsabilidade de cada arquivo
- Quando criar cada módulo
- Dependências e visibilidade do comportamento
- Não reconstruir o backend
- Usar o asset sem inventar contrato
- Executar o gate estrutural
- Critérios de pronto

## Escolher entre o padrão existente e a arquitetura-base

1. Examinar primeiro a configuração, os specs e o support do consumidor.
2. Preservar um padrão existente quando ele separar responsabilidades, proteger segredos, permitir
   cleanup confiável e deixar ação e oráculo compreensíveis.
   Considerar padrão existente somente quando estiver documentado pelo consumidor ou se repetir
   coerentemente em mais de um recurso. Um spec isolado ou uma pasta desorganizada não define padrão.
3. Corrigir apenas as lacunas necessárias; não duplicar clients, autenticação ou construtores de
   payload.
4. Quando o projeto não tiver padrão coerente, usar `assets/cypress-api-base/` como arquitetura-base
   obrigatória, removendo apenas módulos comprovadamente sem uso.
5. Não deixar a arquitetura em aberto: antes de escrever muitos specs, decidir onde ficarão
   requests, payloads, helpers, assertions e código compartilhado. Isso não significa criar um
   arquivo para cada responsabilidade quando ela ainda não existe.

## Arquitetura-base

```text
package.json
cypress.config.js
eslint.config.js
.prettierrc.json
cypress/
|-- e2e/apis/<recurso>/
|   |-- crud.cy.js
|   |-- validacoes.cy.js
|   |-- seguranca.cy.js
|   |-- <capacidade>.cy.js          # somente para workflow, arquivos ou outra capacidade própria
|   `-- _support/
|       |-- api.js                  # obrigatório na arquitetura-base: requests do recurso
|       |-- factories.js            # entradas, partições e valores de fronteira
|       |-- helpers.js              # opcional: setup, cleanup e preparação repetida
|       `-- asserts.js              # opcional: oráculos repetidos
|-- fixtures/schemas/<recurso>/     # opcional: contratos JSON confirmados
`-- support/
    |-- e2e.js
    `-- api/
        |-- config.js
        |-- client.js
        |-- rotas.js
        |-- auth.js
        |-- asserts.base.js
        `-- schema.js               # opcional: somente quando houver AJV/schema
```

Os três specs-base são obrigatórios quando o recurso possui operações CRUD e rotas protegidas.
Remover `schema.js`, `factories.js`, `helpers.js`, `asserts.js` ou outro módulo opcional sem uso
real. `factories.js` é esperado quando o recurso recebe body; um recurso somente de leitura pode
omiti-lo. O recurso ilustrativo do asset usa todos eles e, por isso, seus imports são conectados. Ao
omitir um módulo, remover também seus imports, exports e chamadas; não criar arquivo vazio apenas
para satisfazer o exemplo.

Um recurso sem operações CRUD pode omitir `crud.cy.js`, mas ainda deve usar os specs-base aplicáveis,
como `validacoes.cy.js` e `seguranca.cy.js`, e registrar a exceção. Manter assertions exclusivas
inline e adicionar módulos opcionais somente quando a responsabilidade surgir.

## Dividir specs por recurso e capacidade

- Criar uma pasta para cada recurso de negócio, não uma pasta para cada rota.
- Usar `crud.cy.js` para criação, consulta, atualização e exclusão do recurso.
- Usar `validacoes.cy.js` para ausência, nulidade, tipos, formatos, limites e entradas inválidas.
- Usar `seguranca.cy.js` para autenticação, autorização, ownership e isolamento.
- Criar `workflow.cy.js`, `anexos.cy.js` ou outro nome de domínio somente para o fluxo positivo e
  as invariantes próprias de uma capacidade coesa. Atribuição, resposta, aprovação, cancelamento e
  histórico pertencem juntos ao workflow quando compõem a mesma máquina de estados.
- Manter filtros, ordenação e paginação de sucesso em `crud.cy.js`. Manter query inválida,
  fronteiras de entrada e transporte em `validacoes.cy.js`.
- Manter autenticação, autorização, ownership e ausência de efeito de todas as capacidades em
  `seguranca.cy.js`; não repetir a matriz de perfis dentro de `workflow.cy.js` ou `anexos.cy.js`.
- Não criar `crud`, `validacoes` e `seguranca` para cada endpoint. Criá-los uma vez por recurso e,
  dentro deles, usar `describe` ou `context` com método e rota quando isso melhorar a leitura. Em
  recurso grande e composto, criar um conjunto por sub-domínio coeso, nunca por endpoint (ver a
  seção seguinte).
- Quando a arquitetura-base for adotada, não criar specs por operação como `criacao.cy.js`,
  `listagem.cy.js`, `consulta.cy.js`, `atualizacao.cy.js`, `exclusao.cy.js` ou
  `cancelamento.cy.js`. Mover esses cenários para o spec-base ou para uma capacidade de domínio.
- Em recurso sem operação CRUD, omitir `crud.cy.js` e usar nomes de capacidades reais, mantendo
  `validacoes.cy.js` e `seguranca.cy.js` quando aplicáveis. Registrar essa exceção no fechamento.
- Só preservar divisão por operação quando ela já for uma convenção coerente do consumidor antes
  da tarefa; não introduzi-la como novo padrão.
- Separar um arquivo grande somente por responsabilidade funcional, nunca por uma quantidade
  arbitrária de linhas ou testes.

## Escalar para sub-domínios em recurso grande e composto

A estrutura plana — um `crud.cy.js`, um `validacoes.cy.js` e um `seguranca.cy.js` por recurso — é o
padrão e resolve a maioria dos casos. Em um recurso grande e composto, porém, esses arquivos
horizontais crescem até esconder o comportamento: um único `validacoes.cy.js` que cobre criação,
atualização, atribuição, resposta e cancelamento mistura famílias de endpoints que não compartilham
massa nem oráculo, e o mantenedor se perde. Nesse caso, dividir por sub-domínio devolve a coesão.

### Antes de escalar: decidir se é um recurso ou um sub-domínio

Uma rota de **primeiro nível** é um recurso próprio por padrão. `/crm/categoryReason` é irmã de
`/crm/reason`, não um filho dela — o aninhamento que caracteriza sub-recurso tem a forma
`/crm/reason/:id/<sub-recurso>`. Rota irmã vira `apis/<recurso-proprio>/`, com o próprio `_support/`.

Juntar duas superfícies de rota de primeiro nível na mesma pasta continua permitido, mas é uma
**exceção que precisa ser declarada**: massa inseparável (o vínculo cuja chave é a do pai e não
existe sem ele), ciclo de vida compartilhado ou contrato de erro comum. Declare em `subDominios`
no manifesto, com `rotas` e `motivo`; o gate verifica que o mapa bate com as pastas
(`QAAPI-028`). Sem isso, o agrupamento é uma decisão silenciosa que só aparece quando alguém abre
os arquivos no fim.

Escalar de plano para sub-domínios quando **dois ou mais** destes sinais aparecem no mesmo recurso:

- o recurso expõe sub-recursos aninhados, por exemplo `/:id/<sub-recurso>`, com contrato, massa ou
  regras próprias;
- o recurso tem ciclo de vida ou máquina de estados, com transições, validações e autorização
  específicas;
- um único `validacoes.cy.js` ou `seguranca.cy.js` passaria a cobrir famílias de endpoints que não
  compartilham massa, oráculo nem contrato de erro.

O gatilho é a coesão, não o número de linhas: um arquivo grande é sinal para reavaliar a divisão,
nunca o critério para dividir. Esse sinal é instrumentado pelo alerta `BALANCO` do relatório, que
compara cada spec com a **mediana do próprio recurso** — passar de duas vezes a mediana indica que
aquele agrupamento concentrou responsabilidade enquanto os vizinhos ficaram magros. O alerta pede
reavaliação; ele não é um limite de linhas nem obriga a dividir. Não escalar um recurso pequeno — três subpastas para quatro endpoints
leem pior que um trio plano.

```text
cypress/e2e/apis/<recurso>/
|-- _support/                    # ÚNICO, compartilhado por todos os sub-domínios
|   |-- api.js
|   |-- factories.js
|   |-- helpers.js
|   |-- asserts.js
|   `-- endpoints.js             # catálogo método + rota + invocação, para os transversais
|-- <sub-dominio>/               # área de comportamento coesa, nunca uma rota isolada
|   |-- crud.cy.js
|   |-- validacoes.cy.js
|   `-- seguranca.cy.js
|-- <outro-sub-dominio>/
|   `-- ...
`-- transversais.cy.js           # invariantes idênticas a todos os endpoints do recurso
```

- Nomear cada sub-domínio pela área de comportamento — o próprio recurso, o ciclo de vida, os
  anexos —, nunca por rota ou operação. Sub-domínio não é `criacao/` nem `post-service-requests/`;
  isso apenas moveria a divisão por operação proibida um nível abaixo.
- Manter **um único** `_support/` na raiz do recurso; os sub-domínios contêm apenas `.cy.js` e
  importam esse suporte por caminho relativo (`../_support/...`). Não duplicar `api.js`,
  `factories.js`, `helpers.js` ou `asserts.js` por sub-domínio.
- Cada sub-domínio segue as mesmas regras dos specs-base: `crud.cy.js` para o fluxo positivo,
  `validacoes.cy.js` para entrada inválida e `seguranca.cy.js` para autenticação, autorização e
  isolamento daquele sub-domínio.
- Concentrar as invariantes idênticas a todos os endpoints — ausência de credencial, identificador
  malformado, método não permitido, envelope de erro comum — em um único `transversais.cy.js`,
  data-driven sobre uma **lista literal** de `"MÉTODO /rota"` no próprio spec (condição para o
  resolvedor de títulos e tags, ver
  [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md)); a invocação de cada endpoint é
  resolvida no catálogo `endpoints.js`. Não repetir essas provas dentro de cada sub-domínio nem
  dentro de cada `seguranca.cy.js`.

## Responsabilidade de cada arquivo

| Arquivo | Deve conter | Não deve conter |
| --- | --- | --- |
| `support/api/config.js` | nomes de env, allowlist de destinos e sinais de vazamento do produto | segredo ou regra específica de recurso |
| `support/api/client.js` | único `cy.request`, validação de base URL, headers, token, query, body, encoding, log seguro e controle de status | regra de recurso, massa, assertion funcional |
| `support/api/rotas.js` | paths relativos confirmados e funções para segmentos dinâmicos | domínio, headers, query, status ou payload |
| `support/api/auth.js` | obtenção segura de token pelo nome de perfil configurado | segredo literal, lista fictícia de perfis ou regra do recurso |
| `support/api/asserts.base.js` | status exato, erro contratual e não vazamento | requests |
| `_support/api.js` | operações de alto nível do recurso usando client e rotas | `cy.request`, assertions, cleanup ou path literal |
| `_support/factories.js` | construtores de corpos enviados pelo cliente, dados únicos e partições de entrada | entidade persistida artificial, requests ou assertions |
| `_support/helpers.js` | setup pela API, identidade específica, hooks, registro e cleanup | factories extensas, backend falso, `expect` ou oráculo da ação principal |
| `_support/asserts.js` | invariantes e blocos de validação repetidos, recebendo respostas prontas | requests |
| `_support/endpoints.js` | catálogo de método, rota completa e função de invocação por endpoint, para os specs transversais | assertions, regra de recurso ou massa persistida |
| `crud.cy.js` | fluxos positivos de criação, consulta, atualização, exclusão, filtros, ordenação e paginação | matriz de entradas inválidas ou perfis |
| `validacoes.cy.js` | campos, tipos, formatos, limites, query inválida e transporte | fluxos positivos completos ou autorização |
| `seguranca.cy.js` | autenticação, autorização, ownership, isolamento, controle positivo e ausência de efeito | repetição dos fluxos positivos em todos os perfis |
| `<capacidade>.cy.js` | fluxo positivo e invariantes próprias de workflow, anexos ou outra capacidade coesa | validações e segurança já pertencentes aos specs-base |
| `transversais.cy.js` | invariantes idênticas a todos os endpoints (sem credencial, id malformado, método não permitido, envelope de erro), data-driven sobre lista literal de endpoints com invocação via `endpoints.js` | fluxo positivo ou regra específica de um único endpoint |

## Quando criar cada módulo

- Criar `_support/api.js` sempre que a arquitetura-base for adotada. Mesmo em recurso pequeno, ele
  mantém o transporte fora do spec e fornece um único lugar para as operações HTTP do recurso.
- Criar `factories.js` quando o recurso aceitar body. Usar funções como `valido`, `semCampo`,
  `comCampo` e construtores de fronteira; gerar somente entradas, nunca o estado que o backend
  deveria persistir.
- Criar `helpers.js` quando houver criação de massa pela API, identidade específica, setup, cleanup,
  restauração ou preparação repetida.
- Criar `asserts.js` quando uma invariante, regra de negócio ou bloco de status + contrato + estado
  se repetir. Manter inline a assertion específica de um único cenário.
- Manter status, mensagens e campos junto do oráculo que os usa em `asserts.js`; manter uma constante
  de uso único no spec. Não criar `contrato.js` como depósito intermediário que obrigue o leitor a
  saltar entre arquivos sem acrescentar comportamento.
- Não criar `perfis.js`. Usar `support/api/auth.js` para perfis compartilhados e `helpers.js` para
  uma identidade realmente específica do recurso.
- Não usar `factories.js` para simular registros já persistidos. Preparar o estado chamando a API
  por `helpers.js`, que deve usar `_support/api.js`.
- Promover algo de `_support/` para `support/api/` somente quando for compartilhado por duas ou mais
  APIs. Não colocar regra específica de recurso no support global.
- Não criar helper de uso único que apenas renomeie uma linha evidente.
- Não criar aliases em português e inglês para a mesma operação. Escolher os nomes usados pelos
  specs e remover exports, constantes, helpers e módulos sem consumidor.
- Criar `_support/endpoints.js` e `transversais.cy.js` somente ao escalar para sub-domínios, ou
  quando a mesma invariante transversal se repetir em vários specs do recurso. Em recurso plano e
  pequeno, manter a checagem transversal no spec-base correspondente, sem catálogo dedicado.

## Dependências e visibilidade do comportamento

- Fazer todo helper de request retornar a chain ou a resposta Cypress real.
- Manter no spec a chamada que representa a ação principal e a consulta que comprova persistência,
  ausência ou preservação.
- Permitir que `asserts.js` componha assertions, mas nunca que ele faça nova request.
- Em `helpers.js`, implementar guards de setup e cleanup com verificações explícitas e `throw`,
  sem `expect`, `.should()` ou chamada a helpers de assertion. Não contar guards como cobertura.
- Registrar o ID para cleanup antes da primeira assertion que possa interromper o teste.
- Registrar junto ao ID a identidade segura necessária para excluí-lo; não presumir que o token
  padrão pode limpar massa criada por outro usuário ou tenant.
- Executar cleanup em `afterEach`; limpar somente recursos criados ou explicitamente assumidos pela
  suíte. Não varrer registros apenas por prefixo sem prova segura de propriedade.
- Tentar todos os itens de cleanup e agregar falhas ao final; não abandonar a fila no primeiro
  status inesperado. Quando reload ou interrupção puder deixar resíduos, fornecer reconciliação
  segura em `before`, limitada a dados inequivocamente pertencentes à automação.
- Quando um recurso criado não tiver endpoint de exclusão nem restauração segura, registrar a
  limitação e comunicá-la no fechamento; apoiar o isolamento em chave única por execução e reset de
  ambiente, sem simular um cleanup que não existe.
- Evitar ciclos de importação. Specs dependem de `_support`; `_support` depende do support global;
  o support global não importa specs nem módulos específicos de recurso.
- Usar argumentos nomeados quando um assert ou helper receber três ou mais valores relacionados.

## Não reconstruir o backend

Esta skill produz testes integrados via HTTP. Não criar `router-harness.js`, `services.js`, pasta
`doubles/`, servidor em memória, repositório falso ou implementação paralela das regras do produto.
Esses artefatos podem fazer o teste comprovar o comportamento do próprio fake em vez da API real.

Quando a aplicação estiver indisponível:

1. gerar somente os specs sustentados pelas fontes;
2. não afirmar que foram exercitados;
3. registrar `não executado` ou `impedida pelo ambiente`;
4. informar o comando, a configuração ou a dependência necessária para executar.

## Usar o asset sem inventar contrato

O diretório `assets/cypress-api-base/` é um mini-projeto coerente, não uma implementação pronta para
qualquer API. Quando o consumidor não tiver padrão equivalente:

1. Copiar somente os módulos aplicáveis. O asset completo demonstra as responsabilidades, mas não
   é uma lista de arquivos obrigatórios.
2. Substituir rotas, operações, campos, status, mensagens, perfis, filtros e transporte pelos fatos
   confirmados no backend.
3. Remover recursos ilustrativos inexistentes; nunca manter `/recursos`, `nome`, mensagens ou
   perfis do exemplo como se fossem contrato real.
4. Adaptar upload raw para multipart ou outro transporte dentro de `_support/api.js`, sem espalhar
   detalhes pelos specs.
5. Configurar `baseUrl` e uma allowlist explícita de destinos de teste antes da primeira request.
6. Serializar body JSON `null`, escalar, array ou objeto explicitamente; usar modo raw somente para
   JSON malformado ou transporte que exija bytes sem transformação.
7. Para resposta JSON com contrato confirmado, preservar o validador equivalente já adotado pelo
   consumidor ou adaptar `schema.js` com AJV; criar schemas em `fixtures/schemas/<recurso>/` e
   combinar a validação estrutural com assertions de valores e estado.
8. Resolver todos os imports, remover código sem consumidor e executar o gate estrutural.
9. Executar os specs alterados quando a aplicação estiver disponível.

## Executar o gate estrutural

Quando a arquitetura-base for adotada, executar antes do Cypress:

```powershell
node <skill>/scripts/validar-suite-gerada.mjs <diretorio-do-recurso>
```

O gate aceita arquivos de capacidade adicionais e verifica os três specs-base por padrão. Ao
escalar para sub-domínios, o gate detecta o layout automaticamente e passa a exigir os specs-base
dentro de cada subpasta de sub-domínio; usar `--sub-dominios` para exigi-lo de forma explícita. Em
recurso comprovadamente sem CRUD, usar `--specs-base=validacoes,seguranca` ou a combinação
aplicável. Usar `--sem-specs-base --permitir-specs-por-operacao` somente para um padrão preexistente
documentado ou repetido; nunca para contornar erros da geração atual.

O gate verifica a subárvore do recurso informada: layout, imports relativos, responsabilidades,
cabeçalhos, mensagens de `expect`, antipadrões, código exportado sem consumidor e artefatos
proibidos. Corrigir todos os erros antes de concluir. Revisar separadamente `cypress/support/api/`,
fixtures e configuração global, que ficam fora desse diretório.

O gate não descobre endpoints, não confirma regras de negócio e não avalia se um oráculo é
semanticamente forte. Depois dele, revisar obrigatoriamente a fonte e a ficha de oráculo descrita
em [validar-respostas.md](validar-respostas.md).

## Critérios de pronto

- Um QA entende o recurso, a condição, a ação e o oráculo lendo o spec.
- Requests, payloads, setup/cleanup e invariantes possuem lugares previsíveis.
- Todos os imports relativos estão resolvidos; não há import fictício, export incompatível, helper opaco ou arquivo sem responsabilidade real.
- Não há spec por operação quando a arquitetura-base se aplica.
- Ao escalar para sub-domínios, o `_support/` é único na raiz do recurso, cada sub-domínio traz seus specs-base e as invariantes transversais ficam só em `transversais.cy.js`.
- Não há export, alias, helper ou módulo sem consumidor.
- Não há router harness, serviço em memória, entidade persistida artificial ou outro backend falso.
- Specs não usam `cy.request` diretamente quando existe client compartilhado.
- `api.js`, `factories.js` e `helpers.js` não contêm assertions; `asserts.js` não contém requests.
- Cada teste roda sozinho e o cleanup sobrevive a falhas normais de assertion.
- A arquitetura foi adaptada ao backend e ao consumidor, não copiada mecanicamente.
- O gate estrutural foi aprovado quando a arquitetura-base foi usada.
