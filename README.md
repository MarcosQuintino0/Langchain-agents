# Catálogo de skills de QA

Este repositório é o lugar oficial onde o time de Qualidade mantém as skills usadas nas
automações.

A ideia é simples:

1. as skills são alteradas somente aqui;
2. cada projeto de automação informa quais skills utiliza;
3. o sincronizador copia somente essas skills e suas dependências para o projeto;
4. futuramente, o GitLab abrirá um Merge Request com essa atualização.

Não é um plugin, pacote npm ou submodule.

## O que existe neste repositório

| Arquivo ou pasta | Para que serve |
| --- | --- |
| `skills/` | Conteúdo oficial das skills. É onde o time normalmente trabalha. |
| `catalog.json` | Lista as skills e informa as dependências entre elas. |
| `consumers.json` | Lista os projetos que poderão receber atualizações. Por enquanto é apenas um cadastro. |
| `scripts/sincronizar-skills.mjs` | Faz a cópia seletiva, confere hashes e calcula impacto. Normalmente não precisa ser editado. |
| `tests/` | Garante que a sincronização continue funcionando. |
| `docs/` | Contém o guia prático e a explicação técnica do sincronizador. |
| `package.json` e `package-lock.json` | Registram os comandos e dependências Node. O npm usa esses arquivos automaticamente. |
| `.gitlab-ci.yml` | Executa validação e testes no GitLab. Ainda não altera outros projetos. |
| `.gitignore` | Evita que arquivos locais ou gerados sejam enviados ao Git. |

## Exemplo simples

Se um projeto pedir somente `qa-api`:

```json
{
  "schemaVersion": 1,
  "catalogProject": "nexdom/tecnologia/qualidade/agentes/qa-agent-skills",
  "requestedSkills": ["qa-api"]
}
```

O sincronizador copia:

```text
.agents/skills/
├── graphify/  <- dependência
└── qa-api/    <- skill solicitada
```

Ele não copia `qa-api-fuzz`, porque essa skill não foi solicitada.

## Comandos usados pelo time

Na primeira utilização:

```bash
npm ci
```

Para conferir o catálogo:

```bash
npm run validar
```

Para executar os testes:

```bash
npm test
```

Para calcular quais skills foram impactadas:

```bash
npm run calcular-impacto
```

O comando de sincronização manual está explicado no [guia prático](docs/guia-pratico.md).
Quem precisar alterar o script pode consultar
[como o sincronizador funciona](docs/entendendo-o-sincronizador.md).

## Situação atual

- Fase 1: catálogo central e sincronização local prontos.
- Fase 2: configurar o CRM como primeiro projeto consumidor.
- Fase 3: criar a identidade do robô e abrir MRs automaticamente.
- Fase 4: identificar APIs ainda sem testes.

Nenhum token deve ser salvo neste repositório. As configurações sensíveis do GitLab serão
feitas manualmente na Fase 3.

## Origem inicial

As skills atuais foram copiadas de `.agents/skills` do projeto
`crm-backend-e2e-cypress`, branch `branchMarcos`, commit
`716fd5bae49a61461cf827841c6ad9918b57685d`. Os 83 arquivos foram comparados por hash após a
cópia.
