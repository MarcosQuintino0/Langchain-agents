# Criar a primeira suíte

## Antes de escrever código

Comece confirmando o que a API realmente faz. Não deduza um status ou uma mensagem apenas porque
parecem “padrão”.

```text
1. Atualizar o mapa do backend
2. Localizar a rota e o código relacionado
3. Confirmar o contrato no backend
4. Decidir quais cenários fazem sentido
5. Criar a suíte e validar
```

## Passo a passo

### 1. Verifique o mapa do backend

```bash
npm run qa:reindex:check
```

Se o check indicar que o mapa está desatualizado, execute:

```bash
npm run qa:reindex
```

### 2. Peça a criação com um objetivo claro

```text
Crie testes para a API pedidos.
Confirme o contrato no backend, monte a matriz de cenários e não invente regras.
```

### 3. Observe onde cada parte fica

```text
cypress/e2e/apis/pedidos/
├── crud.cy.js          # fluxo principal e recurso inexistente
├── validacoes.cy.js    # campos obrigatórios, limites e tipos
├── seguranca.cy.js     # acesso sem token ou com credencial inválida
└── _support/           # cliente, payload, asserts e cleanup
```

Os caminhos HTTP ficam em `cypress/support/api/rotas.js`. O arquivo `_support/api.js` apenas usa
essas rotas para montar as operações do recurso.

### 4. Garanta massa e cleanup

Todo registro criado pelo teste precisa ser registrado para limpeza antes das assertions finais.
Assim, até um teste que falha no meio do caminho não deixa dados esquecidos no ambiente.

### 5. Valide antes de entregar

```bash
npm run lint
npm run qa:cobertura
```

!!! warning
    Executar Cypress pode criar ou remover registros. Verifique ambiente, credenciais e autorização
    antes de usar `npm run cy:run`.

## Um bom teste responde a uma pergunta

Em vez de “a rota funciona”, prefira algo observável:

```text
deve cadastrar pedido e persistir o número e o status
deve retornar 400 quando o cliente não for informado
deve bloquear exclusão sem autenticação sem remover o pedido
```

Os títulos explicam a intenção; as assertions precisam provar exatamente o que o título promete.
