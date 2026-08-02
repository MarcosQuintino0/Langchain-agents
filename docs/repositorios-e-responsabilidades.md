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
- automação específica de um produto;
- token da service account em arquivo;
- profile que só faz sentido para uma única automação.

## Consumidor

É onde a skill é usada. O repositório contém a automação, schemas, payloads e particularidades do
produto. A pasta `.agents/skills` é gerenciada pelo catálogo.

```text
projeto-automation/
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
    Uma mudança em `.agents/skills/<skill>` deve nascer em `qa-agent-skills/skills/<skill>`. Se a
    necessidade for exclusiva de um produto, use configuração ou código local fora da skill
    gerenciada.

## Backend

O backend é evidência técnica. As skills podem orientar a IA a analisar código, contratos, rotas e
validações. O QA não precisa ter permissão de escrita nesse repositório; leitura local é suficiente.

| Ação | Catálogo | Consumidor | Backend |
| --- | :---: | :---: | :---: |
| Alterar um padrão corporativo | ✅ | ❌ | ❌ |
| Criar a automação de um produto | ❌ | ✅ | ❌ |
| Corrigir regra da aplicação | ❌ | ❌ | Desenvolvedor |
| Configurar algo específico do produto | ❌ | ✅ | ❌ |
| Consultar código como evidência | ❌ | IA/QA | Somente leitura |

## Onde colocar uma peculiaridade

A árvore de decisão está em
[Adicionar uma nova skill](adicionar-nova-skill.md#antes-de-criar-e-mesmo-uma-nova-skill). Aqui
ficam dois casos concretos que costumam gerar dúvida.

### Um produto exige um header obrigatório

Isso normalmente **não** justifica uma skill nova com o nome do produto. O header pode ficar no
cliente da automação ou numa configuração local. A skill genérica só precisa explicar como localizar
e validar headers obrigatórios.

### Um produto usa dois backends

O consumidor pode declarar dois alvos e duas configurações; a skill continua genérica. Só criamos
uma skill específica quando existe uma **metodologia nova** que também faz sentido para outros
consumidores — não quando muda um dado.

A regra prática: peculiaridade de **dado** é contexto local; peculiaridade de **método** pode ser
skill.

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
