# Adicionar uma nova skill

Este guia mostra o caminho completo usando `qa-frontend` como exemplo, do nome ao merge. O que
estiver marcado como **obrigatório** reprova a validação; o resto é recomendação do time.

## O que compõe uma skill

Uma skill não é um arquivo só. São três grupos, e o guia passa por todos:

| | Arquivo | Pergunta que responde | Passo |
| --- | --- | --- | :---: |
| **A skill** | `skills/qa-frontend/SKILL.md` | Como a IA executa essa capacidade? | 3 |
| **A documentação** | `docs/skills/qa-frontend/index.md` | O que é essa skill, para uma pessoa? | 6 |
| | `docs/skills/index.md` | Como alguém descobre que ela existe? | 6 |
| | `mkdocs.yml` | Como alguém navega até ela? | 6 |
| **O cadastro** | `catalog.json` | A skill existe e depende de quê? | 5 |
| | `consumers.json` | Qual projeto recebe a skill? *(só se já houver um)* | 7 |

## Antes de criar: é mesmo uma nova skill?

Crie uma skill quando existir uma capacidade diferente e reutilizável. Exemplos:

- testes funcionais de frontend;
- acessibilidade;
- performance;
- análise especializada de contrato.

Não crie uma cópia só porque um produto possui uma rota, header ou regra diferente. Nesse caso, a
peculiaridade normalmente pertence ao projeto consumidor ou a uma configuração local.

```mermaid
flowchart TD
    N[Nova necessidade] --> R{Serve para vários projetos?}
    R -- Não --> L[Configuração ou documentação local]
    R -- Sim --> E{Cabe numa skill existente?}
    E -- Sim --> M[Melhorar a skill existente]
    E -- Não --> S[Criar uma nova skill]
```

## 1. Escolha o nome

O nome segue estas regras:

- de 1 a 64 caracteres;
- somente letras minúsculas, números e hífen;
- sem espaço, `_`, acento ou barra;
- o mesmo nome deve aparecer no diretório, no `catalog.json` e no frontmatter do `SKILL.md`.

| Bom | Ruim | Motivo |
| --- | --- | --- |
| `qa-frontend` | `QA-Frontend` | maiúsculas não são aceitas |
| `qa-a11y` | `qa_a11y` | `_` não é aceito |
| `qa-performance` | `skill frontend` | espaço não é aceito |

Prefira um nome curto que descreva a capacidade. Não use o nome de um produto se a skill for
corporativa.

## 2. Crie a estrutura

Estrutura recomendada para uma skill nova:

```text
skills/qa-frontend/
├── SKILL.md                 # obrigatório
├── agents/
│   └── openai.yaml          # recomendado
├── references/              # opcional: instruções carregadas sob demanda
├── assets/                  # opcional: templates, schemas e arquivos reutilizáveis
├── scripts/                 # opcional: verificações determinísticas
└── evals/                   # opcional: cenários usados para avaliar a skill

docs/skills/qa-frontend/
└── index.md                 # manual para pessoas, fora do pacote da skill

tests/skills/qa-frontend/    # só se a skill distribuir scripts
```

Use arquivos e diretórios reais. O sincronizador rejeita links simbólicos em qualquer parte da
skill, inclusive dentro de uma pasta excluída da distribuição.

### Para que serve cada parte

| Item | Obrigatório? | Função |
| --- | :---: | --- |
| `SKILL.md` | Sim | Diz quando a skill deve ser usada, roteia o fluxo e guarda invariantes essenciais. |
| `agents/openai.yaml` | Recomendado | Nome, descrição curta e prompt inicial exibidos pela interface. Não substitui `SKILL.md`. |
| `references/` | Quando necessário | Procedimentos detalhados que a IA lê somente no fluxo correspondente. |
| `assets/` | Quando necessário | Arquivos usados na saída: templates, schemas, exemplos copiáveis e catálogos. |
| `scripts/` | Quando necessário | Trabalho repetível que deve produzir o mesmo resultado, como lint ou relatório. |
| `evals/` | Quando necessário | Prompts, fixtures e resultados esperados para medir regressões da skill. |
| `docs/skills/<nome>/` | **Sim** | Explicação humana: instalação, configuração e exemplos. |
| `tests/skills/<nome>/` | Quando a skill distribui scripts | Comportamento desses scripts. |

!!! warning "A documentação fica fora da pasta da skill"
    Tudo que está em `skills/<nome>/` é copiado para os projetos consumidores. Um `docs/` ou um
    `mkdocs.yml` ali dentro vira uma segunda cópia da documentação no consumidor — cópia que ninguém
    lê e que desatualiza sem avisar. O manual vai em `docs/skills/<nome>/`.

    `README.md` é a exceção: ele fica na skill, porque é a capa que o GitLab renderiza ao abrir a
    pasta.

## 3. Escreva um `SKILL.md` pequeno

!!! info "O formato não é nosso"
    O `SKILL.md` segue o **Agent Skills**, uma especificação aberta adotada pela Anthropic e pela
    OpenAI — a skill que você escreve aqui funciona nas duas. Vale ler antes da primeira:

    - [Especificação Agent Skills](https://agentskills.io/specification) — campos do frontmatter e limites
    - [Boas práticas de autoria (Anthropic)](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices)
      — como escrever a `description`, progressive disclosure e o limite de 500 linhas
    - [Skills na API da OpenAI](https://developers.openai.com/api/docs/guides/tools-skills) — como a
      mesma skill é consumida lá

O arquivo começa com frontmatter YAML — o cabeçalho entre as duas linhas `---` no início do arquivo.
Ele tem dois campos obrigatórios, `name` e `description`.

Mantenha `name` sem aspas e `description` em **uma única linha**. Não use bloco YAML multilinha:

```yaml
# Errado — o leitor do catálogo grava só o marcador, e a skill nunca ativa
description: >
  Criar e revisar testes funcionais de frontend.
  Usar quando envolver interface.

# Certo
description: Criar e revisar testes funcionais de frontend com Cypress quando o pedido envolver fluxos de interface. Não usar para testes exclusivos de API.
```

```markdown
---
name: qa-frontend
description: Criar e revisar testes funcionais de frontend com Cypress quando o pedido envolver fluxos de interface, acessibilidade básica e comportamento visível. Não usar para testes exclusivos de API, carga ou performance.
---

# QA Frontend

Execute somente o fluxo solicitado.

## Rotear a tarefa

- Para preparar o projeto, leia `references/preparar-projeto.md`.
- Para criar testes, leia `references/criar-testes.md`.
- Para revisar sem editar, leia `references/revisar-testes.md`.

## Regras essenciais

- Não invente seletor, texto, regra ou comportamento.
- Preserve as convenções do projeto.
- Não trate revisão como autorização para editar.

## Concluir

1. Execute as validações seguras disponíveis.
2. Informe arquivos alterados, comandos executados e bloqueios.
```

A `description` é o campo que decide se a IA ativa a skill. Inclua:

- o que a skill faz;
- sinais claros de quando usar;
- limites importantes e skills alternativas.

Não coloque o manual inteiro no `SKILL.md`. Deixe ali o mapa e as regras que sempre precisam estar
presentes; mova detalhes de um fluxo para `references/`. O padrão oficial recomenda manter o corpo
abaixo de 500 linhas.

### Cite os comandos com prefixo

Quando o `SKILL.md` mandar executar um script, escreva o caminho em uma destas duas formas:

```markdown
`node <skill>/scripts/validar-suite-gerada.mjs <recurso>`
`node .agents/skills/skill-a/tools/runner.mjs --check`
```

Sem prefixo, `node scripts/validar.mjs` é ambíguo: o `scripts/` tanto pode ser o da skill quanto o
do projeto consumidor, que também tem um. Com prefixo, a validação consegue conferir que o arquivo
realmente chega ao consumidor — sem prefixo, ela avisa que não conseguiu verificar.

## 4. Adicione os metadados da interface

Crie `skills/qa-frontend/agents/openai.yaml`:

```yaml
interface:
  display_name: "QA Frontend"
  short_description: "Crie e revise testes funcionais de frontend"
  default_prompt: "Use $qa-frontend para criar ou revisar testes funcionais de frontend seguindo as convenções deste projeto."
```

Esse arquivo melhora a apresentação e fornece um ponto de partida. As regras de comportamento
continuam no `SKILL.md` e nas referências.

## 5. Cadastre a skill em `catalog.json`

O `catalog.json` é o mapa oficial das skills: quais existem, onde ficam e de quais dependem. Para
entender o formato completo, veja [Catálogo e dependências](catalogo-e-dependencias.md).

Para adicionar a sua, basta uma entrada dentro de `skills`:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

Use `dependencies` somente quando a skill realmente não funcionar sem outra. Não repita uma
dependência transitiva.

Exemplo: se `qa-frontend` dependesse de outra skill do catálogo:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": ["skill-a"]
}
```

O sincronizador instala a dependência antes da skill e rejeita nomes inexistentes ou ciclos.

### O que não vai para os projetos consumidores

Tudo que está em `skills/qa-frontend/` é copiado para os projetos consumidores. Alguns arquivos só
fazem sentido aqui e não devem viajar — declare-os em `distribution.exclude`:

| Vai para o consumidor | Fica só aqui |
| --- | --- |
| `SKILL.md`, `references/`, `assets/` | `evals/` |
| Todo script que o `SKILL.md` manda executar | Fixtures e material de desenvolvimento central |

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": [],
  "distribution": {
    "exclude": ["evals/**"]
  }
}
```

São aceitos apenas:

- arquivo exato, como `development-only.json`;
- subárvore terminada em `/**`, como `evals/**`.

Não são aceitos path absoluto, `..`, barra invertida, glob genérico ou exclusão de `SKILL.md`. O
padrão também precisa corresponder a um arquivo real.

!!! danger "Nunca exclua um script que o `SKILL.md` manda executar"
    Ele continua existindo aqui, some no pacote do consumidor, e o comando falha lá com
    `Cannot find module` — enquanto a validação passa verde aqui. Script citado como comando é
    runtime, não material de desenvolvimento.

## 6. Documente para pessoas (obrigatório)

Este passo é verificado e reprova a pipeline. São três peças, e faltar qualquer uma produz o mesmo
resultado para quem chega no time: a skill fica ilegível ou invisível.

**1. A página.** Crie `docs/skills/qa-frontend/index.md` com:

1. o que a skill é;
2. para que serve e quando não usar;
3. pré-requisitos;
4. configuração necessária;
5. como usar;
6. um exemplo realista;
7. problemas comuns.

**2. O registro no nav.** Adicione a página ao `nav` do `mkdocs.yml` da raiz, como uma subseção nova
dentro de `Skills`, seguindo o padrão das skills já registradas. Página fora do nav é
página que ninguém alcança pelo portal.

**3. O card.** Adicione a skill em [`docs/skills/index.md`](skills/index.md), o catálogo visual que
aparece em "Conhecer as skills", com ícone, nome, uma frase do que a skill faz e o link para
`qa-frontend/index.md`. Sem o card, só encontra a skill quem já sabe que ela existe.

!!! info "Por que isso é obrigatório e não recomendado"
    O `SKILL.md` é escrito para a IA: ele roteia fluxos e impõe invariantes, mas não explica
    pré-requisitos, configuração nem quando **não** usar a skill. Sem a página humana, essas
    respostas só existem na cabeça de quem escreveu a skill — e ela deixa de ser um ativo do time.

    Faltar qualquer uma das três peças reprova a validação.

## 7. Cadastre um consumidor, se alguém já for usar a skill

O arquivo correto é **`consumers.json`**, no plural. Ele diz quais projetos recebem quais skills;
para entender como a distribuição funciona, veja [Projetos consumidores](projetos-consumidores.md).

Adicionar a skill ao catálogo não obriga cadastrar um projeto imediatamente. Altere
`consumers.json` somente quando um consumidor real precisar recebê-la.

Exemplo completo:

```json
{
  "schemaVersion": 1,
  "consumers": [
    {
      "projectPath": "grupo/portal-frontend-automation",
      "defaultBranch": "main",
      "skills": ["qa-frontend"]
    }
  ]
}
```

| Campo | Como preencher |
| --- | --- |
| `projectPath` | Caminho exato no GitLab, sem domínio e sem `.git`. |
| `defaultBranch` | Branch que será clonada e receberá o MR, como `develop`, `main` ou `master`. |
| `skills` | Somente skills usadas diretamente. Dependências entram automaticamente. |

Além do JSON, a publicação real exige que:

- a branch exista;
- o projeto exija revisão por MR conforme a política do time;
- `@qa-skills-bot` tenha acesso suficiente para criar branch e MR;
- a service account consiga acessar o caminho do projeto.

## 8. Teste, se a skill tiver código

A validação já confere estrutura, frontmatter, referências, sintaxe e distribuição — **não escreva
teste para isso**. O que sobra é comportamento.

Se a sua skill distribui scripts, teste o que eles fazem: entradas típicas, entradas inválidas e o
código de saída. Coloque em `tests/skills/qa-frontend/`, nunca dentro do pacote distribuído.

Skill formada só por markdown normalmente não precisa de teste próprio.

## 9. Valide

Enquanto escreve, valide só a sua skill — é rápido e aponta a linha exata do problema:

```bash
npm run validar:skills -- qa-frontend
```

Antes de abrir o MR, rode tudo:

```bash
npm run validar
npm run validar:skills
npm test
npm run docs:build
```

Skill nova é capacidade nova: suba a versão no mesmo MR, ou a validação reprova.

```bash
npm run versao:minor
```

Depois confira no diff o que nenhuma validação enxerga:

- nenhum segredo, token ou endereço de ambiente interno foi adicionado;
- nenhuma cópia em projeto consumidor foi editada como se fosse a origem;
- todo placeholder de asset é explícito e documentado.

## 10. Entenda o que acontece depois

Após revisão e merge na branch padrão:

1. a versão do catálogo é liberada por uma tag;
2. a pipeline calcula o impacto;
3. o sincronizador resolve dependências e aplica exclusões;
4. o publicador prepara somente `.agents/skills` e `.agents/skills.lock.json`;
5. o bot abre um MR no consumidor;
6. uma pessoa revisa e decide o merge.

## O que a validação verifica

A job `validar` roda `npm run validar:skills`, que confere se cada skill do catálogo segue o padrão
do projeto. Ela analisa a **projeção distribuída** — os arquivos que o consumidor recebe depois de
aplicar `distribution.exclude` — e não o que existe neste repositório. É essa diferença que pega o
erro mais silencioso: um arquivo presente aqui, mas excluído da distribuição, não existe para o
consumidor, e o `SKILL.md` que o referencia está quebrado lá com a pipeline verde aqui.

```bash
npm run validar:skills                      # todas as skills
npm run validar:skills -- qa-frontend       # só a sua
npm run validar:skills -- --detalhado       # mostra o que foi conferido
```

| ID | O que exige | Severidade |
| --- | --- | :---: |
| `SKILL-001` | Frontmatter em YAML válido, só com as chaves conhecidas; `name` até 64 caracteres; `description` em uma linha e até 1.024 caracteres | Erro |
| `SKILL-002` | Mesmo nome no diretório, no `catalog.json` e no frontmatter | Erro |
| `SKILL-003` | Todo link markdown relativo aponta para arquivo distribuído | Erro |
| `SKILL-004` | Todo comando `node` com prefixo, citado no `SKILL.md`, existe na distribuição | Erro |
| `SKILL-005` | Todo `.json`, `.yaml` e `.yml` distribuído abre sem erro de sintaxe | Erro |
| `SKILL-006` | Sem `docs/`, `mkdocs.yml` ou `site/` dentro da skill | Erro |
| `SKILL-014` | Manual em `docs/skills/<nome>/index.md`, registrado no nav do `mkdocs.yml` | Erro |
| `SKILL-016` | Card da skill em `docs/skills/index.md` | Erro |
| `SKILL-010` | Corpo do `SKILL.md` abaixo de 500 linhas | Aviso |
| `SKILL-011` | Toda `references/*.md` é roteada por algum link ou citação | Aviso |
| `SKILL-012` | Comando `node` escrito com prefixo verificável | Aviso |
| `SKILL-013` | Arquivo `agents/openai.yaml` presente | Aviso |
| `SKILL-015` | Testes em `tests/skills/<nome>/`, **só se** a skill distribuir scripts | Aviso |

Erro reprova a pipeline; aviso só aparece no log. O número é um identificador estável e **não**
indica a severidade — uma regra pode ser promovida sem mudar de número, para não quebrar histórico
e buscas no log.

Quando o achado tem posição no arquivo, o relatório mostra a linha com o trecho sublinhado, o que
foi encontrado e a correção — se o caminho estiver errado, ele sugere o arquivo mais parecido que
existe no pacote.

### Exemplos das regras menos óbvias

**`SKILL-003` e `SKILL-004` — o que existe aqui pode não existir lá**

Estas duas olham a projeção distribuída, e é aí que mora a confusão. O arquivo abaixo existe no
repositório e o comando funciona na sua máquina:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "distribution": { "exclude": ["scripts/**"] }
}
```

```markdown
Antes de entregar, valide com `node <skill>/scripts/validar.mjs`.
```

Mas `scripts/**` foi excluído: o consumidor recebe o `SKILL.md` mandando executar um arquivo que
nunca chegou lá. O comando falha com `Cannot find module` e o passo é pulado em silêncio. Por isso a
validação olha o pacote, não a sua pasta.

**`SKILL-005` — sintaxe de JSON e YAML**

```json
// Errado: vírgula sobrando depois do último item
{ "version": "0.9.26", "extras": ["mcp", "sql"], }

// Certo
{ "version": "0.9.26", "extras": ["mcp", "sql"] }
```

```yaml
# Errado: aspas não fechadas
interface:
  display_name: "QA Frontend

# Certo
interface:
  display_name: "QA Frontend"
```

Um arquivo quebrado assim é copiado normalmente para o consumidor — a verificação de integridade
confere se o conteúdo mudou, não se ele é válido. Quem descobre é quem for usar a skill.

**`SKILL-011` — reference órfã**

Uma `references/*.md` só é lida pela IA se algum arquivo do pacote apontar para ela:

```markdown
<!-- Errado: o arquivo existe em references/, mas nada o cita -->
## Rotear a tarefa
- Para criar testes, leia [criar-testes.md](references/criar-testes.md).

<!-- references/revisar-testes.md existe e ninguém o abre -->
```

```markdown
<!-- Certo: toda reference tem uma rota -->
## Rotear a tarefa
- Para criar testes, leia [criar-testes.md](references/criar-testes.md).
- Para revisar sem editar, leia [revisar-testes.md](references/revisar-testes.md).
```

Reference que ninguém roteia ocupa o pacote e nunca é aberta. Ou você a conecta, ou ela sai.

Os limites de `SKILL-001` e `SKILL-010` vêm da
[especificação Agent Skills](https://agentskills.io/specification) e das
[boas práticas da Anthropic](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices),
não são invenção deste projeto. As demais regras são nossas: elas protegem a fronteira que a
distribuição automática cria, e essa fronteira não existe fora daqui.


!!! tip "Regra prática"
    Comece pequeno, teste com tarefas reais e só extraia uma nova referência, asset ou script quando
    houver uma razão clara. Mais arquivos não significam uma skill melhor; roteamento claro e
    recursos verificáveis significam.
