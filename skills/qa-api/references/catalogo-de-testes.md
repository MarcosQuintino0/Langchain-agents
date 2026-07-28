# Catálogo de testes

Aplicar este catálogo inteiro a cada endpoint inventariado. O catálogo define o que avaliar; [validar-respostas.md](validar-respostas.md) define a força mínima dos oráculos.

## Sumário

- Regras de aplicação
- `CAT-01` — Fluxo principal e resposta
- `CAT-02` — Ausência, nulidade e campos opcionais
- `CAT-03` — Tipo, formato e valores permitidos
- `CAT-04` — Limites
- `CAT-05` — Entrada e transporte inválidos
- `CAT-06` — Recurso ou relacionamento inexistente
- `CAT-07` — Regras de negócio e transições
- `CAT-08` — Autenticação, autorização e isolamento
- `CAT-09` — Campos controlados pelo servidor
- `CAT-10` — Listagem, filtros, ordenação e paginação
- `CAT-11` — Repetição, idempotência e concorrência funcional
- `CAT-12` — Upload e download
- Evitar dupla contagem e omissões

## Regras de aplicação

- Avaliar todas as categorias para cada endpoint; não escolher uma amostra subjetiva.
- Usar os identificadores estáveis `CAT-01` a `CAT-12` na matriz de cobertura e como valor da tag `@cat` de cada `it` (ver [padroes-de-codigo-cypress.md](padroes-de-codigo-cypress.md)), sem substituir o nome em português.
- Decompor cada categoria em subcasos ou alvos verificáveis. A unidade de cobertura é endpoint × categoria × campo, partição, regra, estado, relacionamento, perfil, filtro ou capacidade aplicável.
- Alterar um campo ou partição por vez quando a alteração puder mudar a causa da resposta.
- Testar separadamente campos e partições com regras próprias. Só compartilhar cenário quando preparação, ação e oráculos realmente comprovarem todos eles.
- Usar `não se aplica` somente quando a fonte ou o código provar que a capacidade não existe naquele endpoint.
- **`CAT-02`, `CAT-03` e `CAT-04` são reconciliadas campo a campo.** O denominador são os campos do schema declarado em `schemaEntrada` (manifesto); a prova é a tag `@campo` no `it`; o que não for testado precisa de uma exceção **por campo** em `campos`. Campo sem teste e sem exceção é lacuna (`QAAPI-025`), não silêncio. Uma decisão que vale para o endpoint inteiro não dispensa os campos individualmente.
- **A profundidade por campo é declarada, não presumida.** Em produto cujos recursos compartilham
  o mesmo handler genérico, repetir `CAT-02` e `CAT-04` campo a campo em cada recurso prova o mesmo
  comportamento dezenas de vezes. O manifesto declara `profundidade`: `completa` (padrão, tudo por
  campo) no recurso que exerce o handler a fundo, e `contrato` nos demais, em que só `CAT-03` é
  cobrada por campo — o tipo é o que varia entre entidades. Usar `contrato` exige declarar
  `handlerCobertoPor` com o recurso que fez a profundidade completa (`QAAPI-031`); reduzir sem
  dizer onde a prova mora é apagar a exigência.
- **`profundidade: contrato` reduz a cobrança POR CAMPO, nunca dispensa a categoria no endpoint.**
  A redução é automática: com `contrato`, a reconciliação já para de cobrar `CAT-02` e `CAT-04`
  campo a campo, sem ninguém escrever nada. Declarar `CAT-02` ou `CAT-04` em `naoAplica` no nível do
  endpoint é ir além do que a redução autoriza (`QAAPI-036`) — e apaga fatos que são **da entidade,
  não do handler**: `NOT NULL` e o tamanho de uma coluna vêm da migração daquela tabela, não da
  superclasse compartilhada. Uma categoria só entra em `naoAplica` quando o endpoint **não possui a
  capacidade** (leitura sem corpo não tem partição de ausência); herdar prova do campeão não é o
  mesmo que não ter a capacidade.
- **A decisão de profundidade mora no registro de handlers, não na memória de quem gerou.** O
  arquivo versionado `.agents/config/qa-api/handlers.json` do projeto consumidor registra, por
  handler genérico, o recurso campeão que fez a prova completa e onde ela mora (`provaEm`). O
  primeiro recurso de um handler declara `handlerCompartilhado` no manifesto, usa `completa` e se
  registra como campeão; os seguintes leem o registro e usam `contrato` com `handlerCobertoPor`
  igual ao campeão registrado. O gate confronta manifesto e registro (`QAAPI-032`): `contrato`
  sem campeão registrado, campeão sem registro e prova completa duplicada reprovam.
- **`contrato` exige herança sem reimplementação, e vale para o recurso inteiro.** A prova do
  campeão só cobre o herdeiro enquanto o código executado for o mesmo. Recurso que reimplementa a
  validação de qualquer campo de entrada — sobrescrita do método, validador próprio, middleware ou
  decorator só dele — deixou de exercer o código provado: declarar `profundidade: "completa"` para
  o recurso, não `contrato`. **A profundidade é por recurso, nunca por campo:** não existe forma de
  declarar um campo `completa` dentro de um recurso `contrato`, e tentar isso não reabre a cobrança
  — a reconciliação continua dispensando `CAT-02` e `CAT-04` em todos os campos. Na dúvida, usar
  `completa`: ela cobra mais prova, nunca menos.
- **Desconhecimento não fecha categoria.** Justificativa como "sem enum/formato declarado", "a entidade não declara limite" ou "a regra vive na dependência compilada" descreve o limite de quem investigou, não a inexistência da capacidade: sustenta `pendente` ou `bloqueada`, nunca `não se aplica` (`QAAPI-026`). A diferença aparece no relatório — `não se aplica` lê-se como "conferido, nada a fazer"; `bloqueada` lê-se como "não foi possível verificar".
- **Escrever a justificativa para quem revisa, não para quem codou.** A justificativa existe para
  **outra pessoa conferir** — é o que a auditoria de cobertura confronta com o backend. Se só quem
  abriu a classe consegue dizer se ela é verdadeira, ela não cumpre a função.

    Escrever em frase completa, apoiada num fato observável do **contrato**: método, rota, o que
    entra, o que sai. Não usar nome de classe, método ou variável do backend (`QAAPI-036`).

    Fórmula: *[fato do endpoint] → [por isso não há o que testar] → [onde está coberto, se mudou de
    lugar]*.

    | Ruim | Bom |
    | --- | --- |
    | `sem corpo; nao ha campo com enum/formato restrito` | "A requisição não envia dados, então não existe campo com tipo ou formato para violar." |
    | `consulta pura sem regra (ChannelService sem logica propria)` | "A resposta devolve os dados exatamente como estão gravados: não há cálculo, verificação de duplicidade nem mudança de status." |
    | `fronteiras de pagina pertencem a CAT-10` | "Nenhum campo de entrada tem limite de tamanho. O limite de itens por página é testado em CAT-10 (paginação)." |
    | `listagem geral nao enderreca recurso por identificador` | "A listagem devolve todos os registros e nunca busca um item pelo ID — não há como pedir algo que não existe." |

    Teste antes de gravar: **um QA que nunca abriu o código do backend consegue dizer se essa frase é
    verdadeira ou falsa?** Se não consegue, reescrever.

    Simples não é vago. "Este endpoint não precisa disso" é legível e inútil — e esconde
    desconhecimento, que é o que a `QAAPI-026` barra. A frase precisa afirmar um fato específico e
    conferível.

- Usar `bloqueada` quando a categoria se aplica, mas um impedimento objetivo impede analisar ou implementar o alvo. Se falta ambiente, credencial ou massa apenas para executar um teste já implementado, registrar o impedimento na execução, não na cobertura.
- Manter `pendente` quando ainda faltar leitura, decisão ou implementação. Durante o planejamento, todo subcaso aplicável começa pendente.
- Marcar `coberta` somente depois de existir teste ativo, não vazio e não ignorado, ligado ao subcaso exato e implementado para executar a ação correta, consumir a resposta real e aplicar oráculo suficiente. Reservar o alcance efetivo dessas etapas para a conclusão `exercitada`; referenciar arquivo e título do teste e registrar a execução separadamente.
- Exigir mais do que status: validar resposta, valores funcionais e estado conforme o cenário.
- Não inventar comportamento. Se a expectativa funcional não puder ser confirmada, não considerar a categoria coberta por uma verificação genérica.

## 1. Fluxo principal e resposta (`CAT-01`)

**Quando aplicar:** a todos os endpoints.

**Cenários obrigatórios:**

- executar o comportamento válido principal com massa controlada;
- cobrir cada resultado de sucesso materialmente diferente;
- para escrita, comprovar criação, alteração, transição ou exclusão;
- para leitura, comprovar que o recurso, coleção ou cálculo retornado é o esperado.

**Como comprovar:** status exato, headers relevantes, estrutura, tipos, valores e invariantes; correlacionar a resposta com a entrada e reconsultar o estado depois de mutações.

**Quando não se aplica:** nunca para um endpoint confirmado. Se o impedimento inviabilizar análise
ou implementação, classificar o alvo como `bloqueada`; se impedir apenas a execução de teste já
implementado, manter a cobertura e registrar `impedida pelo ambiente` na execução.

## 2. Ausência, nulidade e campos opcionais (`CAT-02`)

**Quando aplicar:** quando a localização de entrada permite ausência ou nulidade como partição real, por exemplo body, formulário, arquivo, query ou header opcional.

**Cenários obrigatórios:**

- remover cada campo obrigatório individualmente;
- enviar `null` separadamente quando o transporte e o parser representarem nulidade real;
- omitir campo opcional e confirmar o default ou a ausência de efeito;
- enviar `null` em campo opcional quando a nulidade for aceita ou rejeitada por regra própria.

Ausência e `null` não são equivalentes. Não usar o teste de um campo para representar outro sem evidência de regra e implementação compartilhadas.

**Não é preciso saber de antemão se o campo é obrigatório.** Quando a regra de obrigatoriedade viver
em dependência não fornecida, omitir o campo assim mesmo e caracterizar o que a API responde: `4xx`
com mensagem limpa significa validação presente; `5xx` ou erro cru de banco significa coluna
obrigatória sem validação na aplicação (defeito); sucesso significa campo opcional ou com default. O
cenário é o mesmo nos três casos, e nenhum deles exige ler a regra antes.

**Como comprovar:** validar o resultado exato confirmado e, em escrita rejeitada, provar que o estado não mudou.

Path ausente normalmente seleciona outra rota; path inválido pertence à categoria de entrada e transporte. A string `"null"` em query ou header só representa nulidade se o parser confirmar essa semântica.

**Quando não se aplica:** ausência comprovada de qualquer entrada com partições de ausência, nulidade ou opcionalidade.

## 3. Tipo, formato e valores permitidos (`CAT-03`)

**Quando aplicar:** quando uma entrada possui tipo, formato, enum, padrão ou conjunto de valores definido.

**Cenários obrigatórios:**

- tipo incompatível por campo;
- formato inválido, como UUID, data, e-mail ou código, quando confirmado;
- valor fora de enum ou conjunto permitido;
- estrutura incompatível em objetos e arrays;
- representação que passa pelo parser de forma distinta, como string numérica, booleano textual ou espaço em branco, quando relevante.

**Como comprovar:** validar erro funcional confirmado, localização do campo quando contratada, não vazamento e ausência de alteração indevida.

Todo campo tem tipo declarado no schema, então **sempre existe um tipo incompatível a enviar**: o
cenário é construível sem conhecer nenhuma regra de negócio. Cobrir campo a campo, com `@campo`.

**Quando não se aplica:** análise completa das entradas comprova que não há restrição de tipo, formato, enum, padrão ou conjunto de valores além do próprio transporte. Se isso não puder ser confirmado, manter pendente. Por campo, o tipo declarado no schema já basta para tornar a categoria aplicável.

## 4. Limites (`CAT-04`)

**Quando aplicar:** quando houver mínimo, máximo, comprimento, quantidade, tamanho ou outra fronteira confirmada.

**Cenários obrigatórios:**

- valor na fronteira válida;
- valor imediatamente abaixo ou acima que seja inválido;
- limite inferior e superior separadamente quando ambos existirem;
- quantidade vazia, unitária ou máxima quando produzirem comportamentos diferentes.

**Probe obrigatório por campo, mesmo sem limite declarado.** Quando a fronteira exata não estiver
confirmada, ainda assim enviar um valor de magnitude agressiva no campo — comprimento muito acima do
plausível para texto, valor extremo ou negativo para número. O probe **não** prova qual é a fronteira
(um texto de 5000 caracteres passa longe do 256 que já deveria falhar), então ele não fecha o alvo
`fronteira exata`, que permanece `pendente` até o limite ser confirmado. Ele prova outra coisa, e é
por isso que é obrigatório: que a entrada extrema não produz `5xx`, não vaza erro interno de banco ou
framework e não persiste pela metade. É esse cenário que revela estouro de coluna e validação ausente
entre a aplicação e o banco.

A `CAT-04` só é dispensada por campo quando o tipo não tem magnitude — `boolean`, `enum` ou `const`,
em que o conjunto de valores permitidos já é exercitado pela `CAT-03`. Essa dispensa é automática: não
precisa de exceção escrita.

**Como comprovar:** validar o comportamento em cada lado da fronteira e o estado preservado para entradas rejeitadas. No probe sem fronteira confirmada, validar resposta controlada, ausência de vazamento e ausência de persistência parcial.

**Quando não se aplica:** por campo, quando o tipo não possui magnitude (conjunto fechado de valores). Para campo com magnitude, a falta de limite confirmado mantém a fronteira exata `pendente` — nunca `não se aplica` — e o probe continua exigido.

## 5. Entrada e transporte inválidos (`CAT-05`)

**Quando aplicar:** quando o endpoint recebe body, query, path, formulário, arquivo ou depende de método e `Content-Type` específicos.

**Cenários obrigatórios conforme a superfície:**

- body ausente, `null`, escalar, vazio, malformado, array ou objeto incompatível, conforme as partições que o transporte consegue representar;
- campo extra ou desconhecido quando o contrato é fechado;
- `Content-Type` ausente ou incompatível;
- query ou path que o parser não consegue interpretar;
- método incorreto apenas quando a resposta dessa rota fizer parte do comportamento relevante.

**Como comprovar:** resposta de erro confirmada, ausência de detalhe interno e ausência de persistência parcial.

**Quando não se aplica:** análise completa comprova que o endpoint não possui entrada nem restrição de transporte relevante.

## 6. Recurso ou relacionamento inexistente (`CAT-06`)

**Quando aplicar:** quando a rota endereça um recurso ou a entrada referencia outra entidade.

**Cenários obrigatórios:**

- identificador seguramente ausente para o recurso alvo;
- identificador estrangeiro seguramente ausente para cada relacionamento com comportamento próprio;
- recurso existente mas invisível ao usuário, quando a política distingue ou deliberadamente oculta a existência.

O ID da própria rota é recurso inexistente. Um ID exigido no payload ou associado ao alvo é relacionamento inexistente.

Relacionamento tem dois sentidos. O que o recurso referencia entra aqui; **o que referencia o
recurso** — outra tabela com chave estrangeira apontando para a dele — pertence à `CAT-07`, porque
restringe exclusão. Levantar os dois sentidos na descoberta, não só o primeiro: o sentido inverso
sai de `graphify affected "<Entidade>"` (ver `CAT-07`), não da leitura do próprio recurso.

**Como comprovar:** status e código confirmados, não vazamento e, em mutações, ausência de criação ou alteração parcial.

**Quando não se aplica:** análise completa comprova que o endpoint não possui alvo identificável nem relacionamento de entrada.

## 7. Regras de negócio e transições (`CAT-07`)

**Quando aplicar:** quando o resultado depende de estado, unicidade, combinação de campos, cálculos, permissões funcionais ou tabela de decisão.

**Antes de declarar exclusão sem regra, procurar quem depende do recurso.** A dependência que
bloqueia uma exclusão quase nunca está no serviço do próprio recurso — está em **outra** tabela ou
entidade que aponta para ele. Procurar a relação no sentido inverso, em duas fontes:

```bash
graphify affected "<Entidade>" --depth 1 --graph "<caminho-do-graph.json-do-alvo>"
```

O comando responde quem referencia a entidade, com arquivo e linha, e é a forma barata de fazer a
pergunta — buscar o nome do recurso por texto devolve sobretudo os arquivos do próprio recurso, e o
dependente fica enterrado no meio. Rodar sem `--relation` antes de filtrar; ver
[descobrir-backend.md](descobrir-backend.md). Na migração, procurar chave estrangeira de outras
tabelas referenciando a tabela do recurso e se ela tem `ON DELETE CASCADE` — o grafo mostra a
referência no código, só a migração diz se o banco bloqueia ou apaga em cascata.

**Confirmar onde o candidato é persistido antes de contá-lo.** Referenciar o recurso no código não
restringe exclusão nenhuma — quem restringe é a estrutura de armazenamento, e nem todo candidato tem
uma. Projeção somente-leitura (view, view materializada, read model, índice de busca, cópia
desnormalizada) referencia o recurso **exatamente como** um dependente real referencia: mesmo campo,
mesmo tipo, e o grafo mostra a mesma aresta nos dois casos, porque ele enxerga o código e não sabe o
que existe no armazenamento. Contar uma projeção como dependente produz um teste que parece provar a
restrição e na verdade observa o efeito da estrutura de origem por baixo dela.

Seguir do candidato até o mapeamento que o liga ao armazenamento — o nome do artefato varia por
stack e não pode ser presumido — e classificar o destino:

- **estrutura-base com integridade declarada** (tabela com chave estrangeira ou constraint
  equivalente no schema): conta como dependente;
- **projeção derivada** (view, view materializada, read model, réplica de leitura): não conta; a
  restrição, se existir, vem da estrutura de origem, e é ela que entra no lugar;
- **armazenamento sem integridade referencial** (documento, chave-valor, event store): o schema não
  restringe nada, então a regra — se existir — é da aplicação. Procurá-la no serviço e manter
  `pendente` enquanto não for localizada, nunca `não se aplica`;
- **não foi possível classificar o destino**: o candidato **continua na lista**, como `pendente`.

**Só descartar candidato com prova positiva de que o destino é projeção derivada.** Não localizar a
constraint não é essa prova — é o limite da busca, e a assimetria é deliberada: contar um dependente
a mais custa um teste que investiga; contar um a menos apaga a restrição de exclusão sem deixar
rastro, e é o erro que fecha a `CAT-07` indevidamente. A definição de uma chave estrangeira costuma
morar longe da criação da tabela — em alteração posterior, em script de release, em ferramenta de
schema fora do repositório —, então não achar no primeiro lugar plausível é rotina, não conclusão.

Convenção do consumidor que encurte essa verificação — anotação de mapeamento, sufixo de nome, pasta
onde as projeções vivem — pertence ao contexto local (`.agents/context/qa-api.md`), não a esta
referência: aqui vale o princípio, que atravessa stacks; lá vale o atalho, que é do produto.

Achando dependente persistido com integridade, `CAT-07` é **aplicável** nos endpoints de exclusão:
criar o dependente, tentar excluir o recurso e caracterizar a resposta. `ON DELETE CASCADE` não
retira a categoria — muda o alvo: em vez de bloqueio, o que se comprova é o efeito em cascata sobre
o dependente.

Serviço que só delega ao DAO **não prova ausência de regra** — prova apenas que a regra não está
naquela camada. Uma restrição de integridade no banco é regra de negócio observável por HTTP, e a
frase "sem regra de negócio, dependência ou transição confirmada" só pode ser escrita depois de
procurar as referências no sentido inverso e não encontrar nenhuma.

**Cenários obrigatórios:**

- cada transição permitida materialmente diferente;
- cada transição proibida confirmada;
- exclusão de recurso referenciado por dependente, quando existir relação no sentido inverso;
- duplicidade e unicidade;
- combinações de condições com resultados distintos;
- preservação operacional de valores imutáveis, derivados e cálculos relevantes durante regras e transições; a tentativa do cliente de controlar esses campos pertence à `CAT-09`;
- ordem de efeitos quando falha parcial puder corromper o estado.

**Como comprovar:** validar resposta e estado anterior/posterior; confirmar transição, preservação, cálculo ou ausência de efeito conforme a regra.

**Quando não se aplica:** análise completa do fluxo comprova que não há regra além da validação estrutural e do fluxo principal.

## 8. Autenticação, autorização e isolamento (`CAT-08`)

**Quando aplicar:** a toda rota pública ou protegida cuja política possa ser confirmada.

**Cenários obrigatórios conforme a política:**

- rota pública sem credencial;
- rota protegida sem credencial;
- credencial deliberadamente inválida;
- credencial expirada, quando houver mecanismo seguro e determinístico;
- usuário autenticado sem a permissão necessária;
- titularidade, tenant ou autorização por propriedade com identidades e massas distintas;
- cada perfil autorizado com comportamento materialmente diferente;
- tentativa de ler recurso alheio, incluindo campos que devem ser ocultados;
- tentativa de alterar recurso alheio e confirmação de que o estado foi preservado;
- ausência de efeito depois de escrita não autorizada.

Sem credencial, credencial inválida e perfil sem permissão são casos diferentes.

Quando a fonte confirmar a permissão exata, usar no caso negativo uma identidade diferencial: válida e igual à autorizada no que for irrelevante, mas sem a permissão alvo. Um perfil sem permissão alguma não prova sozinho que a rota exige `read` em vez de `write`, por exemplo. A massa deve fazer o teste falhar se a permissão da rota for trocada por outra conhecida.

Comprovar a validade desse perfil por um controle positivo independente, exercendo uma capacidade
que ele deve conservar. Em escrita rejeitada, procurar o possível efeito com uma identidade e um
escopo capazes de enxergar onde a gravação indevida ocorreria; consultar apenas outro proprietário
não prova ausência.

**Como comprovar:** usar perfis configurados, validar o resultado confirmado, impedir vazamento e reconsultar o estado com identidade autorizada depois de tentativa bloqueada.

**Quando não se aplica:** `CAT-08` não é integralmente `não se aplica` para endpoint confirmado. Em rota pública, registrar o alvo de acesso sem credencial; marcar apenas perfis, titularidade ou isolamentos comprovadamente inexistentes como `não se aplica`. O mesmo teste pode comprovar `CAT-01` e esse alvo de `CAT-08` quando seus oráculos demonstrarem ambos.

## 9. Campos controlados pelo servidor (`CAT-09`)

**Quando aplicar:** quando o cliente consegue tentar enviar ID, status, papel, tenant, proprietário, auditoria, data/hora, total, cálculo ou outro campo que o servidor deve controlar.

**Cenários obrigatórios:**

- tentar sobrescrever cada campo sensível aceito pelo desserializador ou pelo objeto de entrada;
- tentar elevar privilégio, trocar tenant ou titularidade;
- tentar definir estado, identidade, auditoria ou valor calculado;

**Como comprovar:** validar resposta e reconsultar o recurso para provar que o valor controlado não foi aceito nem persistido indevidamente.

**Quando não se aplica:** análise completa comprova que a entrada é fechada e não contém nem aceita campos controlados pelo servidor.

## 10. Listagem, filtros, ordenação e paginação (`CAT-10`)

**Quando aplicar:** quando o endpoint retorna coleção ou oferece filtro, busca, ordenação, página, tamanho, cursor ou metadados.

**Cenários obrigatórios conforme a capacidade:**

- coleção vazia e não vazia quando ambas puderem ser preparadas;
- forma dos itens, envelope e metadados;
- valores padrão de página, tamanho e ordenação;
- limites válidos e inválidos;
- primeira página, última página e solicitação além da última página;
- cursor válido, inválido e final, quando a paginação usar cursor;
- consistência e ausência de duplicidade ou omissão entre páginas consecutivas com massa estável;
- cada filtro com comportamento distinto, incluindo combinação quando houver interação confirmada;
- ordenação ascendente e descendente com dados que diferenciem a sequência;
- isolamento da coleção por usuário ou tenant.

Não usar uma página arbitrariamente grande como prova de presença ou ausência. Preparar massa identificável e localizar pelos filtros ou chaves corretos.

Preparar dados que diferenciem cada default, filtro e ordenação. Não afirmar que a ausência de filtro retorna todos os estados se a massa não contiver todos os estados aplicáveis, nem afirmar uma ordem quando os valores não distinguirem as sequências.

Para ordenação, usar ao menos dois valores deliberadamente distintos. A massa deve fazer o teste
falhar se `asc` e `desc` forem trocados; coleção unitária, timestamps empatados ou ordenar a própria
resposta sem uma expectativa independente não fecham o alvo.

**Como comprovar:** validar itens, total, página/cursor, ordem e correspondência real dos filtros; não validar somente que o array existe.

**Quando não se aplica:** análise completa comprova que o endpoint não retorna coleção nem oferece essas capacidades.

## 11. Repetição, idempotência e concorrência funcional (`CAT-11`)

**Quando aplicar:** quando uma mutação repetida possui efeito observável, existe chave de idempotência, deduplicação ou contrato explícito de repetição ou concorrência. Não aplicar somente porque uma leitura pode ser chamada mais de uma vez.

Não inferir que repetições criam registros ou IDs distintos apenas porque o router não contém
deduplicação. Quando a decisão estiver em serviço, adapter ou persistência não fornecidos, manter o
alvo bloqueado até obter a fonte.

**Cenários obrigatórios conforme a capacidade:**

- repetir sequencialmente a mesma operação;
- repetir com a mesma chave de idempotência;
- repetir com chave diferente quando o comportamento mudar;
- confirmar que não surgiu efeito duplicado;
- executar concorrência somente quando houver mecanismo seguro, determinístico e comportamento documentado.

**Como comprovar:** comparar resposta e estado após cada tentativa, contar efeitos por chave determinística e validar a semântica confirmada.

**Quando não se aplica:** análise completa comprova que não há regra de repetição, idempotência ou duplicidade aplicável. A falta de confirmação mantém a categoria pendente. Não inventar concorrência em regressão comum; quando a regra existir mas não houver mecanismo seguro, classificar o subcaso como bloqueado.

## 12. Upload e download (`CAT-12`)

**Quando aplicar:** quando o endpoint recebe ou devolve arquivo, stream ou conteúdo binário.

**Cenários obrigatórios para upload conforme o contrato:**

- arquivo sintético válido;
- arquivo ausente;
- arquivo vazio;
- tipo inválido;
- nome ou metadados inválidos, quando possuírem regra própria;
- conteúdo inválido;
- tamanho na fronteira e acima do limite, quando esse limite estiver confirmado;
- estado incompatível e ausência de persistência parcial.

**Cenários obrigatórios para download conforme o contrato:**

- arquivo existente;
- arquivo inexistente;
- arquivo existente, mas não visível para a identidade usada;
- `Content-Type`, `Content-Disposition`, nome, tamanho e conteúdo real;
- isolamento entre recurso pai, usuário ou tenant.

**Como comprovar:** no upload, validar resposta e metadata/arquivo persistidos; no download, validar bytes ou conteúdo, não apenas status e headers; nas rejeições, provar ausência de efeito.

**Quando não se aplica:** análise completa comprova que o endpoint não possui transporte nem resposta de arquivo.

## Evitar dupla contagem e omissões

- **Tipo de campo × estrutura do body:** tipo cobre o valor de um campo; estrutura cobre objeto, array, parser e formato do corpo como um todo.
- **Recurso inexistente × autorização:** inexistência usa um identificador seguramente ausente; autorização usa recurso existente pertencente a outra identidade. Se a política ocultar a existência com a mesma resposta, os cenários continuam distintos.
- **Duplicidade × repetição:** unicidade de dados é regra de negócio; repetir a mesma operação ou chave e observar seus efeitos é idempotência. Cobrir ambos quando as duas regras existirem.
- **Campo controlado × autorização por propriedade:** campo controlado verifica tentativa de injetar ou sobrescrever valor reservado; autorização verifica se uma identidade pode ler ou alterar propriedade de recurso existente.
