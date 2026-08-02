# OpenRouter

## Integração

A aplicação usa a integração dedicada:

```python
from langchain_openrouter import ChatOpenRouter
```

Ela não adapta `ChatOpenAI` para uma base URL customizada. A implementação dedicada preserva
reasoning, provider routing, usage e metadata específica do OpenRouter. O modelo padrão é:

```text
deepseek/deepseek-v4-flash
```

Referências oficiais:

- [DeepSeek V4 Flash e providers](https://openrouter.ai/deepseek/deepseek-v4-flash#providers)
- [OpenRouter com LangChain](https://openrouter.ai/docs/guides/community/langchain)
- [Integração LangChain OpenRouter](https://docs.langchain.com/oss/python/integrations/chat/openrouter)
- [Quickstart OpenRouter](https://openrouter.ai/docs/quickstart)
- [API overview](https://openrouter.ai/docs/api_reference/overview)
- [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

## Configurar a chave

Não copie a chave para comando, script ou Markdown. Na raiz do projeto:

```sh
uv run qa-agents configure-openrouter
```

O prompt usa entrada oculta. O comando:

- recusa valor vazio/multiline;
- recusa escrever se `.env` não estiver ignorado;
- substitui apenas `OPENROUTER_API_KEY`, preservando outras linhas;
- grava atomicamente;
- tenta aplicar permissão exclusiva ao usuário;
- não imprime o valor.

Valide sem abrir `.env`:

```sh
git check-ignore -q .env
uv run qa-agents doctor --online
```

O doctor online faz uma chamada textual curta. O probe é mais completo e pode gerar múltiplas
chamadas faturáveis.

## Configuração

| Variável | Uso |
| --- | --- |
| `OPENROUTER_API_KEY` | segredo para online |
| `OPENROUTER_MODEL` | substitui o modelo efetivo de todos os papéis |
| `OPENROUTER_APP_TITLE` | identificação HTTP da aplicação |
| `OPENROUTER_APP_URL` | URL opcional da aplicação |
| `OPENROUTER_PROVIDER_ONLY` | slugs separados por vírgulas; benchmark exige exatamente um |
| `OPENROUTER_PROVIDER_SORT` | ordenação opcional do router |
| `OPENROUTER_REQUIRE_PARAMETERS` | exige suporte aos parâmetros; default true |
| `OPENROUTER_DATA_COLLECTION` | `deny` por padrão |
| `OPENROUTER_ZDR` | false por padrão |

Limites de tokens/retries/timeout e política estruturada ficam em `configs/models.yaml` e
`configs/limits.yaml`. Modelos/reasoning por papel ficam em `configs/profiles.yaml`.

## Reasoning

Valores aceitos pela aplicação: `high` e `xhigh`.

- C2: xhigh em todos os papéis;
- C3: xhigh em discovery, planner e auditor; high em builder, execution analyst e repairer.

O resumo de reasoning solicitado é `auto`. A aplicação registra o effort solicitado, sem assumir que
todo provider devolverá reasoning tokens ou summary. Ausência de metadata permanece ausência.

## Balanced

Modo padrão de desenvolvimento:

```sh
uv run qa-agents run --workspace <workspace> --profile C2 --mode balanced
```

Política efetiva:

```json
{
  "allow_fallbacks": true,
  "require_parameters": true,
  "data_collection": "deny",
  "zdr": false
}
```

`only` e `sort` são acrescentados quando configurados. O tracing tenta registrar provider, endpoint,
modelo efetivo, estratégia, tentativa, região e fallback observados. Como o router pode mudar de
provider, compare esses campos entre runs antes de comparar qualidade/custo.

## Benchmark

Benchmark exige reprodutibilidade de provider:

1. rode o probe balanced;
2. consulte os endpoints oficiais do modelo;
3. selecione um slug que suporte simultaneamente as capacidades exigidas;
4. configure exatamente um valor;
5. rode o probe benchmark;
6. congele profile, limits e ambiente do experimento.

`.env` local:

```dotenv
OPENROUTER_PROVIDER_ONLY=<slug-oficial-verificado>
```

Comando:

```sh
uv run qa-agents provider-probe --profile C2 --mode benchmark
uv run qa-agents run --workspace <workspace> --profile C2 --mode benchmark
```

No benchmark:

- `allow_fallbacks=false`;
- `only=[slug]`;
- `require_parameters=true`;
- falta/múltiplos providers é erro de configuração;
- indisponibilidade não troca modelo/provider silenciosamente.

O nome de exibição observado em metadata não deve ser usado como slug sem validação oficial.

## Capability probe

```sh
uv run qa-agents provider-probe --profile C2 --mode balanced
```

O comando executa separadamente:

1. texto simples;
2. tool calling;
3. tool calling strict;
4. structured output Pydantic;
5. `create_agent` com tool realmente executada + structured output;
6. reasoning high;
7. reasoning xhigh;
8. usage metadata;
9. modelo/provider/endpoint efetivos;
10. comportamento de fallback;
11. `require_parameters=true`;
12. `data_collection=deny`.

Saída sanitizada:

```text
.qa-agents/provider-probe.json
```

Cada check é pass/fail/inconclusive com detalhes mínimos. Fallback só recebe pass quando há evidência
do router; não observar fallback não é prova de que ele nunca ocorrerá. Qualquer fail faz a CLI
retornar exit code não zero.

O relatório não contém prompt completo, resposta integral, chave ou path sensível.

## Structured output

A ordem de estratégia é:

1. `ProviderStrategy(schema, strict=True)`;
2. se o provider indicar falta de capacidade, `ToolStrategy(schema)`;
3. validação Pydantic;
4. uma única repetição controlada de formato;
5. erro explícito se ainda inválido.

Não há parser permissivo de texto livre. Um erro de autenticação, rate limit ou regra de negócio não é
reinterpretado como falta de capability. O fallback muda o mecanismo de output, não o modelo.

## Identidade efetiva e fallback

O request habilita metadata do router. Quando a resposta fornece dados suficientes, o wrapper anexa
à metadata da mensagem:

- requested/effective model;
- provider e endpoint efetivos;
- router strategy/attempt/region;
- `fallback_observed`.

Esses campos podem faltar conforme endpoint/provider. Relatórios devem distinguir desconhecido de
false e provider solicitado de provider efetivo.

## Usage e custo

O callback coleta apenas campos observados:

- input tokens;
- cached input tokens;
- output tokens;
- reasoning tokens;
- total tokens;
- custo retornado;
- finish reason;
- duração/retries conhecidos.

Se total não for retornado, ele não é necessariamente derivado. Se preço não for fornecido
explicitamente à calculadora, o sistema não mantém uma tabela embutida potencialmente desatualizada.
Consequentemente, custo e custo por target podem ficar desconhecidos; isso é correto.

Use:

```sh
uv run qa-agents export-usage --run-id <id>
```

## Privacidade

O padrão pede `data_collection=deny` e mantém ZDR false, a menos que a organização configure outra
política. `require_parameters=true` tenta excluir providers que não suportem os parâmetros usados.

Antes de online:

- use somente workspace público autorizado;
- não inclua vault/gold/mutantes/avaliação privada;
- revise política/retensão do provider selecionado;
- não suponha que `data_collection=deny` substitui classificação de dados;
- não envie prompts ou traces completos a suporte.

Tracing local sanitizado é sempre produzido. LangSmith é separado e opt-in.

## LangSmith opcional

Variáveis:

```dotenv
LANGSMITH_TRACING=false
LANGSMITH_API_KEY=
LANGSMITH_PROJECT=qa-api-agents
LANGSMITH_ENDPOINT=
```

Quando explicitamente ativado, o runtime conecta o adapter a cada nó, usa `run_id` também como
thread/session, inclui papel/profile/fase em metadata sanitizada e oculta inputs/outputs. Sem chave,
ativação falha claramente. A aplicação continua totalmente funcional com false.

Habilite somente com autorização e política de retenção aprovadas. O adapter não torna apropriado o
envio de material privado.

## Comandos exatos

```sh
# Configurar a chave
uv run qa-agents configure-openrouter

# Diagnóstico online mínimo
uv run qa-agents doctor --online

# Probe C2 balanced
uv run qa-agents provider-probe --profile C2 --mode balanced

# Experimento C2
uv run qa-agents run --workspace <workspace-publico> --profile C2 --mode balanced

# Experimento C3
uv run qa-agents run --workspace <workspace-publico> --profile C3 --mode balanced
```

## Diagnóstico rápido

- key missing: configure com getpass; offline continua disponível;
- schema/tool fail: rode o probe e não desligue strict;
- benchmark config fail: forneça um slug único verificado;
- 429: respeite rate limit; não aumente loop/retries sem revisão;
- metadata ausente: mantenha campo desconhecido;
- provider indisponível em benchmark: falhe o experimento ou reprograme, sem fallback;
- custo ausente: não estime com preço não versionado.
