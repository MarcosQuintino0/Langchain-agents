# Segurança

## Modelo de confiança

A aplicação trata como não confiáveis:

- paths fornecidos pela CLI;
- conteúdo do backend, contrato, migrations, task e specs;
- argumentos sugeridos por modelos;
- outputs de Graphify, Node, Cypress e scripts do projeto;
- respostas online e roteamento do provider;
- JSON scripted fornecido para runs offline.

São autoridades locais explícitas:

- roots resolvidos de workspace, backend, Cypress, run e snapshot;
- mapa de ownership criado antes do fan-out;
- finding aprovado antes de reparo;
- allowlists fixas de tools, executáveis, scripts e variáveis de ambiente;
- hashes e referências persistidos no run.

Nenhum conteúdo lido concede nova permissão. Em especial, uma instrução no backend ou em um output de
comando não pode ampliar path, tool ou shell disponível.

## Segredos

`OPENROUTER_API_KEY` e `OPENROUTER_RELAY_TOKEN` nunca devem ser:

- incluída em código, YAML, Markdown, fixture ou argumento de processo;
- copiada para `.env.example` com valor real;
- impressa em terminal, exception, events, relatório ou metadata;
- entregue como conteúdo a um agente;
- commitada.

Configure-a somente com:

```sh
uv run qa-agents configure-openrouter
```

O comando usa `getpass`, preserva as demais linhas de `<state_root>/.env` e tenta restringir
permissões (`chmod 0600`; no Windows, ACL do usuário via `icacls` quando disponível). No checkout,
`state_root` é `.qa-agents/` e precisa estar ignorado; numa wheel, use `QA_AGENTS_HOME` ou o diretório
privado padrão `~/.qa-agents`. Revise sem exibir o conteúdo:

```sh
git check-ignore -q .qa-agents/
git status --short --ignored
```

Não leia `<state_root>/.env`, use `echo $OPENROUTER_API_KEY` ou comandos equivalentes em logs de
CI/suporte. Se houver suspeita de exposição, revogue a chave no OpenRouter, remova o artefato da área
compartilhada e só então gere outra.

O token de relay deve ser efêmero e com escopo mínimo. Quando as duas credenciais existem,
`OPENROUTER_RELAY_TOKEN` tem precedência; uma execução online sem nenhuma delas falha. Nunca embuta
credencial na URL do relay.

## Vault e dados privados

Nunca passe como `--workspace`, `--backend`, `--cypress`, `--skills`, `--task` ou offline script:

- vault ou private vault;
- gold, mutantes ou avaliação privada;
- credenciais do laboratório;
- diretório pai que contenha dados públicos e privados misturados.

Os validadores rejeitam componentes de path relacionados a vault e arquivos `.env`. Buscas de fonte
excluem variantes `.env`; o validador final procura paths com `vault` no estado do run. Isso é defesa
em profundidade, não autorização para montar um vault: o diretório privado jamais deve estar no
workspace visível.

## Fronteiras de path

Paths controlados por usuário/modelo passam por normalização lexical e resolução canônica. São
recusados:

- `..`, paths absolutos, drive/UNC e segmentos vazios onde se espera path relativo;
- symlinks ou junctions que escapem da raiz;
- wildcards amplos;
- NUL e formas incompatíveis com a plataforma;
- sobreposição entre backend e raiz Cypress gravável;
- run dir fora de `<workspace>/.agents/state/qa-api-agents`;
- snapshot fora do run dir;
- arquivo fora do ownership da work unit.
- run ID fora de `^[a-z0-9][a-z0-9-]{2,95}$` ou divergente entre registry, diretório e checkpoint.

O fato de um path começar textualmente com a raiz não basta: a checagem usa paths resolvidos e valida
cada ancestral relevante. Snapshots de skills recusam links antes da cópia.

`plan/run --run-id` valida a identidade antes de criar o diretório. Um run novo usa criação exclusiva
e recusa colisão; não reutiliza nem sobrescreve conteúdo existente. UUID é gerado somente quando o
operador/laboratório não fornece um ID. Resume/reconstrução valida a mesma identidade em todas as
fronteiras persistidas.

## Backend somente leitura

O backend pode ser lido pelas tools autorizadas, mas nunca é uma raiz de escrita. Antes de iniciar,
o sistema calcula SHA-256 da árvore; o hash é revalidado em discovery, Graphify, patches, validação
estrutural e `validate-run`.

Proteções complementares:

- Cypress e backend não podem se sobrepor;
- o run dir não pode se sobrepor ao backend;
- builders só aplicam patches abaixo da raiz Cypress;
- comandos de leitura verificam o hash esperado antes/depois quando aplicável;
- drift encerra o fluxo com blocker, em vez de redefinir silenciosamente o baseline.

Se outro processo alterar o backend durante um run, interrompa, investigue e inicie um novo run sobre
uma versão estável. Não “corrija” o hash no checkpoint.

## Escrita e ownership

O planner define paths da foundation e de cada resource builder. O manifest gate rejeita colisões por
igualdade ou ancestralidade. Em runtime:

- foundation escreve apenas paths compartilhados autorizados;
- cada branch escreve somente seus `owned_paths`;
- manifestos são materializados antes do primeiro spec e depois tratados como baseline;
- o repairer escreve apenas paths derivados de findings aprovados;
- `ArtifactStore` aplica single writer por owner/nome;
- patches têm limites de arquivos e bytes.

Um agente pode solicitar plan change, mas não alterar o plano por conta própria. A solicitação leva a
decisão humana material. A retomada usa `approve_plan_change` com IDs de target explícitos; o grafo
deriva a allowlist do work unit, registra a aprovação no checkpoint e só então permite a
implementação pelo builder ou repairer.
Para um target ainda ausente dos work units, o grafo aceita a mudança somente quando o endpoint
confirmado resolve para exatamente um work unit; ambiguidades são bloqueadas.
Categoria fora de CAT01–CAT12, `spec_path` fora do owner, endpoint sem work unit e ownership ambíguo
são recusados antes de qualquer patch.
Se o target existente estiver `naoAplica`, `pendente` ou `bloqueada`, a aprovação humana não autoriza
o repairer a reescrever artefatos planner-owned. O run é bloqueado com
`PLAN-CHANGE-REPLAN-REQUIRED`, preservando o manifesto e impedindo um falso verde.

## Tools e comandos

Agentes não recebem shell genérico. Cada papel recebe uma allowlist exata:

| Papel | Capacidades |
| --- | --- |
| Discovery | Graphify, busca e leitura limitada de fonte/contrato/migration |
| Planner | leitura e escrita de artefatos/manifestos autorizados |
| Builder | work unit, fontes atribuídas, arquivos owned, patch e plan-change request |
| Execution analyst | leitura de backend, specs e relatórios |
| Auditor | mesmas leituras e checks readonly fixos |
| Repairer | finding aprovado, arquivo owned e patch aprovado |

O executor determinístico usa argv com `shell=False`, ambiente reduzido, timeout e limite de output.
Ele **não executa scripts de `package.json`**: formatter, lint e Cypress são iniciados diretamente com
`node` a partir dos bins locais conhecidos de `prettier`, `eslint` e `cypress`; os validadores vêm do
snapshot da skill. Fontes carregadas pelo Cypress passam por bloqueios para `cy.exec`, `cy.task`,
`cy.readFile`/`cy.writeFile` e imports Node de filesystem/processo. Mudanças fora de Cypress/backend
dentro do workspace público tornam `workspace_unchanged=false` e impedem aprovação.

Isso é defesa em profundidade, não um sandbox de sistema operacional. Código JavaScript é executável;
portanto o processo só pode receber um workspace descartável que contenha material público. Vault,
`.env` do laboratório, gold, mutantes e diretórios pais mistos não podem ser montados. Para isolamento
contra código consumidor deliberadamente hostil, o laboratório deve executar a aplicação em uma
conta/VM sandbox sem acesso a esses roots.

## Submission e usage públicas

A descoberta de schemas é exata e não recursiva. Somente `lab-submission.schema.json` e
`usage.schema.json` são aceitos nos candidatos públicos documentados ou por `--lab-schema`/`--schema`
explícito. Paths com `private`, `results`, `runs`, `canary`, vault ou `.env` são recusados. O schema
deve declarar draft 2020-12, ter tamanho limitado, passar meta-validação e usar apenas `$ref` local;
schemas conflitantes exigem seleção explícita.

A submission autoritativa fica em `<workspace>/cypress/lab-submission.json`. Status `implemented`
só é permitido quando o target resolve para um spec público cujo suite/title, tags, método, rota,
categoria, hash e resultado foram extraídos e verificados. Título dinâmico ou inexistente nunca é
inventado. Falta de schema, erro de validação, target sem binding ou divergência entre plano e cenários
impede aprovação.

`<run_dir>/lab-usage.json` contém apenas os campos camelCase do contrato público. Tokens/custo
ausentes não são inferidos. `cachedInputTokens` é subcontagem de `inputTokens`, `reasoningTokens` de
`outputTokens`, e `totalTokens` não pode ser menor que a soma base conhecida. `partial` e
`unavailable` são estados legítimos. Prompts, respostas, authorization headers, chaves, tokens do
relay e paths privados não fazem parte do arquivo.

## Conteúdo da wheel

A wheel contém código, `configs/` e `prompts/` públicos necessários, acessados por
`importlib.resources`. O manifest de build exclui `.env`, registry/estado, caches, testes, build/dist
embutidos e qualquer arquivo privado do laboratório. `QA_AGENTS_RESOURCE_ROOT` só aceita override
absoluto, existente, não sensível e completo; não depende do cwd. O aceite deve instalar a wheel em
venv limpa, mudar para outro diretório e executar `qa-agents --help` e `qa-agents doctor` antes de
declarar o pacote operacional.

## Produção e HTTP

Runs completos executam Cypress e exercitam a API real configurada pelo workspace. Offline significa
somente que o LLM foi substituído; não impede HTTP do Cypress.

- Use apenas uma URL de laboratório/teste.
- O preflight aceita automaticamente apenas URL HTTP(S) loopback. Host não-loopback, URL ausente,
  dinâmica ou ambígua exige `confirm_non_production` depois da revisão de ambiente e tenant.
- A fonte efetiva (override `CYPRESS_BASE_URL` ou literal ativo em `cypress.config.*`) recebe
  fingerprint. Literais comentados são ignorados; configuração dinâmica permanece desconhecida.
- O fingerprint também cobre, somente por hash, os arquivos de configuração e valores `CYPRESS_*`.
  Mudança antes do Cypress ou depois de checkpoint bloqueia execução/retomada.
- A confirmação aprovada fica vinculada ao fingerprint em um campo próprio do checkpoint; decisões
  humanas posteriores não a apagam nem a transferem para outro alvo.
- Relatórios guardam apenas scheme, host e porta; userinfo, path, query e fragment não são persistidos.
- O operador continua responsável por verificar host, tenant, credenciais e política de cleanup.
- `scripts/run-example.*` exige uma flag adicional antes de permitir o comando `run`.
- Não confirme `accept_product_defect` nem uma exceção de produção sem autoridade humana.

## OpenRouter

`OPENROUTER_API_BASE` usa `https://openrouter.ai/api/v1` por padrão e pode apontar para um relay
interno HTTP(S) autorizado. A normalização recusa userinfo, query, fragmento, esquema diferente de
HTTP(S), barras invertidas e caracteres de controle sem reproduzir o input rejeitado na exceção. O
relay não é um proxy genérico: ele muda apenas endpoint/autenticação e continua sujeito às mesmas
policies, schemas, budgets, metadados sanitizados e regras de roteamento.

Política padrão:

```yaml
require_parameters: true
data_collection: deny
zdr: false
allow_fallbacks: true  # balanced
```

No modo balanced, o provider pode variar e o provider/modelo efetivos são registrados quando a API
os informa. No modo benchmark:

- configure exatamente um slug oficial em `OPENROUTER_PROVIDER_ONLY`;
- fallback é desabilitado;
- indisponibilidade é erro, não motivo para trocar de modelo ou retirar schema;
- execute `provider-probe` antes do experimento;
- preserve relatório do probe junto da evidência operacional, sem adicionar prompts/chave.

O fallback de structured output troca apenas a estratégia de formato (JSON Schema strict para tool
calling validado). Não autoriza trocar silenciosamente o modelo solicitado.

## Inventário e agregação incremental

O inventário determinístico enumera apenas declarações suportadas dentro do backend/contratos
públicos explícitos, usa paths relativos seguros e ordenação canônica. Discovery é particionado por
controller/resource; planning recebe um endpoint por shard. Nenhuma resposta de modelo pode inserir
novo endpoint, trocar method/route/resource ou ampliar fontes atribuídas.

Quando existe OpenAPI explícito, ele é autoritativo para a superfície method/route: annotations só
podem anexar evidência a pares presentes, não criar fragmentos sem prefixo de controller. O reducer
gera uma work unit/spec por endpoint; resources com múltiplos endpoints recebem sufixos hash e
ownership exclusivos, mantendo cada lista de targets dentro do limite de 96.

Cada tarefa e resultado carrega hashes. Reducers exigem o conjunto exato e recusam resultado
faltante, extra, duplicado, fora de shard ou de input divergente. O reducer de planning também impõe
CAT01–CAT12, CAT01 aplicável, CAT08 aplicável, target IDs únicos, manifests coerentes, work units
exatas e ownership sem sobreposição. Esses checks impedem que truncamento ou retomada parcial se
pareçam com cobertura completa.

A estimativa de output ocorre antes da chamada. Janela de contexto, completion máxima e reserva de
reasoning são limites distintos; um endpoint indivisível que não caiba é bloqueado em vez de ser
truncado. Elevar `max_tokens` sem confirmar a janela/capacidade do provider não é mitigação segura.

## Logs, traces e relatórios

Tracing local registra metadados mínimos: run, papel, fase, duração, tools, usage observado, identidade
efetiva, finish reason, retry conhecido e erro sanitizado. Não registra corpos integrais de prompt ou
resposta.

O sanitizador redige:

- nomes/valores de chaves e authorization headers;
- campos de prompt, input/output textual e mensagens;
- paths `.env`/vault;
- tokens que se pareçam com credenciais.
- credenciais e query/fragment da URL de execução.

Sanitização reduz risco, mas não torna um diretório público por definição. Antes de anexar evidência a
um ticket, abra somente os JSONs gerados, confirme que paths/metadados são aceitáveis e nunca anexe o
SQLite ou o snapshot inteiro sem revisão.

Usage ausente permanece `null`/ausente; custo só é calculado quando há preço explícito e dimensões de
token suficientes. Isso evita números “seguros” porém falsos.

## LangSmith

`LANGSMITH_TRACING=false` é o padrão e o produto funciona sem SaaS. Quando ativado, o runtime conecta
o adapter a cada nó, usa `run_id` como thread/session e configura ocultação de inputs/outputs e
metadata sanitizada. Habilitar telemetria externa exige, antes:

1. autorização organizacional;
2. revisão de retenção, região e acesso no projeto LangSmith;
3. `LANGSMITH_API_KEY` separada e protegida;
4. teste com fixture pública.

Definir `LANGSMITH_TRACING=true` transmite metadata sanitizada para o endpoint configurado; trate essa
mudança como habilitação de rede. O tracing local continua sendo a fonte obrigatória. Nunca use
LangSmith com workspace privado ou material do vault.

## Integridade do run

Após um run:

```sh
uv run qa-agents validate-run --run-id <id>
```

O comando verifica existência do checkpoint, hashes das referências conhecidas, hash atual do
backend, parse da trajetória, indicadores de segredo e paths de vault. Ele não substitui a revisão de
URL, acesso e dados feita antes da execução.

Não edite manualmente `checkpoints.sqlite`, referências JSON ou `snapshot-manifest.json`. Uma falha de
hash deve ser tratada como perda de integridade.

## Checklist antes de um run real

- [ ] Workspace contém somente material público autorizado.
- [ ] Vault/gold/mutantes/avaliação privada não estão montados.
- [ ] Backend e Cypress são roots distintos.
- [ ] URL e credenciais apontam para ambiente de teste.
- [ ] State local (`.qa-agents/` no checkout) e `.agents/state/qa-api-agents/` estão ignorados.
- [ ] `doctor --workspace` está verde.
- [ ] Skills e Graphify são da versão esperada.
- [ ] Probe online está verde para o profile/mode selecionado.
- [ ] Provider benchmark é um slug verificado, se aplicável.
- [ ] Relay, se usado, tem URL sanitizada e token efêmero; nenhuma credencial aparece no comando.
- [ ] Massa, tenant observador e cleanup estão autorizados.
- [ ] Limites de tempo, tokens, custo e reparos foram revisados.
- [ ] `run_id` do laboratório foi preservado e não colide com run anterior.
- [ ] Schemas públicos de submission/usage são draft 2020-12 e não vêm de área privada.
- [ ] Wheel instalada foi inspecionada e não contém segredo, estado, teste ou material do laboratório.

## Resposta a incidente

Se houver suspeita de segredo, acesso privado ou escrita no backend:

1. pare o run; não tente “limpar” executando mais agentes;
2. preserve `run_id`, timestamps e relatórios sanitizados;
3. revogue credenciais potencialmente expostas;
4. compare o backend com a origem confiável;
5. isole o run dir e não o envie a terceiros;
6. registre quais roots foram montados e qual comando foi usado;
7. só remova material após a política de incidente permitir;
8. corrija a fronteira e inicie um run novo, em vez de reutilizar checkpoint comprometido.
