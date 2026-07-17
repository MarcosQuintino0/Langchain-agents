# Guia prático

Este guia mostra as tarefas que o time realmente precisará executar. Não é necessário entender
o código do sincronizador para manter uma skill.

## Conceitos principais

- **Catálogo central:** este repositório, onde ficam as versões oficiais.
- **Projeto consumidor:** um projeto de automação que recebe uma ou mais skills.
- **Dependência:** uma skill necessária para outra funcionar. Por exemplo, `qa-api` precisa de
  `graphify`.
- **Sincronizador:** o script que consulta `consumers.json` e faz a cópia correta.

O sincronizador não é uma skill e não é usado pela IA. Ele é apenas uma ferramenta de manutenção
dos arquivos.

## Cadastrar um projeto consumidor

O projeto e suas skills são declarados somente no `consumers.json` central:

```json
{
  "projectPath": "nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress",
  "defaultBranch": "develop",
  "skills": ["qa-api", "qa-api-fuzz"]
}
```

Não é necessário criar um arquivo de configuração no projeto consumidor.

`defaultBranch` é a branch usada como base da sincronização e como destino do Merge Request.
No CRM, essa branch é `develop`. Outros projetos podem usar `master` ou `main`, conforme o fluxo
adotado pelo time.

Exemplos de seleção:

- automação de API: `qa-api`;
- automação de API com fuzzing: `qa-api` e `qa-api-fuzz`;
- futura automação frontend: `qa-frontend`.

As dependências não precisam ser repetidas. Ao selecionar `qa-api-fuzz`, o catálogo inclui
automaticamente `qa-api` e `graphify`.

## Sincronização manual

Enquanto a automação do GitLab ainda não existe, a sincronização pode ser testada assim:

```powershell
node scripts/sincronizar-skills.mjs sincronizar `
  --consumidor nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress `
  --versao local `
  --commit local
```

O resultado no consumidor será:

```text
.agents/
├── skills.lock.json  <- versão e hashes gerados
└── skills/           <- cópia das skills selecionadas
```

O arquivo `skills.lock.json` não deve ser editado manualmente. Ele serve para detectar se a cópia
foi modificada fora da sincronização.

Para conferir uma sincronização existente:

```powershell
node scripts/sincronizar-skills.mjs verificar `
  --consumidor nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress `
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

## O que acontecerá na Fase 3

A pipeline consultará `consumers.json`, encontrará os projetos afetados e abrirá um MR usando a
identidade técnica criada manualmente no GitLab. Não será necessário editar os consumidores quando
uma skill receber uma nova versão.
