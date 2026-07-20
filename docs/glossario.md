# Glossário

| Termo | Definição neste projeto |
| --- | --- |
| Catálogo | `catalog.json`, que lista skills, paths e dependências. |
| Catálogo central | O repositório `qa-agent-skills` como fonte oficial. |
| Consumidor | Repositório que recebe skills em `.agents/skills`. |
| Dependência | Skill necessária para outra funcionar. |
| Skill direta | Declarada explicitamente pelo consumidor. |
| Skill transitiva | Instalada por ser dependência de outra. |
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
