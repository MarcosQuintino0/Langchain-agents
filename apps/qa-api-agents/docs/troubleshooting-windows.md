# Troubleshooting no Windows

Este guia complementa [Troubleshooting geral](troubleshooting.md). Execute PowerShell 7 sem elevação.
Com `uv run`/scripts, use `C:\Agents\apps\qa-api-agents`; para validar a wheel, mude
intencionalmente para um cwd fora do checkout.

## Diagnóstico inicial

```powershell
$PSVersionTable.PSVersion
Get-Command uv, git, node, graphify -ErrorAction SilentlyContinue
uv run python --version
.\scripts\doctor.ps1
```

Não imprima variáveis de ambiente completas; elas podem conter tokens.

## Python 3.12

O projeto recusa Python 3.13 e versões abaixo de 3.12.

```powershell
uv python list
uv python install 3.12
uv sync --frozen --all-groups
uv run python --version
```

Se `python` global aponta para Microsoft Store ou outra versão, isso não é problema desde que
`uv run python` seja 3.12. Não altere associações globais sem necessidade.

## uv ausente/PATH

```powershell
Get-Command uv -ErrorAction SilentlyContinue
$env:Path -split ';' | Where-Object { $_ }
```

Instale uv pelo canal oficial/aprovado e abra um terminal novo. Os scripts não modificam PATH nem
executam instalador remoto automaticamente. Evite misturar uma `.venv` criada por pip/Poetry; restaure
com `uv sync --frozen --all-groups`.

## Wheel instalada não encontra configs/prompts

Sintoma: `qa-agents` funciona com `uv run` no checkout, mas falha em outro diretório. Refaça um smoke
isolado:

```powershell
Set-Location C:\Agents\apps\qa-api-agents
$smokeRoot = Join-Path $env:TEMP "qa-agents-wheel-$([guid]::NewGuid())"
New-Item -ItemType Directory -Path $smokeRoot | Out-Null
uv build --wheel --out-dir (Join-Path $smokeRoot 'dist')
$wheel = Get-ChildItem (Join-Path $smokeRoot 'dist\qa_api_agents-*.whl')
$venv = Join-Path $smokeRoot 'venv'
uv venv $venv --python 3.12
uv pip install --python (Join-Path $venv 'Scripts\python.exe') $wheel.FullName
$env:QA_AGENTS_HOME = Join-Path $smokeRoot 'state'
Set-Location $smokeRoot
& (Join-Path $venv 'Scripts\qa-agents.exe') --help
& (Join-Path $venv 'Scripts\qa-agents.exe') doctor
```

Não deixe `PYTHONPATH` apontar para o checkout e não defina `QA_AGENTS_RESOURCE_ROOT` nesse smoke. A
wheel precisa conter `qa_agents/resources/configs` e `qa_agents/resources/prompts`, carregados por
`importlib.resources`. O override existe só para desenvolvimento, exige path absoluto e root completo.
Se o build contiver `.env`, `.qa-agents`, state, caches ou testes, rejeite o artefato.

## Execution policy

Sintoma: “running scripts is disabled on this system”. Consulte:

```powershell
Get-ExecutionPolicy -List
```

Siga a política da organização para assinar/liberar scripts. O projeto não muda execution policy. Se
necessário, execute os comandos uv manualmente ou use Git Bash:

```powershell
uv sync --frozen --all-groups
uv run qa-agents doctor
```

## Graphify

```powershell
uv run graphify --version
uv run python -c "import importlib.metadata as m; print(m.version('graphifyy'))"
Get-Command graphify -All
```

Quando a CLI é chamada por caminho absoluto dentro de uma venv não ativada, o `doctor` prioriza o
`graphify.exe` instalado ao lado do Python dessa venv antes de consultar o `PATH`. Isso evita que um
Graphify global antigo mascare a versão 0.9.26 instalada com a wheel. Se o check ainda apontar outro
executável, confirme que a wheel foi instalada com dependências e inspecione o path exibido pelo
próprio `doctor`.

A versão deve ser 0.9.26. Se um executável global antigo aparecer primeiro, use `uv run` e refaça o
sync congelado. Doctor também compara o manifesto da skill. Não edite o snapshot para coincidir com
uma instalação errada.

## Node e Cypress

```powershell
node --version
npm --version
Get-Command node, npm, npx
```

Node precisa ser >= 20.19. No projeto Cypress público:

```powershell
Set-Location C:\lab\runs\publico\cypress
npm install
npx cypress verify
```

Use o gerenciador/lockfile definidos pelo consumidor. Erros de download do binário podem envolver
proxy, CA ou cache do Cypress. Não rode instalador como administrador nem atualize o backend.

Doctor considera Cypress presente somente se declarado em `dependencies`/`devDependencies` do
`package.json` encontrado.

## Git ignore

Na aplicação:

```powershell
git check-ignore -v .qa-agents/.env .qa-agents/
```

No workspace:

```powershell
Set-Location C:\lab\runs\publico
git check-ignore -v .env .agents/state/qa-api-agents/
```

Sem output/exit code positivo, corrija o `.gitignore` daquela raiz. Não force add.

## ACL do env de runtime

`configure-openrouter` usa `icacls` quando disponível. Consulte ACL sem ler conteúdo:

```powershell
icacls C:\Agents\apps\qa-api-agents\.qa-agents\.env
```

Se herança/grants amplos persistirem por política do volume, mova o projeto para local privado ou
solicite ajuste ao administrador. Não cole a chave diretamente em `icacls`/terminal.

## OpenRouter e chave

```powershell
uv run qa-agents configure-openrouter
uv run qa-agents doctor --online
uv run qa-agents provider-probe --profile C2 --mode balanced
```

O primeiro comando usa prompt oculto e grava `<state_root>/.env`. No checkout, confira
`.qa-agents/.env`; na wheel, confira o `QA_AGENTS_HOME` configurado ou `~/.qa-agents/.env`. Explorer
pode ocultar extensões.

Não use `Get-Content` nesse arquivo para diagnosticar. Valide existência e ignore no checkout:

```powershell
Test-Path .qa-agents\.env
git check-ignore -q .qa-agents/
```

## Relay OpenRouter

Para relay interno, configure a base sem credencial embutida e injete o token efêmero pelo secret
store:

```powershell
$env:OPENROUTER_API_BASE = 'https://relay.internal/openrouter/v1'
# OPENROUTER_RELAY_TOKEN deve vir do mecanismo secreto aprovado.
uv run qa-agents doctor --online
```

O padrão, quando a variável está ausente, é `https://openrouter.ai/api/v1`. Userinfo
(`https://user:token@...`), query, fragmento, `ftp`, barra invertida e caracteres de controle são
recusados. Uma chamada online requer `OPENROUTER_RELAY_TOKEN` ou `OPENROUTER_API_KEY`; o token de relay
tem precedência. Não imprima nenhuma das variáveis para diagnosticar. O relay não desativa políticas
de provider, privacy, schema, reasoning ou budget.

## Provider benchmark

Defina um único slug verificado no env de runtime/secret store pelo seu editor seguro:

```dotenv
OPENROUTER_PROVIDER_ONLY=<slug-verificado>
```

Listas separadas por vírgula com mais de um item falham em benchmark. Não confunda nome humano com
slug. Rode o probe antes do run.

## Certificados e proxy

Em rede corporativa, Python/uv, Node/Cypress, OpenRouter e API do laboratório podem usar stacks TLS
diferentes. Configure a CA corporativa pelo mecanismo aprovado. Não use flags para ignorar
certificado.

Diagnostique separadamente:

```powershell
uv lock --check
node --version
uv run qa-agents doctor --online
```

Não mostre `HTTP_PROXY`, `HTTPS_PROXY` ou headers se contiverem credencial. Para suporte, informe
somente se proxy está presente e o tipo do erro TLS sanitizado.

## Paths, drives e UNC

Tools de agente esperam paths relativos abaixo das roots autorizadas e recusam drive/UNC. Opções CLI
podem receber roots absolutos explícitos, mas:

- Cypress deve permanecer dentro do workspace;
- backend/Cypress não podem se sobrepor;
- run state sempre fica no workspace;
- vault continua proibido;
- links/junctions não podem escapar.

Prefira paths sem junction e uma única unidade local. Workspaces em share de rede podem causar locks
SQLite e diferenças de permissões.

## Run ID inválido ou já existente

O ID aceito corresponde a `^[a-z0-9][a-z0-9-]{2,95}$`: minúsculas, dígitos e hífen, de 3 a 96
caracteres, começando por letra/dígito. Espaço, `_`, maiúsculas, separador de path e IDs curtos falham
antes da criação.

```powershell
uv run qa-agents run --workspace C:\lab\r\publico --run-id lab-c2-001
uv run qa-agents status --run-id lab-c2-001
```

`Run already exists` protege contra overwrite. Para um novo experimento, escolha outro ID e restaure o
baseline Cypress; para um run interrompido, use `status` e a retomada suportada. Não apague/renomeie o
diretório nem edite registry/checkpoint para contornar a colisão.

## Shard excede capacidade

Mensagens `exceeds shard capacity` surgem antes da chamada ao modelo. Consulte os valores não secretos
em `configs/limits.yaml`: cardinalidade do shard, janela de contexto, output máximo, margem e reserva
de reasoning. Contexto não é output. `high`/`xhigh` usa headroom da resposta; aumentar somente
`max_tokens` pode ultrapassar a janela ou aumentar custo/latência.

Reduza endpoints por shard (discovery), preserve planning por endpoint ou configure limites de um
modelo/provider cuja capacidade publicada comporte as duas equações. Um endpoint indivisível que não
cabe deve ficar bloqueado, não truncado. Compare o `capacity` persistido na fila/usage do shard sem
expor prompt.

## Inventário tem endpoints demais ou work unit excede 96 targets

Quando um OpenAPI público é passado explicitamente, ele é a superfície autoritativa. Scans de
annotations só enriquecem rotas `method + path` que existem no contrato; fragmentos de método sem o
prefixo do controller não podem criar endpoints adicionais. Confirme o path do contrato e inspecione
`endpoint-inventory.json`; não “corrija” o número filtrando o agregado depois.

Planning cria um shard e uma work unit por endpoint. Se vários endpoints compartilham o mesmo
resource, cada um recebe nome de spec derivado com hash e `owned_paths` exclusivo. Isso evita agregar,
por exemplo, mais que os 96 target IDs permitidos numa única work unit. IDs/path duplicados indicam
drift do reducer e devem falhar, não ser mesclados manualmente.

## Symlink/junction tests skipped

Criar symlink no Windows pode exigir Developer Mode ou privilégio. Um teste pode ser skipped quando a
conta não consegue criar o link. Isso não desativa as proteções de runtime.

Verifique:

```powershell
uv run pytest tests/unit/test_security_tools.py -rs
```

Registre o motivo do skip. Não execute toda a suíte como administrador apenas para eliminar o skip.

## SQLite locked

`checkpoints.sqlite` deve ficar em disco local e um único processo deve usar um `run_id`.

```powershell
uv run qa-agents status --run-id <id>
Get-Process python, qa-agents -ErrorAction SilentlyContinue
```

Não apague arquivos `.sqlite-wal`/`.sqlite-shm`, não copie banco aberto e não edite tabelas. Se um
antivírus retém o arquivo, use exclusão aprovada apenas para o diretório público de state ou aguarde o
processo; não desative proteção global.

Se o processo caiu entre shards, espere a instância anterior encerrar, confirme o mesmo `run_id` e
reconstrua a sessão pelo launcher/runtime suportado. Fila, referências e cursor fazem a execução
prosseguir do próximo ordinal. `qa-agents resume` deve ser usado somente quando `status` mostrar um
interrupt humano com uma das ações documentadas. Resultado faltante/duplicado ou hash divergente é
erro de integridade; não mova arquivos para “completar” a fila.

## Arquivo em uso durante repair

Editor, Cypress ou indexador pode manter um spec aberto. Feche processos que escrevem no mesmo
workspace e retome apenas quando não houver outra instância. A aplicação não coordena dois runs que
editam o mesmo Cypress simultaneamente.

## Encoding

Todos os JSON/Markdown são UTF-8. No PowerShell 7 isso é padrão; evite Windows PowerShell 5 redirecionar
conteúdo com encoding UTF-16. Os scripts não geram fixtures por redirecionamento.

Para validar JSON sem regravar:

```powershell
Get-Content -Raw -Encoding utf8 <arquivo.json> | ConvertFrom-Json | Out-Null
```

Não aplique esse comando a `.env`.

## Long paths

Snapshots e `node_modules` podem atingir limites legados. Use uma raiz curta, como
`C:\lab\r\<id>`, e habilite long paths conforme política corporativa. Não mova um run já iniciado;
crie outro em path curto.

## Firewall/antivírus

Falhas intermitentes podem vir de bloqueio de:

- `uv.exe`/Python para dependências/OpenRouter;
- `node.exe`/Cypress para API de teste;
- SQLite/atomic replace no run dir.

Solicite regra mínima para executável/destino público aprovado. Não desative firewall/antivírus.

## Schema, submission ou usage do laboratório

Use somente estes nomes: `lab-submission.schema.json` e `usage.schema.json`. A busca é pública, exata e
não recursiva em `contract/schemas`, `schemas` ou no task/schema explícito. Se `--lab-schema` for um
diretório, ele deve conter os nomes esperados. Schemas conflitantes, fora do draft 2020-12, com `$ref`
externo ou em private/results/runs/canary/vault são recusados.

```powershell
qa-agents export-lab-usage --run-id <id> --schema <schema-opcional>
Get-Content -Raw -Encoding utf8 C:\lab\r\publico\.agents\state\qa-api-agents\<id>\lab-usage.json |
  ConvertFrom-Json | Out-Null
```

A submission válida fica em `C:\lab\r\publico\cypress\lab-submission.json`, não apenas no diretório
de artefatos. Erro de título/tag significa que o binding target → spec → suite/title não foi
verificado; não invente texto. Usage `partial`/`unavailable` é correta quando métricas faltam; não
preencha tokens ou custo manualmente. Nunca use `Get-Content` em `.env` durante esse diagnóstico.

## Doctor via wrapper

```powershell
.\scripts\doctor.ps1 -Workspace C:\lab\runs\publico
.\scripts\doctor.ps1 -Online
```

`-Online` é opt-in e pode usar quota. O wrapper não lê/imprime a chave.

## Aceite no Windows

```powershell
.\scripts\run-acceptance.ps1
```

Com workspace e validação de run:

```powershell
.\scripts\run-acceptance.ps1 `
  -Workspace C:\lab\runs\publico `
  -RunId <id>
```

Online apenas quando autorizado:

```powershell
.\scripts\run-acceptance.ps1 -OnlineProbe -Profile C2 -Mode balanced
```

O script para no primeiro erro e não remove arquivos. Consulte
[Checklist de aceite](acceptance-checklist.md) para itens manuais.
