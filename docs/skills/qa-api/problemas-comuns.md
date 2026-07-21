# Problemas comuns

## A skill pede Graphify antes de criar testes

O fluxo oficial exige um mapa atual do backend. Execute `qa:reindex:check` e, quando autorizado,
`qa:reindex`. Se não for possível, informe o bloqueio em vez de substituir o gate silenciosamente.
Esse gate vale para criação, ampliação de cobertura e refatoração que dependa da implementação. Uma
correção estreita, autorizada e integralmente resolvida por contrato local aprovado não vira criação
apenas porque reorganiza ou fortalece testes existentes.

Veja os comandos e artefatos em [Graphify e reindexação](graphify.md).

## O status real difere do OpenAPI

Não altere o teste para acompanhar automaticamente a implementação. Preserve a fonte normativa,
registre a divergência e confirme se o contrato está desatualizado ou se existe defeito do produto.

## `qa-check` reprova um teste com duas categorias

Cada cenário lógico possui uma única categoria primária. Divida o teste quando ele comprovar oráculos
independentes; use tags secundárias apenas para finalidade operacional.

## Cleanup remove dados de outra execução

Não faça varredura por prefixo compartilhado. Use namespace por execução e IDs registrados. Recuperação
de resíduos antigos deve ser uma operação separada e autorizada.

## O report marca `@bug`

Confirme que houve execução real ou evidência documentada equivalente, que a expectation correta
continua no teste e que a evidência está rastreável. `@bug` não é placeholder e não serve para tornar
um comportamento incorreto estável.

## Credenciais aparecem no Command Log

Interrompa o compartilhamento do artefato, revogue o segredo se necessário e corrija o cliente para usar
`log: false` e sanitização antes de nova execução.

## `qa-report` recusa gerar o HTML

Quando o destino está sob `.agents/state/qa-api/`, o script confirma que a pasta não está rastreada e
está ignorada pelo Git. Adicione `.agents/state/qa-api/` ao `.gitignore`, remova qualquer estado que
tenha sido incluído no índice e execute novamente. Não escolha uma pasta versionada só para contornar
essa proteção.

## O template ainda contém `__CONFIRMAR_*__`

O placeholder é um bloqueio intencional. Confirme o valor numa fonte aprovada, adapte o arquivo ou
remova o cenário que não se aplica. Não substitua por um valor genérico e não aceite múltiplos statuses
para evitar a decisão contratual.
