# Guia prático

Esta é a página de consulta rápida para tarefas do dia a dia. Cada procedimento indica o que pode
mudar, quais validações rodar e qual resultado esperar.

!!! note "Os exemplos desta página são fictícios"
    `skill-a` e `skill-b` ilustram o mecanismo sem depender de como o catálogo está hoje — leia
    `skill-b` como "uma skill que depende de `skill-a`". Para as skills reais, veja o `catalog.json`.

## Antes de qualquer alteração

```powershell
git switch master
git pull --ff-only
git switch -c minha-branch-de-trabalho
npm ci --no-audit --no-fund
```

Use a convenção de branch adotada pelo time. O importante é partir da `master` atualizada e não
misturar mudanças locais antigas.

## Atualizar uma skill existente

1. Altere somente `skills/<nome-da-skill>/...`.
2. Revise se a mudança também exige atualizar as referências operacionais ou o manual humano em
   `docs/skills/<nome-da-skill>/`.
3. Rode:

```powershell
npm run validar
npm run validar:skills
npm test
npm run docs:build
```

4. Suba a versão no mesmo MR — a mudança em `skills/` chega ao consumidor:

```powershell
npm run versao:minor
```

5. Confira o diff: nenhuma cópia em projeto consumidor deve ser editada.
6. Faça commit, push e MR para a `master` central.
7. Depois do merge, execute `criar-release` na pipeline mais recente da `master`.
8. Revise os MRs abertos pelo bot.

!!! example "Impacto esperado"
    Alterar `skill-a` seleciona os consumidores que a declaram **e** os que declaram `skill-b`,
    porque `skill-b` depende dela. O impacto sobe pela cadeia de dependências, nunca desce.

## Corrigir apenas documentação da plataforma

Arquivos dentro de `docs/` explicam a plataforma, mas não são copiados para `.agents/skills`.
Normalmente essa mudança não abre MR nos consumidores.

```powershell
npm run docs:build
```

A distinção que importa: documentação **da plataforma** fica em `docs/` e não viaja. Instrução
operacional **da skill** fica dentro de `skills/<nome-da-skill>/`, viaja no pacote, e alterá-la
torna a skill impactada — os consumidores recebem atualização.

## Adicionar uma skill

Use o guia completo [Adicionar uma nova skill](adicionar-nova-skill.md). Ele separa claramente:

- o que é obrigatório e o que é recomendado;
- quando alterar `catalog.json` e `consumers.json`;
- como documentar, testar e excluir materiais que não devem chegar ao consumidor.

Não copie uma skill existente para trocar nomes. Comece por um `SKILL.md` pequeno e acrescente
somente os recursos que a nova capacidade realmente precisa.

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
  "projectPath": "grupo/projeto-automation",
  "defaultBranch": "develop",
  "skills": ["skill-b"]
}
```

Fora do código, um Owner/Maintainer deve:

1. adicionar `@qa-skills-bot` como `Developer` no consumidor;
2. confirmar que a branch de destino existe;
3. protegê-la e exigir MR;
4. confirmar que a service account pertence a um grupo capaz de acessar o projeto.

Declare somente as skills usadas diretamente: o sincronizador inclui as dependências
automaticamente.

## Mudar skills de um consumidor

```diff
- "skills": ["skill-b"]
+ "skills": ["skill-b", "skill-c"]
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
  --consumidor grupo/subgrupo/projeto-automation `
  --projeto C:/caminho/para/projeto-automation `
  --versao local `
  --commit local
```

O `--consumidor` é o `projectPath` exato como está no `consumers.json`; o `--projeto` é onde o
repositório está clonado na sua máquina.

Detalhes e cuidados estão em [Sincronização manual](sincronizacao-manual.md).

## Preparar uma release

1. Confirme que o MR central foi mesclado.
2. Confirme `validar` e `calcular-impacto` verdes na pipeline mais recente da `master`.
3. Confirme que a versão foi atualizada no MR com `npm run versao:patch|minor|major`, conforme
   [Releases e versionamento](releases-e-versionamento.md#qual-usar).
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
- [ ] `npm run validar:skills` passou.
- [ ] A versão foi incrementada, se a mudança altera `skills/` ou `catalog.json`.
- [ ] `npm test` passou.
- [ ] `mkdocs build --strict` passou.
- [ ] O impacto esperado está claro na descrição do MR.
