# Como usar

Você não precisa decorar os arquivos internos. Diga qual é a tarefa, o escopo, as fontes disponíveis
e os limites do ambiente. A skill escolhe o fluxo apropriado.

## Antes do primeiro pedido

Confirme:

- `qa-api` e `graphify` existem em `.agents/skills/`;
- o projeto possui Cypress compatível com o trabalho pedido;
- o contrato aprovado e o backend correto estão acessíveis quando houver criação/ampliação;
- `.agents/state/qa-api/` está no `.gitignore`;
- nenhuma credencial será escrita no prompt ou no repositório.

Veja os detalhes em [Instalação e configuração](configuracao.md).

## Preparar um projeto

```text
Use $qa-api para preparar este repositório para testes Cypress de API. Preserve as convenções
existentes, valide o backend em ../backend com Graphify e não crie ainda suítes de recursos. Não
atualize a versão do Cypress nem instale dependências sem explicar a necessidade.
```

Resultado esperado:

- inspeção do projeto atual;
- validação do backend/Graphify;
- cópia somente dos `preparationFiles` necessários;
- configuração sem secrets;
- lista clara de lacunas e comandos executados.

Preparar não significa criar automaticamente specs de clientes, pedidos ou outro recurso.

## Criar a primeira suíte

```text
Use $qa-api para criar os testes oficiais da API de clientes. Use docs/openapi.yaml como fonte
normativa e confirme a implementação pelo backend indexado. Selecione cenários por risco, não gere
o catálogo inteiro. Execute os testes seguros e qa-check ao final.
```

Um pedido melhor informa também:

- recurso ou endpoints no escopo;
- localização do OpenAPI/requisito;
- localização do backend;
- ambiente permitido;
- se mutações são autorizadas;
- mecanismo de credenciais já existente.

## Ampliar cobertura

```text
Use $qa-api para ampliar a suíte de pedidos com o cancelamento PATCH /orders/{id}/cancel. Preserve
os testes existentes, valide o índice Graphify antes de editar, crie somente a massa desta execução
e prove o cleanup. Não altere endpoints fora desse escopo.
```

Adicionar endpoint, cenário ou cobertura usa o fluxo de criação, mesmo quando já existe uma suíte.

## Revisar sem editar

```text
Use $qa-api para revisar, sem editar, os testes da API de pagamentos. Priorize contrato inventado,
status flexível, oráculos fracos, vazamento de segredo, autorização, efeitos colaterais e cleanup.
Cite arquivo e linha em cada achado e informe a confiança.
```

A frase “sem editar” deixa o limite explícito. O comportamento padrão de revisão também é somente
leitura.

## Revisar e corrigir

```text
Use $qa-api para revisar e corrigir as duas specs da API de notas. O OpenAPI aprovado contém todas
as expectativas desses cenários. Não amplie cobertura, não instale dependências e execute qa-check
depois das correções.
```

Se a correção precisar descobrir uma nova expectativa, endpoint ou cenário, a skill migra para o
fluxo de criação e aplica o gate Graphify.

## Analisar uma execução

```text
Use $qa-api para analisar este report Cypress sem modificar arquivos. Separe defeito do teste,
produto, ambiente e infraestrutura. Para cada problema, informe evidência, severidade, confiança e
o que falta para confirmar a causa.
```

Um report verde não prova qualidade. A análise também procura teste pulado, assertion ausente,
status permissivo e efeito colateral não verificado.

## Validar uma suíte com os scripts

Consulte primeiro a ajuda:

```bash
node .agents/skills/qa-api/scripts/qa-check.mjs --help
node .agents/skills/qa-api/scripts/qa-report.mjs --help
```

Exemplo para `users`:

```bash
node .agents/skills/qa-api/scripts/qa-check.mjs --api users
node .agents/skills/qa-api/scripts/qa-report.mjs --api users --open
```

O comportamento é diferente:

- `qa-check` é gate e retorna código 1 quando encontra violações;
- `qa-report` gera uma visão estática e não falha apenas por alertas;
- o report vai para `.agents/state/qa-api/reports/users/coverage.json` e `coverage.html`;
- a pasta de estado precisa estar ignorada pelo Git.

## Validar ou atualizar Graphify

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
```

Se o check indicar índice ausente ou desatualizado e houver autorização:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend
```

Não use outro backend “parecido” para fazer o gate passar.

## Exemplo completo de pedido

```text
Use $qa-api para criar os testes da API de perfis.

Escopo: POST /profiles e GET /profiles/{id}.
Contrato aprovado: docs/openapi.yaml.
Backend: ../profile-service, somente leitura.
Ambiente: QA isolado; criação e exclusão estão autorizadas.
Credenciais: já configuradas pelo mecanismo seguro do projeto.

Valide Graphify antes de editar. Não invente mensagens. Use uma massa única por execução, registre
o ID antes das assertions, confirme persistência por GET e remova somente o recurso criado. Rode os
testes seguros, qa-check e qa-report. Relate o que não puder executar.
```

## O que revisar antes de aceitar a entrega

- [ ] O escopo pedido foi respeitado.
- [ ] Cada expectativa possui fonte ou foi marcada como não confirmada.
- [ ] Cada teste possui uma categoria primária.
- [ ] Status exatos não foram trocados por listas permissivas.
- [ ] Mutações têm prova de estado e cleanup.
- [ ] Nenhum segredo apareceu no diff ou no log.
- [ ] `qa-check` foi executado nas specs alteradas.
- [ ] Comandos não executados foram informados com motivo.
- [ ] Um defeito do produto permaneceu visível, sem enfraquecer a assertion.
