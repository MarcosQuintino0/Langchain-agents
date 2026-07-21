# Catálogo de skills de QA

Este repositório é a fonte oficial das skills usadas pelo time de Qualidade. Aqui o time escreve,
valida, versiona e distribui as skills para os projetos de automação.

> Se você chegou agora, não precisa entender os scripts internos. Comece pelo portal e pelo roteiro
> de primeiros passos.

## Comece em cinco minutos

Na raiz do repositório:

```powershell
npm ci --no-audit --no-fund
python -m pip install -r requirements-docs.txt
npm run validar
npm run docs:serve
```

O último comando abre a documentação local no navegador. Também é possível começar diretamente em
[`docs/index.md`](docs/index.md).

## A ideia mais simples possível

```text
skills/                 origem oficial das skills
catalog.json            diz quais skills existem e de quais dependem
consumers.json          diz quais projetos recebem quais skills
       │
       ▼
.agents/skills/         cópia instalada no projeto consumidor
```

O nome correto do cadastro é **`consumers.json`, no plural**. Não existe `consumer.json` neste
projeto.

Uma atualização oficial segue este caminho:

1. a skill é alterada neste repositório;
2. as validações e os testes são executados;
3. uma release SemVer é criada depois do merge;
4. a pipeline calcula os consumidores afetados;
5. o bot abre uma branch e um Merge Request em cada consumidor selecionado;
6. uma pessoa revisa e decide o merge.

O código do publicador não faz merge e não envia commit diretamente para a branch de destino.

## Para onde ir

| Eu quero... | Leia... |
| --- | --- |
| Entender o projeto do zero | [Primeiros passos](docs/primeiros-passos.md) |
| Entender ou usar a `qa-api` | [Guia da QA API](docs/skills/qa-api/index.md) |
| Criar uma skill, como `qa-frontend` | [Adicionar uma nova skill](docs/adicionar-nova-skill.md) |
| Atualizar uma skill ou consumidor | [Guia prático](docs/guia-pratico.md) |
| Entender release, bot e MR | [Publicação automática](docs/publicacao-automatica.md) |
| Investigar uma falha | [Resolução de problemas](docs/resolucao-problemas.md) |

## Arquivos que você precisa reconhecer

| Arquivo ou pasta | Para que serve |
| --- | --- |
| `skills/` | Conteúdo que orienta a IA e recursos usados durante o trabalho. |
| `catalog.json` | Cadastro das skills, dependências e exclusões de distribuição. |
| `consumers.json` | Cadastro dos projetos consumidores, branches e skills diretas. |
| `docs/` | Manual humano publicado pelo MkDocs; não é copiado para consumidores. |
| `scripts/` | Sincronização, impacto, release e publicação. |
| `tests/` | Testes do catálogo, dos scripts e das skills. |
| `.gitlab-ci.yml` | Pipeline de validação, impacto, release e publicação. |
| `mkdocs.yml` | Menu e configuração do portal. |

## Comandos seguros do dia a dia

```powershell
npm run validar
npm test
npm run docs:build
```

Esses comandos locais não abrem Merge Requests e não publicam tags. Para simular uma publicação,
gere primeiro o plano de impacto e depois execute o simulador conforme o
[guia da pipeline](docs/pipeline-e-impacto.md).

## Um detalhe importante sobre a `qa-api`

A fonte da `qa-api` contém recursos de execução e materiais de avaliação. O `catalog.json` exclui
`evals/**` da distribuição. Portanto:

- `SKILL.md`, `agents/openai.yaml`, `references/`, `assets/` e `scripts/` chegam ao consumidor;
- `evals/` fica somente neste catálogo para desenvolvimento e validação central;
- a lista e os hashes dessa projeção são registrados no lock do consumidor.

Nenhum token ou credencial deve ser salvo neste repositório.
