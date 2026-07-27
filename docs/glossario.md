# Glossário

Os termos desta página valem para a plataforma inteira. Cada skill pode ter vocabulário próprio —
o da `qa-api`, por exemplo, está em [Glossário da QA API](skills/qa-api/glossario.md).

## Catálogo e skills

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
| Frontmatter | Cabeçalho YAML entre `---` no início de `SKILL.md`. |
| `agents/openai.yaml` | Metadados de apresentação e prompt inicial; não substitui `SKILL.md`. |
| Runtime | Arquivos e dependências necessários durante o uso da skill no consumidor. |
| Projeção distribuída | Parte da fonte que permanece depois de aplicar `distribution.exclude`. |
| Profile | Configuração rastreável de uma execução, normalmente específica do produto. |

## Validação e distribuição

| Termo | Definição neste projeto |
| --- | --- |
| Gate | Verificação obrigatória que precisa passar antes de continuar ou declarar sucesso. |
| Conformidade | Verificação de que uma skill segue o padrão do projeto, identificada por regras `SKILL-0xx`. |
| Sincronizador | Script que valida, resolve, copia, gera lock e calcula impacto. |
| Publicador | Script que usa Git e API do GitLab para criar branch e MR. |
| Lock | Recibo `.agents/skills.lock.json` da instalação. |
| Hash | SHA-256 de paths e conteúdos usado para integridade. |
| Cálculo de impacto | Processo que liga arquivos alterados a skills e consumidores. |
| Idempotência | Repetir a execução sem criar branch/MR duplicado. |
| Artifact | Arquivo produzido por job e disponibilizado pelo GitLab. |
| CRLF/LF | Formatos de quebra de linha de Windows e Linux. |

## Release e acesso

| Termo | Definição neste projeto |
| --- | --- |
| Release | Estado imutável identificado por uma tag SemVer. |
| SemVer | Esquema `MAJOR.MINOR.PATCH`. |
| `defaultBranch` | Branch base da sincronização e destino do MR daquele consumidor. |
| Service account | Identidade técnica não humana usada pela pipeline. |
| Token | Credencial secreta da service account. |
| Protected variable | Variável disponível somente em refs protegidas. |
| Protected tag | Tag cuja criação é limitada por regra do GitLab. |

## Ferramentas externas

| Termo | Definição neste projeto |
| --- | --- |
| Graphify | Ferramenta usada por algumas skills para mapear a estrutura de um backend. |
| GitLab Duo | IA corporativa do GitLab que usa as skills presentes no consumidor. |

## Nomes parecidos

### Skill versus script

A skill orienta a IA. Um script executa uma operação determinística. O sincronizador não é uma
skill, e uma skill não é a pipeline.

### Configuração versus skill especializada

Configuração descreve como aplicar uma capacidade num produto. Skill especializada representa uma
capacidade diferente. Prefira configuração para peculiaridades locais.

### Tag versus branch

Branch se move com novos commits. Tag de release deve permanecer imutável.
