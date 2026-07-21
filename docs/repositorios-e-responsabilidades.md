# Repositórios e responsabilidades

A solução envolve repositórios diferentes. Cada um tem uma função clara e um modelo de acesso
próprio.

## Repositório central: `qa-agent-skills`

É a fonte oficial. Aqui ficam:

- instruções genéricas das skills;
- ferramentas compartilhadas pelas skills;
- relações de dependência;
- cadastro dos consumidores;
- sincronizador e publicador;
- documentação desta plataforma.

Não coloque aqui:

- URL, credencial ou massa de um produto;
- código do backend;
- testes Cypress específicos do CRM;
- token da service account em arquivo;
- profile que só faz sentido para uma única automação.

## Consumidor: `crm-backend-e2e-cypress`

É onde a skill é usada. O repositório contém os testes, schemas, payloads e particularidades do
produto. A pasta `.agents/skills` é gerenciada pelo catálogo.

```text
crm-backend-e2e-cypress/
├── .agents/
│   ├── skills/                     # gerado pelo catálogo
│   ├── skills.lock.json            # recibo da versão instalada
│   ├── config/                     # configuração específica do produto
│   └── state/                      # artefatos locais das ferramentas
├── cypress/                        # automação real
├── scripts/                        # adaptações do consumidor
└── docs/                           # documentação do produto
```

!!! warning "Não edite a cópia"
    Uma mudança em `.agents/skills/qa-api` deve nascer em `qa-agent-skills/skills/qa-api`. Se a
    necessidade for exclusiva do CRM, use configuração ou código local fora da skill gerenciada.

## Backend

O backend é evidência técnica. As skills podem orientar a IA a analisar código, contratos, rotas e
validações. O QA não precisa ter permissão de escrita nesse repositório; leitura local é suficiente.

| Ação | Catálogo | Consumidor | Backend |
| --- | :---: | :---: | :---: |
| Alterar padrão corporativo de API | ✅ | ❌ | ❌ |
| Criar teste Cypress do CRM | ❌ | ✅ | ❌ |
| Corrigir regra da aplicação | ❌ | ❌ | Desenvolvedor |
| Configurar profile de fuzzing do CRM | ❌ | ✅ | ❌ |
| Consultar controller/DTO/validação | ❌ | IA/QA | Somente leitura |

## Onde colocar uma peculiaridade

Use esta árvore de decisão:

```mermaid
flowchart TD
    N[Nova regra ou peculiaridade] --> Q1{Serve para vários produtos?}
    Q1 -- Não --> LOCAL[Configuração, profile ou documentação local]
    Q1 -- Sim --> Q2{É parte da metodologia da skill existente?}
    Q2 -- Sim --> GENERIC[Melhorar a skill genérica]
    Q2 -- Não --> Q3{Tem fluxo próprio e reutilizável?}
    Q3 -- Sim --> NEW[Nova skill com dependências explícitas]
    Q3 -- Não --> REF[Referência ou template compartilhado]
```

### Exemplo: Ressus tem um header obrigatório

Isso normalmente não justifica `qa-api-ressus`. O header pode ficar no cliente da automação ou num
profile do Ressus. A skill genérica apenas precisa explicar como localizar e validar headers
obrigatórios.

### Exemplo: CRM usa dois backends

O consumidor pode declarar dois alvos, grafos e configurações. `qa-api` continua genérica. Só
criamos uma skill específica se houver uma metodologia nova que também faça sentido para outros
consumidores.

## Modelo de acesso recomendado

| Identidade | Central | Consumidor | Backend |
| --- | --- | --- | --- |
| QA mantenedor | Branch/MR; merge conforme governança | Conforme time | Leitura |
| QA do produto | Leitura; contribuição por MR | Escrita normal | Leitura |
| QA Skills Bot | Pipeline central | `Developer` somente nos consumidores | Nenhum |
| Desenvolvedor | Conforme política | Leitura ou colaboração | Escrita |

A service account não deve ser `Owner` nem `Maintainer` no consumidor. Ela precisa criar branch e
MR. A configuração da branch de destino deve impedir push direto e preservar a revisão humana; o
publicador não executa merge.
