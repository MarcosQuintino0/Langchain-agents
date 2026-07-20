# Catálogo e dependências

`catalog.json` é o mapa oficial das skills. Ele informa caminho e dependências, mas não decide quais
projetos receberão cada skill — essa decisão fica em `consumers.json`.

## Formato atual

```json
{
  "schemaVersion": 1,
  "projectPath": "nexdom/tecnologia/qualidade/agentes/qa-agent-skills",
  "skills": {
    "graphify": {
      "path": "skills/graphify",
      "dependencies": []
    },
    "qa-api": {
      "path": "skills/qa-api",
      "dependencies": ["graphify"]
    },
    "qa-api-fuzz": {
      "path": "skills/qa-api-fuzz",
      "dependencies": ["qa-api"]
    }
  }
}
```

## Dependências atuais

```mermaid
flowchart LR
    G[graphify<br/>mapa estrutural do backend]
    A[qa-api<br/>padrão de testes Cypress]
    F[qa-api-fuzz<br/>fuzzing investigativo]

    G --> A --> F
```

| Skill solicitada | Resultado instalado, em ordem |
| --- | --- |
| `graphify` | `graphify` |
| `qa-api` | `graphify`, `qa-api` |
| `qa-api-fuzz` | `graphify`, `qa-api`, `qa-api-fuzz` |

O consumidor não repete dependências. Declarar `qa-api-fuzz` já inclui a cadeia necessária.

## Como a resolução funciona

O sincronizador faz uma busca em profundidade:

1. recebe a lista direta do consumidor;
2. visita cada dependência;
3. visita as dependências da dependência;
4. adiciona a dependência antes da skill principal;
5. evita duplicação;
6. falha se encontrar ciclo ou nome inexistente.

```mermaid
flowchart TD
    START[Consumidor pede qa-api-fuzz] --> F[Visitar qa-api-fuzz]
    F --> A[Visitar qa-api]
    A --> G[Visitar graphify]
    G --> OUT1[Adicionar graphify]
    OUT1 --> OUT2[Adicionar qa-api]
    OUT2 --> OUT3[Adicionar qa-api-fuzz]
```

## Propagação de impacto

Dependência também influencia distribuição. Se `graphify` muda, tudo que depende dele pode mudar.

| Arquivo alterado | Skills impactadas |
| --- | --- |
| `skills/qa-api-fuzz/...` | `qa-api-fuzz` |
| `skills/qa-api/...` | `qa-api`, `qa-api-fuzz` |
| `skills/graphify/...` | `graphify`, `qa-api`, `qa-api-fuzz` |
| `catalog.json` | Todas |
| Sincronizador central | Todas, pois o resultado gerado pode mudar |

## Adicionar uma skill

Exemplo futuro de frontend:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

Checklist mínimo:

- [ ] diretório `skills/qa-frontend` existe;
- [ ] existe `SKILL.md` válido;
- [ ] dependências estão cadastradas;
- [ ] não há ciclo;
- [ ] `npm run validar` passa;
- [ ] `npm test` passa;
- [ ] documentação da skill está navegável, se possuir `mkdocs.yml`.

## Exemplos de erro detectado

=== "Dependência inexistente"

    ```json
    "dependencies": ["graphify-inexistente"]
    ```

    A validação falha antes de copiar qualquer arquivo.

=== "Ciclo"

    ```text
    qa-api -> graphify -> qa-api
    ```

    O sincronizador interrompe a resolução; não existe uma ordem segura de instalação.

=== "Path inseguro"

    ```json
    "path": "../outro-repositorio"
    ```

    Paths que saem da raiz e links simbólicos são rejeitados.
