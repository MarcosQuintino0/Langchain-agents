# Instalação e configuração

A `qa-api` possui duas configurações diferentes:

1. **instalação da skill**, feita pelo catálogo;
2. **configuração do projeto de testes**, feita no consumidor conforme a API real.

Não misture as duas. O catálogo entrega os arquivos; ele não conhece URL, usuário, senha, rota ou
status do produto.

## 1. Instalar pelo catálogo

No repositório central, `catalog.json` já declara:

```json
"qa-api": {
  "path": "skills/qa-api",
  "dependencies": ["graphify"],
  "distribution": {
    "exclude": ["evals/**"]
  }
}
```

No projeto que usará a skill, a entrada de `consumers.json` deve incluir `qa-api` em `skills`:

```json
{
  "projectPath": "grupo/projeto-api-automation",
  "defaultBranch": "develop",
  "skills": ["qa-api"]
}
```

Não declare `graphify` novamente: a dependência é resolvida automaticamente.

Depois de uma release, o consumidor recebe `graphify` e `qa-api` em `.agents/skills/`, além do
`.agents/skills.lock.json`.

## 2. Contexto local do produto

Peculiaridades do produto não devem ser copiadas para a skill genérica. Quando existirem, crie no
consumidor:

```text
.agents/context/qa-api.md
```

A `qa-api` verifica esse caminho antes de rotear a tarefa. Ausência é válida; quando o arquivo
existir, ele deve informar somente alvos, comandos, autenticação, organização, fontes e regras
confirmadas daquele consumidor.

Use também um `AGENTS.md` curto na raiz para apontar diferentes IAs ao mesmo arquivo. Não duplique
as regras nos dois lugares. Consulte [Contexto local dos produtos](../../contexto-local-dos-produtos.md)
para ver os templates e a ordem de decisão.

!!! warning "Contexto local não substitui contrato"
    Uma afirmação no Markdown sem fonte aprovada continua não confirmada. O arquivo também não pode
    enfraquecer segurança, proteção de segredos ou as invariantes corporativas da skill.

## 3. Pré-requisitos por tipo de tarefa

Nem todo fluxo precisa de tudo.

| Tarefa | Cypress | Contrato aprovado | Backend/Graphify | Credenciais |
| --- | :---: | :---: | :---: | :---: |
| Revisar código existente | projeto já existente | recomendado | somente se restar dúvida material | não, se a revisão for estática |
| Analisar report | report e código ajudam | quando disponível | somente para explicar a causa | não |
| Preparar projeto | necessário ou autorizado | valores ausentes podem ficar não confirmados | exigido pelo fluxo atual | só para executar autenticação |
| Criar ou ampliar suíte | necessário | necessário para expectativas normativas | índice válido e backend acessível | quando a execução exigir |
| Rodar `qa-check`/`qa-report` | specs existentes | contrato documentado nos specs | não | não |

Uma correção pequena pode dispensar Graphify quando estiver explicitamente autorizada, não ampliar
cobertura e tiver todas as expectativas resolvidas por contrato local aprovado. Criação, ampliação
ou descoberta da implementação continuam exigindo o gate.

## 4. Runtime do template Cypress

O manifesto em `assets/cypress-base/template-manifest.json` é a fonte de verdade dos templates.
Atualmente ele exige:

- Cypress `>=15.10.0` para os assets fornecidos;
- `ajv` e `ajv-formats` quando os helpers de schema forem usados;
- credenciais, tokens e URLs lidos por `cy.env()`;
- ausência de `Cypress.env()` nos assets atuais.

Essas dependências não são instaladas automaticamente. A IA deve inspecionar o projeto, reutilizar
versões compatíveis e pedir autorização antes de atualizar runtime incompatível.

!!! note "A skill também pode revisar projetos antigos"
    O requisito do manifesto vale para copiar e usar os assets fornecidos. Ele não impede uma
    revisão estática de uma suíte antiga em Cypress 14, por exemplo.

## 5. Perfil contratual do projeto

Se o template for usado, a IA adapta `cypress/support/api/profile.js`. O arquivo possui valores
nulos e placeholders de propósito: eles impedem que status, autenticação e formato de erro sejam
inventados.

Os grupos principais são:

| Grupo | O que confirma |
| --- | --- |
| `env` | nomes das variáveis de ambiente |
| `auth` | login, header, esquema e localização do token |
| `status` | status exato de cada operação aplicável |
| `erro` | envelope e campos de erro |
| `recurso` | campos de identidade e negócio |
| `paginacao` | formato de paginação, se for por número de página |
| `vazamento` | headers, chaves e padrões proibidos em erros |

Não preencha um valor desconhecido com uma lista de possibilidades. Remova o cenário que não se
aplica ou mantenha a lacuna como `nao-confirmado` até existir fonte aprovada.

## 6. Variáveis de ambiente usadas pelo template

Os nomes padrão abaixo aparecem no asset e podem ser adaptados ao padrão do consumidor:

```text
QA_API_BASE_URL
QA_API_LOGIN_URL
QA_API_INVALID_TOKEN
QA_API_USER
QA_API_PASSWORD
QA_API_RESTRICTED_USER
QA_API_RESTRICTED_PASSWORD
```

Nem todas são sempre necessárias:

- `QA_API_BASE_URL` é usada pelo cliente HTTP do template;
- login, usuário e senha são necessários somente quando `auth.enabled` for `true` e o fluxo usar login;
- token inválido só é necessário para o cenário correspondente;
- credenciais restritas só são necessárias para autorização com usuário sem permissão confirmado.

Valores reais devem entrar pelo mecanismo seguro do projeto. Não coloque segredo em `profile.js`,
fixture, Markdown, log ou commit.

## 7. Graphify e estado local

O projeto consumidor precisa manter o estado abaixo fora do Git:

```gitignore
.agents/state/qa-api/
```

O fluxo usa:

```text
.agents/state/qa-api/
├── backend-graph.lock.json
└── graphify-out/
    └── graph.json
```

Para conferir o índice:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --check
```

Para gerar ou atualizar, informe o backend explicitamente:

```bash
node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend
```

O comando não descobre um backend por aproximação e não instala Graphify. O pacote, a versão e os
comandos de instalação estão em `.agents/skills/graphify/manifest.json`.

## 8. Aliases npm são opcionais

Um consumidor pode criar atalhos, por exemplo:

```json
{
  "scripts": {
    "qa:check": "node .agents/skills/qa-api/scripts/qa-check.mjs",
    "qa:report": "node .agents/skills/qa-api/scripts/qa-report.mjs",
    "qa:reindex": "node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend",
    "qa:reindex:check": "node .agents/skills/qa-api/scripts/qa-reindex.mjs --check"
  }
}
```

Esse bloco é apenas um exemplo. Confirme o caminho real do backend e não substitua scripts
existentes silenciosamente. A skill aceita os comandos diretos mesmo sem aliases.

## Checklist de configuração

- [ ] `qa-api` está declarada no consumidor correto.
- [ ] `graphify` foi instalada como dependência.
- [ ] peculiaridades, quando existentes, estão em `.agents/context/qa-api.md` e são apontadas pelo `AGENTS.md`.
- [ ] Cypress é compatível com os assets escolhidos.
- [ ] somente dependências realmente usadas foram adicionadas.
- [ ] perfil, rotas e schemas foram adaptados a fontes confirmadas.
- [ ] nenhum placeholder permaneceu em arquivo usado por teste ativo.
- [ ] `.agents/state/qa-api/` está ignorada pelo Git.
- [ ] Graphify aponta para o backend e commit corretos.
- [ ] secrets entram por ambiente e não aparecem em logs.
- [ ] cenários mutáveis têm massa própria e cleanup verificável.
