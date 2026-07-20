# Lock, hashes e integridade

O lock é o recibo da sincronização. Ele permite responder: **de onde veio**, **qual versão foi
instalada**, **quais dependências entraram** e **se alguém modificou a cópia**.

## Exemplo comentado

```json
{
  "schemaVersion": 1,
  "catalogProject": "nexdom/.../qa-agent-skills",
  "consumerProject": "nexdom/.../crm-backend-e2e-cypress",
  "resolvedRelease": "v1.2.1",
  "resolvedCommit": "d331e9fa3009c45e1c06178b4efff1bb066203db",
  "installed": [
    {
      "name": "graphify",
      "direct": false,
      "sha256": "fb1c0615...",
      "files": 9
    }
  ]
}
```

| Campo | Como interpretar |
| --- | --- |
| `catalogProject` | Impede usar um lock de outro catálogo. |
| `consumerProject` | Impede copiar lock entre consumidores. |
| `resolvedRelease` | Tag SemVer que originou a cópia. |
| `resolvedCommit` | Commit imutável apontado pela tag. |
| `direct` | `true` se declarada no consumidor; `false` se veio como dependência. |
| `sha256` | Impressão digital de paths e conteúdos. |
| `files` | Quantidade de arquivos usada como verificação adicional. |

## Como o hash é calculado

Para cada skill:

1. lista todos os arquivos recursivamente;
2. rejeita link simbólico;
3. ordena os caminhos;
4. adiciona caminho relativo e conteúdo ao SHA-256;
5. normaliza `CRLF` para `LF` em texto UTF-8;
6. preserva cada byte de arquivos binários.

```mermaid
flowchart LR
    FILES[Arquivos ordenados] --> TYPE{Texto UTF-8?}
    TYPE -- Sim --> LF[Normalizar CRLF para LF]
    TYPE -- Não --> RAW[Preservar bytes]
    LF --> HASH[SHA-256 de path + conteúdo]
    RAW --> HASH
    HASH --> LOCK[skills.lock.json]
```

## Por que normalizar quebra de linha

Windows normalmente usa `CRLF`; o runner Linux usa `LF`. Sem normalização, o mesmo conteúdo Git
teria impressões digitais diferentes.

```text
Windows: "linha 1\r\nlinha 2\r\n"
Linux:   "linha 1\nlinha 2\n"

Depois da normalização: ambos usam LF para o cálculo.
```

Essa correção não ignora mudanças no texto. Alterar uma letra, adicionar arquivo ou renomear path
continua mudando o hash.

## O que acontece com edição manual

Se alguém editar `.agents/skills/qa-api/SKILL.md` diretamente no consumidor:

```powershell
node scripts/sincronizar-skills.mjs verificar `
  --consumidor grupo/projeto `
  --projeto C:/caminho/projeto
```

retornará uma divergência. A resposta correta é:

1. entender por que a mudança foi feita;
2. levar a melhoria genérica para o catálogo central, ou mover a peculiaridade para configuração
   local;
3. restaurar a cópia gerenciada por nova sincronização;
4. nunca “corrigir” o hash manualmente.

## O lock é segurança criptográfica?

Ele é um mecanismo de integridade e rastreabilidade, não uma assinatura digital. Uma pessoa com
permissão de escrita poderia alterar arquivos e lock juntos. A proteção real combina:

- branch protegida;
- revisão de MR;
- autoria do QA Skills Bot;
- tag protegida;
- histórico Git;
- validação de hash.
