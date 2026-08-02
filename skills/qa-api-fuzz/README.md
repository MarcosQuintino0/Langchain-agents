# QA API Fuzz

Fuzzing investigativo de API com profile versionado, lifecycle seguro, cleanup verificável e descoberta assistida por IA.

## Uso simples

Depois que a IA preparar `.agents/config/qa-api-fuzz/profiles/<api>.profile.json`:

```bash
npm run qa:fuzz -- <api>
```

O comando principal executa validação, preflight, casos diretos seguros, workflows marcados para smoke, oráculos, cleanup e relatórios. `PUT`, `PATCH` e `DELETE` dependentes de massa devem usar `execution.strategy=workflow-only`; assim o smoke cria seu próprio recurso antes de alterá-lo ou excluí-lo.

Uso completo e investigacao:

```bash
npm run qa:fuzz -- <api> plan
npm run qa:fuzz -- <api> full
npm run qa:fuzz -- <api> replay F001
```

## Primeira preparação

Peça à IA: `Prepare e rode o smoke fuzz da API <nome>`. A skill procura OpenAPI; quando ele não existe, usa `qa-api`, Graphify como mapa e o backend real como contrato.

Os scripts de preparacao sao internos e normalmente executados pela IA:

```bash
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api <api>
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-lint.mjs --api <api>
node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-preflight.mjs --api <api>
```

## Ambiente

```text
QA_FUZZ_BASE_URL=http://localhost:3100
QA_FUZZ_AUTH_HEADER=Authorization: Bearer <token>
```

Não grave credenciais no profile. Smoke autônomo aceita somente local/dev/QA isolado; full exige profile aprovado.

## Relatórios

```text
.agents/state/qa-api-fuzz/reports/<api>/fuzz-report.html
.agents/state/qa-api-fuzz/reports/<api>/fuzz-report.json
.agents/state/qa-api-fuzz/reports/<api>/fuzz-report.md
.agents/state/qa-api-fuzz/reports/<api>/cleanup-ledger.json
```

- HTML: leitura direta dos achados, cobertura, execução e botão para copiar o cURL completo.
- JSON: fonte técnica para replay e automação.
- Markdown: resumo portátil opcional.

JSON e Markdown permanecem sanitizados. O HTML escapa conteúdo potencialmente malicioso, mas
contém propositalmente os headers efetivamente enviados dentro dos cURLs, inclusive
`Authorization`/token sem máscara, para importação no Insomnia. Por isso o HTML é um artefato
sensível: mantenha `.agents/state/` no `.gitignore`, não compartilhe o arquivo e não o anexe em
chamados.

Mantenedores podem validar o motor sem acessar ambiente externo com:

```bash
node --test .agents/skills/qa-api-fuzz/tests/qa-fuzz.test.mjs
```
