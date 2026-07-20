# Guia prático

Esta é a página de consulta rápida para tarefas do dia a dia. Cada procedimento indica o que pode
mudar, quais validações rodar e qual resultado esperar.

## Antes de qualquer alteração

```powershell
git switch master
git pull --ff-only
git switch -c branchMarcosSkills
npm ci --no-audit --no-fund
```

Use a convenção de branch adotada pelo time. O importante é partir da `master` atualizada e não
misturar mudanças locais antigas.

## Atualizar uma skill existente

Exemplo: melhorar uma regra genérica de `qa-api`.

1. Altere somente `skills/qa-api/...`.
2. Revise se a mudança também exige atualização da documentação interna da skill.
3. Rode:

```powershell
npm run validar
npm test
npm run docs:build
```

4. Confira o diff: nenhuma cópia em projeto consumidor deve ser editada.
5. Faça commit, push e MR para a `master` central.
6. Depois do merge, execute `criar-release` na pipeline mais recente da `master`.
7. Revise os MRs abertos pelo bot.

!!! example "Impacto esperado"
    Alterar `qa-api` seleciona consumidores de `qa-api` e também de `qa-api-fuzz`, porque fuzzing
    depende de `qa-api`.

## Corrigir apenas documentação da plataforma

Arquivos dentro de `docs/` explicam a plataforma, mas não são copiados para `.agents/skills`.
Normalmente essa mudança não abre MR nos consumidores.

```powershell
npm run docs:build
```

Se a documentação interna de uma skill mudar, como `skills/qa-api/docs/manual-uso.md`, a skill é
considerada impactada e os consumidores recebem atualização.

## Adicionar uma skill

1. Crie `skills/<nome>` com pelo menos `SKILL.md`.
2. Se houver portal próprio, crie `docs/` e `mkdocs.yml` na skill.
3. Cadastre path e dependências em `catalog.json`.
4. Adicione a skill ao menu principal do `mkdocs.yml`, se possuir documentação navegável.
5. Adicione testes de resolução ou validação quando necessário.
6. Rode validação, testes e build da documentação.
7. Faça MR central.

Exemplo:

```json
"qa-frontend": {
  "path": "skills/qa-frontend",
  "dependencies": []
}
```

!!! warning "Não copie `qa-api` para começar"
    Uma nova skill deve representar uma capacidade distinta. Copiar uma skill grande para trocar
    nomes cria duas fontes que precisarão receber as mesmas correções manualmente.

## Alterar dependências

Antes de adicionar uma dependência, responda:

- a skill realmente não funciona sem ela?
- a dependência é genérica ou pertence a um produto?
- a direção está correta?
- existe risco de ciclo?

Depois altere `catalog.json` e rode os testes. Mudança no catálogo impacta todas as skills porque
pode alterar a composição instalada.

## Cadastrar consumidor

Adicione uma entrada a `consumers.json`:

```json
{
  "projectPath": "grupo/projeto-api-automation",
  "defaultBranch": "develop",
  "skills": ["qa-api"]
}
```

Fora do código, um Owner/Maintainer deve:

1. adicionar `@qa-skills-bot` como `Developer` no consumidor;
2. confirmar que `develop` existe;
3. proteger `develop` e exigir MR;
4. confirmar que a service account pertence a um grupo capaz de acessar o projeto.

O sincronizador inclui `graphify` automaticamente.

## Mudar skills de um consumidor

Exemplo: habilitar fuzzing:

```diff
- "skills": ["qa-api"]
+ "skills": ["qa-api", "qa-api-fuzz"]
```

O cálculo compara o cadastro anterior e o atual. Somente esse consumidor será selecionado pela
mudança de cadastro, além de consumidores afetados por alguma skill alterada na mesma release.

## Mudar a branch de destino

```diff
- "defaultBranch": "master"
+ "defaultBranch": "develop"
```

Antes da release, crie `develop` a partir da base correta e proteja-a. O publicador clona a branch
configurada; ele não combina automaticamente conteúdo de outra branch auxiliar.

## Fazer sincronização local

Use quando estiver desenvolvendo ou investigando sem publicar tag:

```powershell
node scripts/sincronizar-skills.mjs sincronizar `
  --consumidor nexdom/tecnologia/qualidade/crm/crm-backend-e2e-cypress `
  --projeto C:/automacao-crm/crm-backend-e2e-cypress `
  --versao local `
  --commit local
```

Detalhes e cuidados estão em [Sincronização manual](sincronizacao-manual.md).

## Preparar uma release

1. Confirme que o MR central foi mesclado.
2. Confirme `validar` e `calcular-impacto` verdes na pipeline mais recente da `master`.
3. Confirme que a versão foi atualizada no MR conforme
   [Releases e versionamento](releases-e-versionamento.md).
4. Confirme tags `v*` protegidas.
5. Confirme token e flag de publicação.
6. Execute a job manual `criar-release`.
7. Acompanhe a nova pipeline da tag.
8. Revise cada MR consumidor.

## Checklist antes do commit

- [ ] A mudança está no repositório correto.
- [ ] Nenhum segredo entrou no diff.
- [ ] Nenhuma cópia gerada foi editada como fonte.
- [ ] JSON está válido.
- [ ] `npm run validar` passou.
- [ ] `npm test` passou.
- [ ] `mkdocs build --strict` passou.
- [ ] O impacto esperado está claro na descrição do MR.
