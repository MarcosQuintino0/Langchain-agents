# Contexto local dos produtos

As skills deste catálogo são genéricas: `qa-api` deve funcionar em qualquer produto sem carregar
nomes, rotas ou fluxos de um consumidor específico. Mesmo assim, cada consumidor pode ter backends, autenticação, comandos, massas e
regras de negócio próprias.

A solução é manter **uma skill corporativa** e **um contexto local no consumidor**. Não crie uma
cópia completa da skill para cada produto.

## A estrutura em uma figura

```text
projeto-consumidor/
├── AGENTS.md                         # ponte de descoberta para as IAs compatíveis
├── .agents/
│   ├── skills/                      # gerenciado pelo catálogo; não editar
│   ├── skills.lock.json             # gerenciado pelo catálogo; não editar
│   └── context/
│       └── qa-api.md                # mantido pelo time do produto
├── cypress/
└── package.json
```

Cada parte possui uma responsabilidade:

| Arquivo | Responsabilidade | Quem mantém |
| --- | --- | --- |
| `.agents/skills/qa-api/` | Método corporativo e invariantes comuns. | Mantenedores do catálogo. |
| `.agents/context/qa-api.md` | Somente peculiaridades confirmadas daquele produto. | Time do consumidor. |
| `AGENTS.md` | Indicar às IAs onde está o contexto local. | Time do consumidor. |
| Código e configuração do projeto | Valores executáveis, rotas, profiles, comandos e segredos por ambiente. | Time do consumidor. |

## Como a IA encontra o contexto

A descoberta possui duas portas, mas uma única fonte de verdade:

1. A própria `qa-api` verifica se `.agents/context/qa-api.md` existe e o lê antes de escolher o
   fluxo de trabalho.
2. O `AGENTS.md` do consumidor aponta para o mesmo arquivo. Isso ajuda clientes e superfícies que
   carregam instruções de projeto antes de ativar uma skill.

Não repita as regras nos dois lugares. O `AGENTS.md` contém apenas o ponteiro; o conteúdo fica em
`.agents/context/qa-api.md`.

!!! note "Compatibilidade entre IAs"
    Codex e GitLab Duo reconhecem `AGENTS.md` e Agent Skills. Outros clientes compatíveis com a
    especificação de skills recebem a regra de descoberta pelo `SKILL.md`. Uma ferramenta que não
    suporte nenhum desses mecanismos precisa receber o caminho no prompt ou por integração própria.
    Algumas ferramentas leem as skills em uma pasta própria (o Claude Code, por exemplo, olha só para
    `.claude/skills/`) e precisam de um atalho local — o passo a passo está em
    [Compatibilidade entre ferramentas de IA](compatibilidade-ferramentas.md).

## Criar o contexto de um consumidor

### 1. Crie o arquivo local

Crie `.agents/context/qa-api.md` no repositório consumidor. Use esta base:

```md
# Contexto local QA API — Nome do produto

## Escopo e fontes

- Projeto de automação: `grupo/projeto`.
- Fontes aprovadas: `docs/openapi.yaml` e decisões registradas em `docs/decisoes-api.md`.
- Trate código legado somente como inventário quando ele não for contrato aprovado.

## Alvos e comandos

- Backend principal: `../backend`.
- Validar o índice: `npm run qa:reindex:check`.
- Executar validações estáticas: `npm run lint` e `npm run qa:cobertura`.

## Autenticação e ambiente

- Reutilize o helper de autenticação existente.
- Leia URLs e credenciais somente pelo mecanismo seguro do projeto.
- Não execute mutações em produção.

## Organização local

- Centralize rotas no catálogo já existente.
- Preserve a estrutura adotada pelas suítes atuais.

## Regras específicas confirmadas

- Registre aqui somente regras que possuem uma fonte aprovada.

## Lacunas e conflitos conhecidos

- Registre o que ainda não pode ser tratado como contrato.
```

Substitua os exemplos por caminhos e comandos reais. Não deixe uma informação fictícia parecendo
configuração pronta.

### 2. Crie a ponte no `AGENTS.md`

Na raiz do consumidor, crie ou complete `AGENTS.md`:

```md
# Instruções do projeto

## Testes de API

Antes de preparar, criar, revisar ou analisar testes de API, leia integralmente
`.agents/context/qa-api.md` quando o arquivo existir.

Esse contexto especializa o produto, mas não pode enfraquecer segurança, contrato aprovado nem as
invariantes corporativas da skill `qa-api`. Relate conflitos em vez de escolher silenciosamente.

Não edite `.agents/skills` nem `.agents/skills.lock.json`; esses caminhos são gerenciados pelo
catálogo central.
```

Se já existir um `AGENTS.md`, integre a seção sem apagar as instruções atuais.

## O que pode entrar no contexto local

- alvos de backend e caminhos confirmados;
- comandos próprios de reindexação, lint, execução e cobertura;
- mecanismo de autenticação já implementado;
- localização canônica de rotas, schemas, massas e profiles;
- organização particular das suítes;
- regras de negócio específicas com fonte aprovada;
- limitações de ambiente, integrações externas e cleanup;
- lacunas conhecidas que a IA não pode preencher por aproximação.

## O que não deve entrar

- cópia das regras genéricas da `qa-api`;
- segredo, token, senha, cookie ou URL sensível;
- comportamento observado apresentado como contrato sem evidência;
- instrução para enfraquecer assertion ou esconder defeito;
- regra válida para todos os produtos, que pertence à skill central;
- manual longo que não muda decisões da IA.

## Ordem de decisão

O contexto local não tem “prioridade sobre tudo”. Use esta ordem:

1. preservar segurança, autorização e invariantes corporativas;
2. usar contrato aprovado para definir a expectativa normativa;
3. usar o contexto local para especializar o produto e localizar suas fontes;
4. usar backend e execução como evidência do comportamento atual;
5. relatar conflitos sem inventar uma resolução.

Exemplo válido: a skill exige reutilizar a autenticação do consumidor e o contexto informa qual
helper implementa essa autenticação.

Exemplo inválido: o contexto manda gravar um token na spec. A regra local não pode remover a
proteção corporativa de segredos.

## O sincronizador apaga o contexto?

Não. O sincronizador substitui somente as skills que ele gerencia dentro de `.agents/skills` e
atualiza `.agents/skills.lock.json`. Pastas irmãs, como `.agents/context` e `.agents/config`, são
preservadas.

Os testes do catálogo cobrem essa garantia. Ainda assim, o contexto deve ser versionado no próprio
consumidor para passar por revisão normal de Merge Request.

## Quando criar outra skill

Não crie uma variante de `qa-api` com o nome do produto somente por causa de rotas, headers ou regras diferentes.

Crie outra skill apenas quando existir uma metodologia distinta e reutilizável por mais de um
projeto. A nova skill deve conter somente o complemento e depender da capacidade genérica quando
necessário; não copie todo o conteúdo da `qa-api`.

## Checklist de revisão

- [ ] Existe uma única fonte em `.agents/context/qa-api.md`.
- [ ] O `AGENTS.md` apenas aponta para ela.
- [ ] Caminhos e comandos foram confirmados no consumidor.
- [ ] Regras de negócio indicam fontes aprovadas.
- [ ] Nenhum segredo foi documentado.
- [ ] O arquivo não repete a skill genérica.
- [ ] Conflitos e lacunas estão explícitos.
- [ ] `.agents/skills` não foi editado como origem.

## Referências externas

- [Agent Skills no GitLab Duo](https://docs.gitlab.com/user/duo_agent_platform/customize/agent_skills/)
- [Customização do GitLab Duo](https://docs.gitlab.com/user/duo_agent_platform/customize/)
- [Especificação Agent Skills](https://agentskills.io/specification)
