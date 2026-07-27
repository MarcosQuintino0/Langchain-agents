# QA API Fuzz

Use esta skill para fuzzing investigativo de APIs. Ela cria e executa perfis rastreáveis, usando
OpenAPI quando disponível, a `qa-api`, Graphify, o backend real, schemas Cypress e contratos JSDoc.

Ela não substitui os testes oficiais Cypress da `qa-api`: findings precisam de replay e oráculo
confirmado antes de serem promovidos para uma suíte.

## Quando usar

- investigar entradas inesperadas ou comportamentos de robustez;
- criar ou manter um Fuzz Profile de uma API;
- executar o modo smoke seguro de um profile já aprovado;
- reproduzir um finding registrado.

Leia [Como usar](como-usar.md) antes de executar modos que possam alterar dados.

:material-feather: Criado e mantido por **Marcos Quintino**
{: .skill-credit }
