# Catálogo e dependências

`catalog.json` é o mapa oficial das skills. Ele informa caminho, dependências e projeção de
distribuição, mas não decide quais projetos receberão cada skill — essa decisão fica em
`consumers.json`.

!!! note "Os exemplos desta página são fictícios"
    `skill-a`, `skill-b` e `skill-c` não existem: elas ilustram o mecanismo sem depender de como o
    catálogo está hoje. Para ver as skills reais e suas dependências, abra o `catalog.json` na raiz
    do repositório ou rode `npm run validar`.

## Formato

```json
{
  "schemaVersion": 1,
  "projectPath": "grupo/subgrupo/qa-agent-skills",
  "skills": {
    "skill-a": {
      "path": "skills/skill-a",
      "dependencies": []
    },
    "skill-b": {
      "path": "skills/skill-b",
      "dependencies": ["skill-a"]
    },
    "skill-c": {
      "path": "skills/skill-c",
      "dependencies": ["skill-b"]
    }
  }
}
```

| Campo | Significado |
| --- | --- |
| `schemaVersion` | Versão do formato do arquivo. |
| `projectPath` | Caminho deste repositório no GitLab, usado para conferir a origem do lock. |
| `path` | Onde a skill está, sempre dentro de `skills/`. |
| `dependencies` | Outras skills sem as quais esta não funciona. |
| `distribution` | Opcional. O que não deve ser copiado para o consumidor. |

## Como as dependências se encadeiam

Uma skill declara apenas o que precisa diretamente. A cadeia completa é resolvida pelo
sincronizador:

```mermaid
flowchart LR
    A[skill-a<br/>não depende de ninguém]
    B[skill-b<br/>depende de skill-a]
    C[skill-c<br/>depende de skill-b]

    A --> B --> C
```

| Skill solicitada pelo consumidor | Resultado instalado, em ordem |
| --- | --- |
| `skill-a` | `skill-a` |
| `skill-b` | `skill-a`, `skill-b` |
| `skill-c` | `skill-a`, `skill-b`, `skill-c` |

O consumidor não repete dependências. Declarar `skill-c` já traz a cadeia inteira, e a dependência
sempre é instalada antes de quem depende dela.

Declare `dependencies` somente quando a skill realmente não funcionar sem a outra, e **não repita
dependência transitiva**: `skill-c` declara apenas `skill-b`, nunca `skill-a` junto.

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
    START[Consumidor pede skill-c] --> C[Visitar skill-c]
    C --> B[Visitar skill-b]
    B --> A[Visitar skill-a]
    A --> OUT1[Adicionar skill-a]
    OUT1 --> OUT2[Adicionar skill-b]
    OUT2 --> OUT3[Adicionar skill-c]
```

## Fonte e distribuição

Uma skill pode conter materiais úteis somente para desenvolvimento central. A propriedade opcional
`distribution.exclude` remove esses caminhos do pacote instalado sem apagá-los da fonte:

```text
skills/skill-b/evals/**                 permanece no catálogo e na CI
.agents/skills/skill-b/evals/**         não é criado no consumidor
.agents/skills/skill-b/references/**    continua distribuído
```

Os padrões aceitos são caminhos POSIX exatos, como `development-only.json`, ou uma subárvore
terminada em `/**`, como `evals/**`. Globs genéricos, paths absolutos, `..`, barras invertidas,
duplicações e exclusão de `SKILL.md` são rejeitados. Cada padrão também precisa corresponder a pelo
menos um arquivo real, evitando configurações que pareçam funcionar mas tenham erro de digitação.

O sincronizador calcula o hash da mesma projeção usada na cópia e registra a lista `excluded` no
`skills.lock.json`. Assim, a verificação confirma tanto os bytes instalados quanto a regra de
empacotamento usada.

!!! danger "Nunca exclua um script que o `SKILL.md` manda executar"
    Ele continua existindo aqui e some no pacote do consumidor. O comando falha lá com
    `Cannot find module` enquanto a validação passa verde aqui. Script citado como comando é
    runtime, não material de desenvolvimento.

## Propagação de impacto

Dependência também influencia distribuição: se `skill-a` muda, tudo que depende dela pode mudar.

| Arquivo alterado | Skills impactadas |
| --- | --- |
| Arquivo distribuível em `skills/skill-c/...` | `skill-c` |
| Arquivo distribuível em `skills/skill-b/...` | `skill-b`, `skill-c` |
| Arquivo distribuível em `skills/skill-a/...` | `skill-a`, `skill-b`, `skill-c` |
| Arquivo excluído por `distribution.exclude` | Nenhuma; permanece somente na CI central |
| `catalog.json` | Todas |
| Sincronizador central | Todas, pois o resultado gerado pode mudar |

O impacto sobe pela cadeia, nunca desce: mexer em `skill-c` não afeta `skill-a`.

## Adicionar uma skill

O procedimento completo, com checklist, está em [Adicionar uma nova skill](adicionar-nova-skill.md).
Aqui, o que importa para este cadastro é a entrada em `catalog.json`:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

E, se ela depender de outra skill:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": ["skill-a"]
}
```

O sincronizador rejeita nome inexistente e ciclo.

## Exemplos de erro detectado

=== "Dependência inexistente"

    ```json
    "dependencies": ["skill-que-nao-existe"]
    ```

    A validação falha antes de copiar qualquer arquivo.

=== "Ciclo"

    ```text
    skill-b -> skill-a -> skill-b
    ```

    O sincronizador interrompe a resolução; não existe uma ordem segura de instalação.

=== "Path inseguro"

    ```json
    "path": "../outro-repositorio"
    ```

    Paths que saem da raiz e links simbólicos são rejeitados.

=== "Exclusão inválida"

    ```json
    "distribution": { "exclude": ["../evals/**"] }
    ```

    Exclusões só podem apontar para caminhos relativos dentro da própria skill.

=== "Dependência transitiva repetida"

    ```json
    "skill-c": { "path": "skills/skill-c", "dependencies": ["skill-b", "skill-a"] }
    ```

    Não é rejeitado, mas é ruído: `skill-a` já vem por `skill-b`. Declare só a dependência direta.
