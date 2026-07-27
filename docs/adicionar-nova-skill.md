# Adicionar uma nova skill

Este guia mostra o caminho completo usando `qa-frontend` como exemplo. Ele separa o que o código
**exige**, o que o projeto **recomenda** e o que só é necessário em alguns casos.

## Os três arquivos que você vai tocar

| Arquivo | Pergunta que responde | Nesta página |
| --- | --- | --- |
| `skills/qa-frontend/SKILL.md` | Como a IA deve executar essa capacidade? | Passo 3 |
| `catalog.json` | A skill existe e de quais depende? | Passo 5 |
| `consumers.json` | Qual projeto recebe a skill e em qual branch? | Passo 7 |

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

O sincronizador aceita nomes com estas regras:

- de 1 a 63 caracteres;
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

tests/skills/qa-frontend/    # testes automatizados da implementação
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
| `docs/skills/<nome>/` | Recomendado | Explicação humana: instalação, configuração e exemplos. |
| `tests/skills/<nome>/` | Recomendado | Validação de estrutura, assets, scripts e evals. |

!!! warning "Não crie um segundo portal dentro da skill"
    O manual e as páginas do MkDocs ficam em `docs/skills/<nome>/`, registradas no `mkdocs.yml` da
    raiz. Uma pasta `docs/` ou um `mkdocs.yml` dentro de `skills/<nome>/` viaja na distribuição e
    vira uma segunda cópia da documentação no consumidor — cópia que ninguém lê lá e que desatualiza
    sem alertar. Foi assim que a versão travada do Graphify ficou apontando `0.9.8` no projeto
    consumidor depois de o `manifest.json` já estar em `0.9.26`.

    O `README.md` é a exceção deliberada: ele fica na skill, porque é a capa que o GitLab renderiza
    ao abrir a pasta.

    A regra é verificada por `tests/skills/estrutura-docs.test.mjs`; `graphify` e `qa-api-fuzz` foram
    migrados e não há mais exceção legada.

## 3. Escreva um `SKILL.md` pequeno

O arquivo precisa começar com frontmatter YAML. O validador atual exige `name` e `description` e
confirma que `name` é igual ao nome cadastrado.

Frontmatter é apenas o cabeçalho entre as duas linhas `---` no início do arquivo.

Mantenha `name` sem aspas e `description` em uma única linha. O leitor do catálogo valida esses dois
campos simples; não use bloco YAML multilinha no frontmatter de uma skill nova.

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

A `description` é importante porque ajuda a IA a decidir quando ativar a skill. Inclua:

- o que a skill faz;
- sinais claros de quando usar;
- limites importantes e skills alternativas.

Não coloque o manual inteiro no `SKILL.md`. Deixe ali o mapa e as regras que sempre precisam estar
presentes; mova detalhes de um fluxo para `references/`.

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

Adicione a entrada dentro de `skills`:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

Use `dependencies` somente quando a skill realmente não funcionar sem outra. Não repita uma
dependência transitiva.

Exemplo: se `qa-frontend` dependesse de `graphify`:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": ["graphify"]
}
```

O sincronizador instala a dependência antes da skill e rejeita nomes inexistentes ou ciclos.

### Arquivos que não devem ser distribuídos

Se `evals/` ou outro material existir apenas para desenvolvimento central, declare a exclusão:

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

## 6. Documente para pessoas

Crie pelo menos `docs/skills/qa-frontend/index.md` com:

1. o que a skill é;
2. para que serve e quando não usar;
3. pré-requisitos;
4. configuração necessária;
5. como usar;
6. um exemplo realista;
7. problemas comuns.

Depois:

- registre a página no `nav` do `mkdocs.yml` da raiz, como uma subseção nova dentro de `Skills`
  (mesmo padrão de `qa-api`, `qa-api-fuzz` e `graphify`);
- adicione um card para a skill em [`docs/skills/index.md`](skills/index.md), o catálogo visual que
  aparece em "Conhecer as skills".

Não basta criar o Markdown: o build estrito avisa quando uma página de documentação não está
navegável.

## 7. Cadastre um consumidor, se alguém já for usar a skill

O arquivo correto é **`consumers.json`**, no plural.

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

## 8. Adicione testes proporcionais ao risco

O mínimo útil costuma ser:

- estrutura e frontmatter;
- referências apontadas pelo `SKILL.md` realmente existem;
- JSON/YAML/assets possuem sintaxe válida;
- scripts respondem a `--help` e têm testes determinísticos;
- evals possuem IDs, fixtures e resultados esperados;
- distribuição contém o que é runtime e exclui o que é apenas desenvolvimento.

Coloque esses testes em `tests/skills/qa-frontend/`, não dentro do pacote distribuído.

Se a skill tiver um motor complexo que o próprio consumidor precise revalidar depois de instalado
— é o caso de `qa-api-fuzz`, que distribui `tests/qa-fuzz.test.mjs` como conteúdo normal de runtime
para quem mantém o consumidor rodar localmente —, esse teste não deve ser excluído por
`distribution.exclude`. São dois propósitos diferentes: `tests/skills/<nome>/` valida a skill para
a CI central; um teste dentro da própria skill valida o motor já instalado, para quem mantém o
consumidor.

## 9. Valide tudo

```powershell
npm run validar
npm test
npm run docs:build
```

Depois confira o diff:

- nenhum segredo foi adicionado;
- nenhuma cópia em projeto consumidor foi editada como origem;
- o nome é igual em pasta, catálogo e `SKILL.md`;
- toda referência citada existe;
- todo placeholder de asset é explícito, documentado e validado antes do uso;
- materiais de desenvolvimento estão excluídos da distribuição.

## 10. Entenda o que acontece depois

Após revisão e merge na branch padrão:

1. a versão do catálogo é liberada por uma tag;
2. a pipeline calcula o impacto;
3. o sincronizador resolve dependências e aplica exclusões;
4. o publicador prepara somente `.agents/skills` e `.agents/skills.lock.json`;
5. o bot abre um MR no consumidor;
6. uma pessoa revisa e decide o merge.

## Obrigatório no código versus padrão recomendado

| Item | Validador atual exige? | Padrão do projeto |
| --- | :---: | --- |
| Nome seguro e cadastro em `catalog.json` | Sim | Sim |
| Diretório e `SKILL.md` | Sim | Sim |
| `name` e `description` no frontmatter | Sim | Sim |
| `agents/openai.yaml` | Não | Recomendado |
| Documentação em `docs/skills/<nome>/` | Não | Recomendado |
| Card em `docs/skills/index.md` | Não | Recomendado |
| Testes em `tests/skills/<nome>/` | Não | Recomendado |
| Entrada em `consumers.json` | Só para distribuição a um projeto | Quando houver consumidor real |
| `distribution.exclude` | Só se declarado | Obrigatório para material central que não é runtime |

!!! tip "Regra prática"
    Comece pequeno, teste com tarefas reais e só extraia uma nova referência, asset ou script quando
    houver uma razão clara. Mais arquivos não significam uma skill melhor; roteamento claro e
    recursos verificáveis significam.
