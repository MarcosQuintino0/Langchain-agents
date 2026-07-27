# Conceitos essenciais

Os nomes abaixo aparecem em código, documentação, pipeline e conversas do time. Entender a
diferença entre eles evita quase toda confusão operacional.

## Skill

Uma **skill** é um conjunto versionado de instruções, referências, exemplos e ferramentas que ajuda
uma IA a executar um trabalho seguindo o padrão da Qualidade. Para ver o que cada skill do catálogo
faz, veja [Conhecer as skills](skills/index.md).

Uma skill não é executada sozinha pela pipeline. Ela é conteúdo que fica disponível dentro do
projeto onde a IA trabalha.

### Partes comuns de uma skill

| Parte | Significado |
| --- | --- |
| `SKILL.md` | Entrada e roteamento da capacidade. |
| `references/` | Instruções detalhadas carregadas quando um fluxo precisa delas. |
| `assets/` | Templates, schemas e outros arquivos usados na saída. |
| `scripts/` | Ferramentas determinísticas executáveis. |
| `evals/` | Cenários e fixtures para avaliar regressões da skill. |
| `agents/openai.yaml` | Nome, resumo e prompt inicial da interface. |

Nem toda skill precisa de todas essas pastas.

## Catálogo central

É este repositório. Ele contém a cópia oficial de todas as skills e dois cadastros:

- `catalog.json`: quais skills existem e de quais dependem;
- `consumers.json`: quais projetos usam quais skills.

## Projeto consumidor

É um repositório de automação que recebe uma cópia gerenciada das skills em `.agents/skills`. Os
projetos cadastrados hoje estão em `consumers.json`.

O consumidor não precisa saber onde cada arquivo nasceu. Para GitLab Duo, Codex ou Claude, a skill
está local no próprio repositório.

## Dependência

Uma skill pode precisar de outra para funcionar. O consumidor declara apenas o que usa diretamente;
o sincronizador resolve e instala a cadeia completa antes da skill principal. Veja o grafo de
dependências atual em [Catálogo e dependências](catalogo-e-dependencias.md).

## Sincronizador

É o script local `scripts/sincronizar-skills.mjs`. Ele valida cadastros, resolve dependências,
copia diretórios, calcula hashes, gera o lock e compara versões instaladas. Ele não chama a API do
GitLab.

## Publicador

É `scripts/publicar-atualizacoes.mjs`. Ele recebe um plano de impacto e, quando autorizado, usa o
token da service account para clonar consumidores, criar branches, fazer push e abrir MRs.

## Release e tag

Uma release é uma versão imutável do catálogo, identificada por tag SemVer como `v1.4.0`.
O publicador trabalha com tags, não com qualquer commit solto da `master`.

## Lock

`.agents/skills.lock.json` é o recibo da instalação. Ele registra:

- catálogo e consumidor;
- release e commit exatos;
- skills resolvidas;
- se cada skill foi direta ou dependência;
- quantidade de arquivos e SHA-256.
- paths da fonte que foram excluídos do pacote instalado.

Não edite esse arquivo manualmente. Consulte [Lock, hashes e integridade](integridade-e-lock.md).

## Service account

É a identidade não humana `QA Skills Bot`. Ela não usa e-mail e senha como uma pessoa; autentica
com token e recebe somente o papel `Developer` nos consumidores autorizados.

## Skill genérica, perfil e peculiaridade de produto

Esta separação é importante:

| Necessidade | Onde deve ficar |
| --- | --- |
| Regra válida para qualquer produto | `skills/<nome-da-skill>` no catálogo. |
| Orientação de IA específica de um produto | `.agents/context/<nome-da-skill>.md` no consumidor. |
| Massa, rota ou configuração executável | Código ou configuração do consumidor. |
| Configuração que a skill lê em runtime | `.agents/config/<nome-da-skill>/` no consumidor. |
| Uma metodologia realmente diferente e reutilizável | Nova skill no catálogo. |

Evite criar uma cópia completa da skill com o nome do produto só porque ele tem uma peculiaridade.
Primeiro tente representar a diferença em configuração ou contexto local. Uma skill especializada só
faz sentido quando o fluxo é realmente distinto e reutilizável.

Veja [Contexto local dos produtos](contexto-local-dos-produtos.md) para a estrutura, a descoberta
por diferentes IAs e a ordem de decisão entre regra corporativa e peculiaridade local.

## Fonte oficial versus cópia gerada

```text
qa-agent-skills/skills/skill-a/          <- fonte oficial, editável

projeto-automation/
└── .agents/skills/skill-a/              <- cópia gerada, não editar à mão
```

Se alguém editar a cópia gerada, a verificação de hashes detecta a divergência. A correção deve ser
feita na origem central e distribuída por uma nova release.
