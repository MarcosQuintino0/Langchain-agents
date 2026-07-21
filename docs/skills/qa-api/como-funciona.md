# Como funciona

A `qa-api` usa **divulgação progressiva**: a IA começa por um arquivo pequeno, escolhe o fluxo e só
carrega as regras e recursos necessários para aquela tarefa.

É por isso que a versão nova pode ter menos palavras que a antiga sem perder a padronização. Regras
duplicadas foram consolidadas; regras especializadas continuam em referências, catálogos, assets e
scripts verificáveis.

## O caminho de uma tarefa

```mermaid
sequenceDiagram
    actor U as Pessoa
    participant AI as IA
    participant S as SKILL.md
    participant R as references
    participant A as assets
    participant D as scripts
    participant P as Projeto

    U->>AI: Use $qa-api para criar/revisar/analisar
    AI->>S: lê o roteador e as invariantes
    S-->>AI: indica somente as referências do fluxo
    AI->>R: lê procedimentos aplicáveis
    AI->>P: confirma contrato, código e ambiente
    AI->>A: usa templates/catálogos necessários
    AI->>D: executa gates determinísticos
    AI-->>U: entrega resultado, evidências e lacunas
```

## O papel de cada pasta

### `SKILL.md`: o roteador

É o primeiro arquivo operacional. Ele:

- descreve quando a skill deve ou não ser acionada;
- escolhe entre preparo, criação, revisão, análise, cobertura e reindexação;
- preserva regras que valem para todos os fluxos;
- aponta diretamente para cada referência possível;
- define os gates de conclusão.

Ele não precisa repetir todas as regras de Cypress e de contrato.

### `references/`: procedimentos sob demanda

Cada arquivo responde a uma tarefa:

| Referência | Quando entra |
| --- | --- |
| `preparar-projeto.md` | infraestrutura antes das suítes |
| `descobrir-backend.md` | Graphify, fontes e gate do backend |
| `criar-testes.md` | criação, ampliação e refatoração com descoberta |
| `selecionar-cenarios.md` | seleção por risco e aplicabilidade |
| `validar-respostas.md` | oráculos de transporte, schema, negócio, estado e segurança |
| `seguranca-e-dados.md` | secrets, autorização, isolamento e cleanup |
| `organizar-codigo.md` | responsabilidades dos arquivos Cypress |
| `documentar-contrato.md` | JSDoc, tags e rastreabilidade |
| `revisar-testes.md` | revisão somente leitura e correções autorizadas |
| `analisar-execucao.md` | classificação de falhas e confiança |

Uma análise de report não precisa carregar o procedimento completo de criação. Essa economia de
contexto reduz contradições e deixa mais espaço para o código real do projeto.

### `assets/`: material reutilizável

Os assets não são uma segunda documentação. Eles são dados e arquivos que a IA pode usar no
resultado:

- `catalogo-testes.json`: categorias, prioridades, tipos de oráculo, fronteiras e topologias;
- `catalogo-testes.schema.json`: valida o catálogo;
- `cypress-base/`: base real de código Cypress com pontos de adaptação explícitos;
- `template-manifest.json`: diz o que copiar no preparo, na criação e somente sob condição.

O código de `cypress-base` é executável e testado, mas **não é pronto para copiar sem adaptação**.
Placeholders como `__CONFIRMAR_*__` existem para impedir contrato inventado.

### `scripts/`: verificações determinísticas

| Script | Função real |
| --- | --- |
| `qa-check.mjs` | gate estático; retorna erro quando encontra violações |
| `qa-report.mjs` | gera `coverage.json` e `coverage.html`; não edita specs |
| `qa-reindex.mjs` | valida ou gera o índice Graphify e seu lock |
| `qa-core.mjs` | motor compartilhado de análise usado pelos scripts |

Os shims em `tools/qa-report.mjs` e `tools/qa-reindex.mjs` existem apenas para compatibilidade de
consumidores antigos. Integrações novas devem apontar para `scripts/`.

### `evals/`: avaliação da skill

`evals/` contém prompts, resultados esperados e pequenos projetos `project-001`, `project-002` etc.
Esses projetos são fixtures neutras: simulam situações como índice obsoleto, contrato incompleto,
revisão autorizada e pedido que não deve ativar a skill.

No estado atual:

- os testes da CI validam schema, IDs, paths, sintaxe e consistência das fixtures;
- os arquivos descrevem o contrato de avaliações funcionais e de acionamento;
- a suíte Node não executa um modelo de IA e não mede automaticamente a qualidade das respostas;
- `catalog.json` exclui `evals/**` do pacote enviado aos consumidores.

Portanto, `evals/` é laboratório central, não ferramenta necessária para criar testes no produto.

### `agents/openai.yaml`: apresentação

Esse arquivo possui:

- `display_name`: nome mostrado pela interface;
- `short_description`: resumo curto;
- `default_prompt`: sugestão inicial com `$qa-api`.

Ele não contém o fluxo, não substitui o frontmatter e não muda sozinho as regras da skill.

## O que é distribuído

```text
skills/qa-api/ no catálogo                  .agents/skills/qa-api/ no consumidor
├── SKILL.md                         ─────▶ ├── SKILL.md
├── agents/openai.yaml               ─────▶ ├── agents/openai.yaml
├── references/                      ─────▶ ├── references/
├── assets/                          ─────▶ ├── assets/
├── scripts/                         ─────▶ ├── scripts/
├── tools/                           ─────▶ ├── tools/
└── evals/                           ──X──▶ └── não é criado
```

Essa garantia não depende de uma frase no manual. Ela está implementada em três lugares:

1. `catalog.json` declara `distribution.exclude: ["evals/**"]`;
2. o sincronizador usa essa projeção na cópia, no hash e na verificação;
3. os testes confirmam que `evals/` não chega ao consumidor e que os recursos de runtime chegam.

O lock registra também `excluded`, permitindo verificar qual regra de empacotamento foi usada.

## Como a padronização foi preservada

| Regra | Onde vive agora |
| --- | --- |
| Tipos de testes e tags | `assets/catalogo-testes.json` |
| Tipos de oráculo e suas limitações | catálogo + `references/validar-respostas.md` |
| Seleção de cenários | `references/selecionar-cenarios.md` |
| Estrutura do código Cypress | `references/organizar-codigo.md` + `assets/cypress-base/` |
| Segurança, massa e cleanup | `references/seguranca-e-dados.md` + helpers testados |
| Rastreabilidade e JSDoc | `references/documentar-contrato.md` + `qa-check` |
| Gates Graphify | `references/descobrir-backend.md` + `qa-reindex.mjs` |
| Qualidade estática | `qa-check.mjs` e `qa-report.mjs` |

Texto repetido foi reduzido; comportamento verificável foi movido para dados, código e testes. A
skill não depende de a IA lembrar vinte mil palavras carregadas ao mesmo tempo.

## Gates que impedem um resultado enganoso

- criação/ampliação dependente da implementação para se o índice estiver inválido;
- status, mensagem e regra desconhecidos ficam `nao-confirmado`;
- revisão não autoriza edição;
- `qa-check` com violação `error` impede declarar conformidade;
- report com achado `high` impede declarar o artefato consumível;
- mutações exigem registro, isolamento e cleanup;
- secrets não podem aparecer no repositório ou nos logs.
