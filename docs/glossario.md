# Glossário

| Termo | Definição neste projeto |
| --- | --- |
| Catálogo | `catalog.json`, que lista skills, paths e dependências. |
| Catálogo central | O repositório `qa-agent-skills` como fonte oficial. |
| Consumidor | Repositório que recebe skills em `.agents/skills`. |
| Dependência | Skill necessária para outra funcionar. |
| Skill direta | Declarada explicitamente pelo consumidor. |
| Skill transitiva | Instalada por ser dependência de outra. |
| Reference | Instrução detalhada que a IA lê somente quando o fluxo correspondente precisa dela. |
| Asset | Arquivo reutilizável na saída, como template, schema ou catálogo. |
| Eval | Execução controlada de uma IA com prompt, skill e fixture, comparada com um gabarito externo. |
| Projeção distribuída | Parte da fonte que permanece depois de aplicar `distribution.exclude`. |
| `agents/openai.yaml` | Metadados de apresentação e prompt inicial; não substitui `SKILL.md`. |
| Frontmatter | Cabeçalho YAML entre `---` no início de `SKILL.md`. |
| Runtime | Arquivos e dependências necessários durante o uso da skill no consumidor. |
| Gate | Verificação obrigatória que precisa passar antes de continuar ou declarar sucesso. |
| Inventário QA API | Lista de método, rota, handler e evidência dos endpoints do escopo. |
| Categoria de teste | Área do catálogo aplicada a um endpoint, como fluxo principal, validação, segurança ou paginação. |
| Situação de cobertura | `coberta`, `não se aplica`, `bloqueada` ou `pendente` para uma combinação de endpoint e categoria. |
| Oráculo | Regra usada pelo teste para decidir se o comportamento observado está correto. |
| Handler compartilhado | Controller abstrato do backend do qual vários recursos herdam os mesmos endpoints. |
| Campeão | Recurso que prova um handler compartilhado em profundidade completa, para os demais herdarem essa prova. |
| Registro de handlers | `.agents/config/qa-api/handlers.json`, que declara o campeão de cada handler compartilhado. |
| Profundidade | Quanto cada recurso cobra por campo: `completa` no campeão, `contrato` em quem herda a prova dele. |
| Data-driven | Teste escrito uma vez e executado N vezes sobre uma tabela de dados (`forEach` sobre array literal). |
| Tag dinâmica | Linha de tag com `${...}` dentro de um loop data-driven, resolvida caso a caso pelo tooling. |
| Lista literal | Array escrito no próprio spec, sem import ou expressão — a única forma que o resolvedor aceita. |
| Cleanup | Remoção da massa criada ou restauração do estado alterado pelo teste. |
| Contrato normativo | Fonte aprovada que define o comportamento esperado, como OpenAPI ou requisito formal. |
| Sincronizador | Script que valida, resolve, copia, gera lock e calcula impacto. |
| Publicador | Script que usa Git e API do GitLab para criar branch e MR. |
| Lock | Recibo `.agents/skills.lock.json` da instalação. |
| Hash | SHA-256 de paths e conteúdos usado para integridade. |
| Release | Estado imutável identificado por uma tag SemVer. |
| SemVer | Esquema `MAJOR.MINOR.PATCH`. |
| Service account | Identidade técnica não humana usada pela pipeline. |
| Token | Credencial secreta da service account. |
| Protected variable | Variável disponível somente em refs protegidas. |
| Protected tag | Tag cuja criação é limitada por regra do GitLab. |
| `defaultBranch` | Branch base da sincronização e destino do MR daquele consumidor. |
| Cálculo de impacto | Processo que liga arquivos alterados a skills e consumidores. |
| Artifact | Arquivo produzido por job e disponibilizado pelo GitLab. |
| Idempotência | Repetir a execução sem criar branch/MR duplicado. |
| Profile | Configuração rastreável de uma execução, normalmente específica do produto. |
| Graphify | Ferramenta usada pelas skills para mapear estrutura do backend. |
| GitLab Duo | IA corporativa do GitLab que usa as skills presentes no consumidor. |
| CRLF/LF | Formatos de quebra de linha de Windows e Linux. |

## Nomes parecidos

### Skill versus script

A skill orienta a IA. Um script executa uma operação determinística. O sincronizador não é uma
skill; `qa-api` não é a pipeline.

### Configuração versus skill especializada

Configuração descreve como aplicar uma capacidade num produto. Skill especializada representa uma
capacidade diferente. Prefira configuração para peculiaridades locais.

### Tag versus branch

Branch se move com novos commits. Tag de release deve permanecer imutável.
