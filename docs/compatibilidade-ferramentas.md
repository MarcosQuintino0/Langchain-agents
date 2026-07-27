# Compatibilidade entre ferramentas de IA

As skills deste catálogo são instaladas uma única vez, na pasta `.agents/skills/` do projeto
consumidor. A maioria das ferramentas de IA lê essa pasta automaticamente. Algumas poucas olham
para um lugar diferente e, por isso, precisam de um passo local — este guia ensina esse passo, do
início ao fim, sem pressupor conhecimento prévio.

!!! info "O sintoma que este guia resolve"
    Você abriu o Claude Code no projeto, digitou `/` para escolher uma skill e **ela não apareceu**,
    mesmo tendo rodado o sincronizador. O motivo não é um erro de instalação: é só que o Claude Code
    procura as skills em outra pasta. Em cinco minutos você corrige isso para sempre naquela máquina.

## Por que algumas ferramentas não enxergam a skill

Cada ferramenta de IA decidiu, por conta própria, **em qual pasta** vai procurar skills. O formato
do arquivo (`SKILL.md`) é o mesmo para todas — só o endereço muda. O nosso catálogo grava tudo em
`.agents/skills/`, que é o padrão aberto adotado pela maioria. As exceções apenas olham para a
própria pasta.

| Ferramenta | Onde ela procura skills | Precisa de passo extra? |
| --- | --- | --- |
| **Codex** | `.agents/skills/` (nativo) | Não |
| **Antigravity** | `.agents/skills/` (nativo) | Não |
| **Cursor** | `.agents/skills/` (nativo) | Não |
| **OpenCode** | `.agents/skills/`, `.claude/skills/` e `.opencode/skills/` | Não |
| **Claude Code** | somente `.claude/skills/` | **Sim** — criar um atalho |

!!! note "A regra em uma frase"
    Se a ferramenta lê `.agents/skills/`, não há nada a fazer. Se ela lê só a pasta dela, você cria
    um **atalho** dessa pasta para `.agents/skills/`. Uma cópia só de arquivos, com dois endereços.

## A ideia do atalho (junction)

Copiar as skills para várias pastas seria um problema: você teria duas ou três cópias que
desatualizam entre si. A solução correta é um **junction** — um atalho de pasta do Windows que faz
`.claude/skills` **ser** a mesma pasta que `.agents/skills`. Não há cópia: os arquivos existem uma
vez só, e o atalho é apenas um segundo nome para chegar até eles.

```text
projeto-consumidor/
├── .agents/
│   └── skills/            ← ÚNICA cópia real (o sincronizador grava só aqui)
│       ├── skill-a/
│       ├── skill-b/
│       └── skill-c/
└── .claude/
    └── skills  ──────────→ atalho para .agents/skills   (para o Claude Code)
```

Quando o Claude Code procura `.claude/skills/<skill>/SKILL.md`, o Windows o redireciona para
`.agents/skills/<skill>/SKILL.md`. Como não existe cópia, **toda atualização feita pelo sincronizador
aparece no atalho na mesma hora** — afinal, é a mesma pasta.

## Passo a passo: Claude Code

### 1. Confirme que as skills já foram instaladas

O atalho aponta para `.agents/skills/`, então essa pasta precisa existir antes. Abra o PowerShell
**na raiz do projeto consumidor** e rode:

```powershell
Test-Path .agents\skills
```

Se responder `True`, siga em frente. Se responder `False`, rode primeiro o sincronizador do
catálogo (veja [Sincronização manual](sincronizacao-manual.md)) — sem as skills instaladas, não há
para onde o atalho apontar.

### 2. Crie o atalho

Ainda na raiz do projeto, rode os dois comandos abaixo. O primeiro garante que a pasta `.claude`
existe; o segundo cria o atalho de fato.

```powershell
New-Item -ItemType Directory -Force -Path .claude | Out-Null
New-Item -ItemType Junction -Path .claude\skills -Target "$PWD\.agents\skills"
```

!!! tip "Não precisa de administrador"
    Diferente de um link simbólico, um **junction** não exige privilégio de administrador. Qualquer
    usuário cria o dele. Use `$PWD\.agents\skills` (caminho absoluto) para o atalho continuar
    correto mesmo que você rode o comando de outra pasta depois.

### 3. Verifique que ficou correto

```powershell
Get-Item .claude\skills | Select-Object LinkType, Target
```

O resultado esperado mostra `LinkType` igual a `Junction` e `Target` apontando para a `.agents\skills`
do seu projeto. Para confirmar que os arquivos aparecem pelo novo caminho:

```powershell
Get-ChildItem .claude\skills
```

Você deve ver as mesmas skills que estão em `.agents\skills` — se as duas listas batem, o atalho
está correto.

### 4. Impeça o atalho de ser versionado

O junction é um objeto **da sua máquina**. O Git não sabe transportá-lo para o computador de outra
pessoa: no clone do colega, ele viraria uma pasta vazia ou um arquivo quebrado. Por isso o atalho
**não deve ser commitado** — cada pessoa cria o seu na própria máquina.

Adicione ao `.gitignore` do consumidor:

```gitignore
# Atalho local para o Claude Code, que não lê .agents/skills.
# É específico da máquina (junction) e não deve ser versionado.
/.claude/skills/
```

!!! warning "Ignore o atalho, não a pasta inteira"
    Ignore `/.claude/skills/`, e **não** `/.claude/` por completo. O Claude Code também guarda ali
    arquivos que o time pode querer versionar, como `settings.json`. Bloquear a pasta toda esconderia
    essas configurações compartilhadas.

### 5. Teste no Claude Code

Abra o Claude Code no projeto e digite `/`. As skills instaladas devem aparecer na lista. Se você já
estava com o Claude Code aberto, reinicie-o para que ele releia a pasta.

## E o Cursor, o Codex, o Antigravity e o OpenCode?

Nenhum deles precisa de atalho: todos leem `.agents/skills/` nativamente. Depois que o sincronizador
instala as skills, elas já aparecem nessas ferramentas sem nenhum passo adicional. O atalho é
exclusivo do Claude Code.

## E em macOS ou Linux?

O conceito é idêntico; muda só o comando. Em vez de um junction, crie um **link simbólico** apontando
para `.agents/skills` a partir da raiz do projeto:

```bash
mkdir -p .claude
ln -s ../.agents/skills .claude/skills
```

As orientações de `.gitignore` e de "não versionar" valem da mesma forma.

## Perguntas frequentes

!!! question "Rodei o comando de novo e deu erro de que 'já existe'"
    É esperado e inofensivo: significa que o atalho já estava criado. Se quiser recriá-lo (por
    exemplo, porque estava apontando para o projeto errado), remova primeiro e crie de novo:

    ```powershell
    Remove-Item .claude\skills -Force
    New-Item -ItemType Junction -Path .claude\skills -Target "$PWD\.agents\skills"
    ```

    Remover o **atalho** com `Remove-Item` (sem `-Recurse`) apaga apenas o atalho — os arquivos reais
    em `.agents\skills` continuam intactos. Nunca use `-Recurse` aqui.

!!! question "O sincronizador vai apagar o meu atalho?"
    Não. O sincronizador mexe apenas dentro de `.agents/skills/` e no `.agents/skills.lock.json`.
    Pastas irmãs, como `.claude/` e `.cursor/`, são preservadas. Como o atalho aponta para
    `.agents/skills/`, toda atualização instalada pelo catálogo aparece por ele automaticamente.

!!! question "Fiz `git clone` numa máquina nova e a skill sumiu de novo"
    Correto: o atalho não viaja pelo Git. Em cada máquina nova, rode uma vez o sincronizador (para ter
    `.agents/skills/`) e depois recrie o atalho com o comando do passo 2. É um passo por máquina, não
    por projeto.

!!! question "Preciso fazer isso para o Cursor, o Codex, o Antigravity ou o OpenCode?"
    Não. Todos eles leem `.agents/skills/` diretamente. O atalho serve apenas para a ferramenta que
    só olha a própria pasta — hoje, o Claude Code.

## Checklist rápido (Claude Code)

- [ ] O sincronizador já rodou e `.agents\skills` existe (`Test-Path .agents\skills` → `True`).
- [ ] O atalho foi criado (`Get-Item .claude\skills` mostra `LinkType = Junction`).
- [ ] `Get-ChildItem .claude\skills` lista as skills esperadas.
- [ ] `/.claude/skills/` está no `.gitignore`.
- [ ] O `.gitignore` **não** bloqueia a pasta `.claude/` inteira.
- [ ] Ao digitar `/` no Claude Code, as skills aparecem.

## Referências externas

- [Especificação Agent Skills](https://agentskills.io/specification)
- [Agent Skills no OpenCode](https://opencode.ai/docs/skills/)
- [Agent Skills no Cursor](https://cursor.com/changelog/2-4)
- [Agent Skills no Google Antigravity](https://antigravity.google/docs/skills)
