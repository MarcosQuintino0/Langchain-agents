# QA API

A skill `qa-api` orienta a IA a criar e revisar testes Cypress para todos os endpoints de uma API. Ela combina leitura do backend local, mapa do Graphify, catálogo de testes em português, oráculos fortes e padrões de código rastreáveis.

## Resultado esperado

Uma entrega completa deve:

- inventariar todos os endpoints do escopo antes de codificar;
- entender campos, validações, acesso, regras, estados e efeitos;
- aplicar as 12 áreas do catálogo a cada endpoint;
- criar testes que validem resposta e estado, não apenas status;
- escrever títulos claros, manter as fases do teste compreensíveis e ligar cada subcaso ao `it` correspondente;
- proteger credenciais, massa e ambiente;
- executar os testes seguros e informar bloqueios reais.

## Princípio central

O catálogo define **o que testar**. Os oráculos definem **como comprovar**. Os padrões Cypress definem **como expressar** o teste de forma legível e rastreável.

Uma assertion como `status < 500` pode detectar instabilidade, mas não comprova o comportamento funcional. Fluxos de escrita precisam verificar persistência; rejeições precisam verificar ausência de efeito; segurança precisa verificar identidade e isolamento.

## Limites

A skill não é destinada a fuzzing, carga, performance ou UI. Para fuzzing e property-based testing, use `qa-api-fuzz`.

Veja também:

- [Como funciona](como-funciona.md)
- [Catálogo de testes](catalogo-de-testes.md)
- [Como usar](como-usar.md)
- [Cobertura e oráculos](cobertura.md)
- [Replay de falhas](replay.md)
- [Graphify](graphify.md)

:material-feather: Criado e mantido por **Marcos Quintino**
{: .skill-credit }
