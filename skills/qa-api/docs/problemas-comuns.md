# Problemas comuns na QA API

## O Graphify não encontra o backend

Confira o caminho registrado no lock e o script `qa:reindex`. Se o backend mudou de pasta, atualize
o caminho com cuidado antes de gerar o mapa novamente.

## A suíte só valida status HTTP

Um status sozinho raramente prova o comportamento. Inclua o formato da resposta, a regra esperada e,
quando houver escrita, uma consulta que confirme persistência, ausência ou preservação.

## O cleanup não removeu a massa

Verifique se o ID foi registrado logo após a criação e antes das assertions. Não use um registro
compartilhado entre testes como atalho.

## O teste expõe token ou senha no log

Pare a execução e remova a exposição. Requests precisam passar pelo cliente compartilhado, que usa
o logger mascarado. Nunca use `cy.log(JSON.stringify(...))` para mostrar uma request completa.

## Não sei se é defeito do produto

Mantenha a diferença entre fato e hipótese. Se há falha de execução, investigue os logs sanitizados,
a resposta observada e o contrato confirmado; registre um ticket somente com evidência forte de defeito.
