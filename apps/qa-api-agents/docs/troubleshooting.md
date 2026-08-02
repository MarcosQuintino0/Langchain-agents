# Troubleshooting

Comece sempre por:

```sh
uv run qa-agents doctor
uv run qa-agents doctor --workspace <workspace>
uv run qa-agents --help
```

Os erros da CLI são sanitizados e retornam exit code `1`. Evite adicionar `--verbose` de ferramentas
externas se isso puder imprimir ambiente, headers ou credenciais.

## `uv` não encontrado

Sintoma: `uv: command not found`, “The term 'uv' is not recognized” ou setup encerra antes do sync.

1. instale uv pelo método oficial da sua organização;
2. abra um shell novo para atualizar PATH;
3. valide `uv --version`;
4. execute novamente `scripts/setup.*`.

Os scripts não fazem download por `curl | sh` nem pedem privilégio administrativo automaticamente.

## Python incompatível

O projeto exige `>=3.12,<3.13`.

```sh
uv python list
uv python install 3.12
uv sync --frozen --all-groups
uv run python --version
```

Use o Python da `.venv` gerenciada pelo uv; não misture pip global com o lockfile.

## Sync congelado falhou

Se `uv sync --frozen --all-groups` indicar lock desatualizado, não atualize automaticamente em uma
execução de laboratório. Em desenvolvimento:

```sh
uv lock --check
uv sync --all-groups
git diff -- pyproject.toml uv.lock
```

Aceite a atualização somente após revisar dependências. Para erro de proxy/certificado, use a
configuração corporativa de CA/proxy para uv; não desative TLS.

## Node ausente ou antigo

Doctor exige Node >= 20.19.

```sh
node --version
npm --version
```

Instale/ative uma versão compatível e reabra o shell. O manifest gate e a validação Cypress não podem
ser substituídos por “pass” manual quando Node está ausente.

## Graphify ausente ou versão errada

Doctor exige exatamente 0.9.26 e valida o manifesto da skill.

```sh
uv run graphify --version
uv tree | rg graphify
```

Restaure o ambiente com `uv sync --frozen --all-groups`. Se o executável global aparece primeiro no
PATH, execute sempre dentro de `uv run`. Não altere a skill para mascarar mismatch.

O discovery deve usar o fluxo `qa-reindex` do snapshot. Uma falha em `graphify extract` manual não é
razão para pular esse fluxo.

## Skills não localizadas

Erro típico: `Could not locate sibling qa-api and graphify skills`.

A raiz indicada precisa conter simultaneamente:

```text
<skills>/qa-api/SKILL.md
<skills>/graphify/SKILL.md
```

Ordem de busca:

1. `--skills` explícito;
2. `<workspace>/.agents/skills`;
3. fallback de desenvolvimento `C:\Agents\skills`.

Não aponte para uma das skills individualmente. Não use symlinks no snapshot.

## Manifesto Graphify rejeitado

Confirme `graphify/manifest.json`: version deve ser `0.9.26` e package `graphifyy`. Restaure a cópia
oficial; não edite o snapshot read-only de um run existente.

## `.env` ou estado não ignorado

Erros: `Refusing to write .env because Git does not ignore it`, `state_not_ignored` ou checks
`env_ignored`/`run_state_ignored` falhos.

Na raiz deste projeto:

```sh
git check-ignore -v .env .qa-agents/
```

No workspace consumidor:

```sh
git check-ignore -v .env .agents/state/qa-api-agents/
```

Adicione regras ao `.gitignore` correto. Não use `git add -f` nesses paths. Um workspace sem `.git`
não executa o gate de ignore, mas continua sujeito às mesmas regras de segurança operacional.

## Permissão para `.env`

No Windows, `configure-openrouter` tenta aplicar ACL do usuário via `icacls`; em Unix tenta modo
0600. Se a política corporativa bloquear a alteração, verifique permissões manualmente sem exibir o
conteúdo e mova o projeto para um volume que suporte ACL adequada.

Não execute o projeto como administrador só para contornar esse check.

## Chave OpenRouter ausente

Runs offline não precisam de chave. Para online:

```sh
uv run qa-agents configure-openrouter
uv run qa-agents doctor --online
```

Se `doctor --online` falhar, ele mostra apenas tipo/mensagem sanitizada. Confirme validade, saldo,
política de rede e modelo. Nunca cole a chave em issue ou terminal compartilhado.

## OpenRouter 401/403/429/timeout

- 401: reconfigure a chave; não imprima o valor atual.
- 403: confirme política da conta/provider/modelo.
- 429: aguarde a janela do provider; não aumente retries de forma indiscriminada.
- timeout: valide proxy, DNS e `llm_timeout_seconds` em `configs/limits.yaml`.

Use o probe com chamadas pequenas antes de um run completo. Não desabilite schema ou privacidade para
obter verde.

## Benchmark exige provider

Erro: benchmark requer exatamente um provider.

```dotenv
OPENROUTER_PROVIDER_ONLY=<slug-oficial-verificado>
```

Não use uma lista, nome de exibição ou slug inventado. Rode:

```sh
uv run qa-agents provider-probe --profile C2 --mode benchmark
```

Se o provider estiver indisponível, benchmark deve falhar; use balanced apenas se o protocolo do
experimento permitir, nunca silenciosamente.

## Structured output inválido

O runner permite uma tentativa de formato. Depois falha com erro estruturado. Causas comuns:

- fixture offline não corresponde ao schema do papel;
- lista scripted terminou;
- provider não suporta response format strict e tool calling compatível;
- modelo retornou múltiplas tools ou texto livre;
- um campo extra foi incluído em schema `extra=forbid`.

Para offline, valide o JSON e compare cada objeto com os schemas em `src/qa_agents/schemas/`, na ordem
das chamadas. Para online, rode o provider probe. Não crie parser permissivo de texto livre.

## Offline script esgotado

Cada valor da lista é consumido uma vez. Builders paralelos e reparos podem consumir mais de uma
resposta do papel `builder`/`repairer`. Inclua respostas suficientes para o caminho esperado e não
reutilize um script de cenário aprovado em cenário de reparo sem revisar a ordem.

O JSON raiz deve ser objeto, as chaves devem ser papéis válidos e cada lista usada deve ser não vazia.

## Layout ambíguo

Erro: `Could not uniquely discover backend` ou Cypress project.

Use paths explícitos:

```sh
uv run qa-agents run \
  --workspace <workspace> \
  --backend services/api \
  --cypress qa/api-tests
```

O Cypress precisa estar dentro do workspace. Backend e Cypress não podem se sobrepor. Não aponte para
um diretório pai comum como ambos os roots.

## Path, traversal, link ou vault recusado

Esse erro é uma proteção, não uma falha transitória. Resolva criando um workspace público com paths
reais e separados. Não substitua junction, `..` ou path absoluto por outra forma textual que alcance
o mesmo diretório proibido.

## Possível produção

Somente alvo HTTP(S) loopback segue automaticamente. Host não-loopback, alvo ausente, dinâmico ou
ambíguo interrompe o preflight. Verifique host, ambiente e tenant. A continuação só é aceitável quando
uma autoridade humana confirma que o endpoint não é produção; caso contrário use `stop` e corrija o
ambiente. Comentários que mencionam `baseUrl` não configuram o alvo. Expressões dinâmicas continuam
desconhecidas e exigem confirmação; seus valores `CYPRESS_*` entram somente por hash no fingerprint.
Mudança de `CYPRESS_BASE_URL`, de uma variável `CYPRESS_*` ou de `baseUrl` após checkpoint é recusada
e exige novo run.

## Cypress não detectado

Doctor procura `package.json` no workspace ou em `<workspace>/cypress` e exige Cypress em
`dependencies` ou `devDependencies`.

```sh
cd <projeto-cypress>
npm install
npx cypress verify
```

Use o lockfile e o gerenciador definidos pelo consumidor. Não deixe o script da aplicação instalar ou
atualizar dependências do backend.

## Formato/lint/manifest gate falhou

Inspecione o artefato versionado de validação estática e os events, não apenas o terminal. Causas:

- bin local de `prettier` ou `eslint` ausente em `node_modules`/dependências;
- manifestos inválidos ou escritos após specs;
- paths alterados fora do ownership;
- padrão Cypress proibido;
- hash do backend mudou;
- segredo detectado;
- validador `validar-suite-gerada.mjs` rejeitou o recurso.

Não remova check nem enfraqueça expectativa. Corrija via finding/repair autorizado ou termine
incomplete.

## Execução Cypress bloqueada/falhou

`blocked` significa que a execução não forneceu uma prova válida; não é igual a teste aprovado.
Confira os escopos smoke, changed resource e full suite no relatório versionado. Separe:

- falha do teste;
- defeito do produto;
- infraestrutura/autenticação;
- massa/estado inicial;
- flake reproduzível;
- não executado.

O execution analyst classifica evidência; não edita na primeira análise.

## SQLite locked ou checkpoint inválido

Não execute duas instâncias com o mesmo `run_id`. Confirme que o processo anterior terminou e use:

```sh
uv run qa-agents status --run-id <id>
```

Se o SQLite estiver corrompido, preserve o run dir e inicie um run novo. Não apague `-wal`/`-shm` nem
edite tabelas manualmente. Antivírus/network filesystem podem causar locks; prefira volume local.

## Run não encontrado

`resume/status/inspect` usam `.qa-agents/registry.json` na raiz desta instalação. O run pode existir no
workspace, mas não estar registrado nesta cópia do projeto. Não fabrique uma entrada: use a instalação
que criou o run ou um procedimento de recuperação auditado.

## Offline run não retoma

O registry guarda o path absoluto do offline script. Se ele foi movido/removido, restaure o mesmo
arquivo no mesmo path e confirme que não mudou. Também preserve workspace, backend, Cypress e skills.

## Hash de artefato/backend mudou

`validate-run` deve falhar. Descubra qual processo alterou o arquivo; não atualize hashes no JSON ou
checkpoint. Um backend alterado exige run novo sobre baseline estável. Um artefato alterado invalida a
cadeia de evidência daquele run.

## Usage ou custo ausente

Isso pode ser correto. O sistema não inventa metadata não devolvida pelo provider/fixture e não usa
tabela de preço implícita possivelmente desatualizada. Compare `events.ndjson`, `usage.json` e
`run-summary.json`; ausência deve permanecer marcada como desconhecida.

## LangSmith não recebe traces

Tracing local funciona independentemente. Confirme:

- `LANGSMITH_TRACING=true` somente após autorização;
- chave/projeto/endpoint corretos;
- política de rede e retenção.

O runtime conecta o adapter por nó e usa `run_id` como thread/session. Não desative ocultação de
inputs/outputs para diagnosticar com dados reais. Reproduza com fixture pública.

## Proxy e certificados

Configure CA/proxy conforme a política corporativa para uv, Python, Node e OpenRouter. Evite flags que
desabilitem verificação TLS. Diferencie:

- uv falha ao baixar dependência;
- Node/Cypress falha ao baixar/verificar binário;
- OpenRouter falha no HTTPS;
- API do laboratório não é alcançável.

Teste cada camada com o menor comando possível e sem imprimir headers.

## PowerShell bloqueia scripts

Prefira uma política assinada/aprovada pela organização. Para uma execução pontual, a decisão de usar
`-ExecutionPolicy Bypass` pertence ao operador e à política local; os scripts deste projeto não mudam
a execution policy.

Como alternativa, execute os comandos `uv ...` documentados manualmente ou use Git Bash com os
scripts `.sh`.

## Coleta segura para suporte

Compartilhe, após revisão:

- versão do comando (`--help`, `--version` de dependências);
- nome/status dos checks do doctor;
- `run_id`, status e `next`;
- codes de blockers;
- relatório sanitizado de validação.

Não compartilhe `.env`, checkpoint SQLite, snapshot inteiro, backend, prompts/respostas integrais,
headers ou diretório de vault.
