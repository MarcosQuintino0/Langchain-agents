# Como usar

## Criar testes para uma API

```text
Use $qa-api para criar testes Cypress completos para todos os endpoints da API <nome>.
O backend está em <caminho> e os testes devem ficar em <caminho>.
```

A IA deve primeiro inventariar os endpoints e depois aplicar o catálogo. Não é necessário fornecer OpenAPI quando o backend está disponível localmente.

## Ampliar uma suíte

```text
Use $qa-api para comparar os testes atuais com o backend e implementar toda cobertura ausente.
```

## Revisar sem alterar

```text
Use $qa-api para revisar esta suíte. Não altere arquivos. Informe endpoints ausentes, categorias não cobertas e oráculos fracos.
```

## Corrigir testes

```text
Use $qa-api para revisar e corrigir os testes desta API. Preserve o comportamento esperado e execute os testes afetados.
```

## Informações úteis

Quando possível, informe:

- raiz do backend;
- destino dos testes;
- comando Cypress;
- ambiente de teste permitido;
- forma segura de obter credenciais;
- recorte da API, se não for a aplicação inteira.

Essas informações podem ficar em `.agents/context/qa-api.md` no consumidor. A ausência desse arquivo não impede o uso da skill.

## Como avaliar a entrega

Confirme que a resposta final informa:

- inventário de endpoints;
- checklist compacto por endpoint e categoria, expandindo todos os subcasos aplicáveis e informando
  fonte, oráculo, camada-alvo, camada exercitada e limites;
- spec e título exato para cada item coberto;
- testes executados e resultados;
- persistência ou ausência de efeito nas mutações;
- cabeçalhos curtos, títulos descritivos, mensagens diagnósticas nos `expect` e AAA nos fluxos complexos;
- perfis diferenciais que provem a permissão exata, quando houver permissões adjacentes;
- specs-base aplicáveis e somente capacidades reais quando não havia padrão coerente no consumidor;
  em recurso CRUD protegido, isso exige `crud.cy.js`, `validacoes.cy.js` e `seguranca.cy.js`;
- client HTTP compartilhado, rotas centralizadas, factories somente de entrada, helpers de
  setup/cleanup, assertions nomeadas e AJV quando houver contrato confirmado;
- resultados de Prettier e ESLint quando a arquitetura-base foi usada;
- resultado de `scripts/validar-suite-gerada.mjs` quando a arquitetura-base foi usada;
- cleanup e pendências.

Não aceite “cobertura implementada completa” com assertions genéricas, itens pendentes, bloqueados ou prova abaixo da camada-alvo. Não confunda cobertura implementada, cobertura exercitada e suíte aprovada.
Também não aceite categorias inferidas por palavras do título, comportamento sem fonte, specs por
operação introduzidos pela geração nem uma matriz produzida por gerador.
