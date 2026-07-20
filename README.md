# Catálogo de skills de QA

Este repositório é o lugar oficial onde o time de Qualidade mantém e distribui as skills usadas nas
automações.

## Documentação completa

O portal MkDocs contém arquitetura, diagramas, guias operacionais, segurança, releases, cálculo de
impacto e resolução de problemas.

```powershell
python -m pip install -r requirements-docs.txt
npm run docs:serve
```

Para validar links e navegação:

```powershell
npm run docs:build
```

`docs:serve` abre automaticamente o portal no navegador após o primeiro build.

Comece em [`docs/index.md`](docs/index.md).

A ideia é simples:

1. as skills são alteradas somente aqui;
2. o arquivo central `consumers.json` informa quais skills cada projeto utiliza;
3. o sincronizador copia somente essas skills e suas dependências para o projeto;
4. a pipeline abre um Merge Request com a atualização nos consumidores afetados.

Não é um plugin, pacote npm ou submodule.

## O que existe neste repositório

| Arquivo ou pasta | Para que serve |
| --- | --- |
| `skills/` | Conteúdo oficial das skills. É onde o time normalmente trabalha. |
| `catalog.json` | Lista as skills e informa as dependências entre elas. |
| `consumers.json` | Lista os projetos consumidores e as skills usadas por cada um. |
| `scripts/sincronizar-skills.mjs` | Faz a cópia seletiva, confere hashes e calcula impacto. Normalmente não precisa ser editado. |
| `scripts/publicar-atualizacoes.mjs` | Cria branches e MRs nos consumidores quando a publicação estiver habilitada. |
| `tests/` | Garante que a sincronização continue funcionando. |
| `docs/` | Contém o guia prático e a explicação técnica do sincronizador. |
| `package.json` e `package-lock.json` | Registram os comandos e dependências Node. O npm usa esses arquivos automaticamente. |
| `mkdocs.yml` e `requirements-docs.txt` | Configuram o portal de documentação em tema claro/escuro. |
| `.gitlab-ci.yml` | Valida MR e `master`, oferece a release manual e publica MRs na pipeline da tag. |
| `.gitignore` | Evita que arquivos locais ou gerados sejam enviados ao Git. |

## Exemplo simples

Se um projeto usar somente `qa-api`, seu cadastro central será:

```json
{
  "projectPath": "grupo/projeto-api-automation",
  "defaultBranch": "develop",
  "skills": ["qa-api"]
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

Para simular localmente quais consumidores receberiam uma atualização:

```bash
npm run simular-publicacao -- --versao v1.2.0 --commit local
```

O comando de sincronização manual está explicado no [guia prático](docs/guia-pratico.md).
Quem precisar alterar o script pode consultar
[como o sincronizador funciona](docs/entendendo-o-sincronizador.md).

## Situação atual

- Fase 1: catálogo central e sincronização local prontos.
- Fase 2: CRM cadastrado como primeiro projeto consumidor.
- Fase 3: publicador em operação com service account, tag protegida e MR automático.
- Fase 4: identificar APIs ainda sem testes.

Nenhum token deve ser salvo neste repositório. As configurações sensíveis do GitLab serão
feitas manualmente na Fase 3.

Consulte o [guia de publicação automática](docs/publicacao-automatica.md) antes de habilitar o job.

## Origem inicial

As skills atuais foram copiadas de `.agents/skills` do projeto
`crm-backend-e2e-cypress`, branch `branchMarcos`, commit
`716fd5bae49a61461cf827841c6ad9918b57685d`. Os 83 arquivos foram comparados por hash após a
cópia.
