# Conceitos essenciais

Os nomes abaixo aparecem em código, documentação, pipeline e conversas do time. Entender a
diferença entre eles evita quase toda confusão operacional.

## Skill

Uma **skill** é um conjunto versionado de instruções, referências, exemplos e ferramentas que ajuda
uma IA a executar um trabalho seguindo o padrão da Qualidade. `qa-api`, por exemplo, explica como
analisar contrato e backend e como criar testes Cypress de API.

Uma skill não é executada sozinha pela pipeline. Ela é conteúdo que fica disponível dentro do
projeto onde a IA trabalha.

## Catálogo central

É este repositório. Ele contém a cópia oficial de todas as skills e dois cadastros:

- `catalog.json`: quais skills existem e de quais dependem;
- `consumers.json`: quais projetos usam quais skills.

## Projeto consumidor

É um repositório de automação que recebe uma cópia gerenciada das skills em `.agents/skills`.
Exemplo: `crm-backend-e2e-cypress`.

O consumidor não precisa saber onde cada arquivo nasceu. Para GitLab Duo, Codex ou Claude, a skill
está local no próprio repositório.

## Dependência

Uma skill pode precisar de outra para funcionar. Hoje a cadeia é:

```mermaid
flowchart LR
    G[graphify] --> A[qa-api]
    A --> F[qa-api-fuzz]
```

Se o consumidor pede `qa-api-fuzz`, o sincronizador inclui automaticamente `qa-api` e `graphify`.
O consumidor declara apenas o que usa diretamente.

## Sincronizador

É o script local `scripts/sincronizar-skills.mjs`. Ele valida cadastros, resolve dependências,
copia diretórios, calcula hashes, gera o lock e compara versões instaladas. Ele não chama a API do
GitLab.

## Publicador

É `scripts/publicar-atualizacoes.mjs`. Ele recebe um plano de impacto e, quando autorizado, usa o
token da service account para clonar consumidores, criar branches, fazer push e abrir MRs.

## Release e tag

Uma release é uma versão imutável do catálogo, identificada por tag SemVer como `v1.2.1`.
O publicador trabalha com tags, não com qualquer commit solto da `master`.

## Lock

`.agents/skills.lock.json` é o recibo da instalação. Ele registra:

- catálogo e consumidor;
- release e commit exatos;
- skills resolvidas;
- se cada skill foi direta ou dependência;
- quantidade de arquivos e SHA-256.

Não edite esse arquivo manualmente. Consulte [Lock, hashes e integridade](integridade-e-lock.md).

## Service account

É a identidade não humana `QA Skills Bot`. Ela não usa e-mail e senha como uma pessoa; autentica
com token e recebe somente o papel `Developer` nos consumidores autorizados.

## Skill genérica, perfil e peculiaridade de produto

Esta separação é importante:

| Necessidade | Onde deve ficar |
| --- | --- |
| Regra válida para qualquer API | `skills/qa-api`. |
| Massa, rota ou comportamento específico do CRM | Projeto consumidor. |
| Configuração de fuzzing do produto | `.agents/config/qa-api-fuzz/profiles`. |
| Uma metodologia realmente diferente e reutilizável | Nova skill no catálogo. |

Evite criar `qa-api-crm`, `qa-api-ressus` ou outra cópia completa só porque um produto tem uma
peculiaridade. Primeiro tente representar a diferença em configuração, profile ou documentação
local. Uma skill especializada só faz sentido quando o fluxo é realmente distinto e reutilizável.

## Fonte oficial versus cópia gerada

```text
qa-agent-skills/skills/qa-api/        <- fonte oficial, editável

crm-backend-e2e-cypress/
└── .agents/skills/qa-api/            <- cópia gerada, não editar à mão
```

Se alguém editar a cópia gerada, a verificação de hashes detecta a divergência. A correção deve ser
feita na origem central e distribuída por uma nova release.
