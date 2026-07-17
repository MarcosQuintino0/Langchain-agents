# Guia prático

Este guia mostra as tarefas que o time realmente precisará executar. Não é necessário entender
o código do sincronizador para manter uma skill.

## Conceitos principais

- **Catálogo central:** este repositório, onde ficam as versões oficiais.
- **Projeto consumidor:** um projeto de automação que utiliza uma ou mais skills.
- **Dependência:** uma skill necessária para outra funcionar. Por exemplo, `qa-api` precisa de
  `graphify`.
- **Sincronizador:** o script que lê a configuração do consumidor e faz a cópia correta.

O sincronizador não é uma skill e não é usado pela IA. Ele é apenas uma ferramenta de
manutenção dos arquivos.

## Configuração de um projeto consumidor

Cada consumidor terá um arquivo `.agents/skills.config.json` semelhante a este:

```json
{
  "schemaVersion": 1,
  "catalogProject": "nexdom/tecnologia/qualidade/agentes/qa-agent-skills",
  "requestedSkills": ["qa-api"]
}
```

Somente `requestedSkills` muda de um projeto para outro.

Exemplos:

- automação de API: `qa-api`;
- automação com fuzzing: `qa-api-fuzz`;
- futura automação frontend: `qa-frontend`.

As dependências não precisam ser repetidas. Ao pedir `qa-api-fuzz`, o catálogo inclui
automaticamente `qa-api` e `graphify`.

## Sincronização manual

Enquanto a automação do GitLab ainda não existe, a sincronização pode ser testada assim:

```powershell
node scripts/sincronizar-skills.mjs sincronizar `
  --config C:/automacao-crm/crm-backend-e2e-cypress/.agents/skills.config.json `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress `
  --versao local `
  --commit local
```

O resultado no consumidor será:

```text
.agents/
├── skills.config.json  <- escolha feita pelo projeto
├── skills.lock.json    <- versão e hashes gerados
└── skills/             <- cópia das skills selecionadas
```

O arquivo `skills.lock.json` não deve ser editado manualmente. Ele serve para detectar se a cópia
foi modificada fora da sincronização.

Para conferir uma sincronização existente:

```powershell
node scripts/sincronizar-skills.mjs verificar `
  --config C:/automacao-crm/crm-backend-e2e-cypress/.agents/skills.config.json `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress
```

## Atualizar uma skill existente

1. Altere somente os arquivos dentro de `skills/<nome-da-skill>/`.
2. Execute `npm run validar`.
3. Execute `npm test`.
4. Abra o Merge Request normalmente.

Uma alteração em uma dependência também impacta quem depende dela. Portanto, uma mudança em
`graphify` pode atualizar consumidores de `qa-api` e `qa-api-fuzz`.

## Adicionar uma nova skill

1. Crie `skills/<nome-da-skill>/` com seu `SKILL.md`.
2. Cadastre a skill no `catalog.json`.
3. Declare suas dependências, se existirem.
4. Execute `npm run validar` e `npm test`.

Exemplo de cadastro:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

## Para que serve o consumers.json

Ele informa quais projetos a futura pipeline deve consultar. Apenas adicionar um projeto nesse
arquivo não altera o projeto e não abre Merge Request nesta fase.

Na Fase 3, a pipeline usará essa lista para encontrar os consumidores afetados e abrir um MR usando
a identidade técnica criada manualmente no GitLab.
