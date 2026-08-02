---
name: qa-api-fuzz
description: Cria profiles rastreaveis e executa fuzzing investigativo de APIs com ou sem OpenAPI, usando qa-api, Graphify, backend real, schemas Cypress e contratos JSDoc quando necessario.
---

# Skill: QA API Fuzz

Use esta skill para fuzzing investigativo. Ela nao substitui os testes Cypress oficiais da `qa-api`.

## Experiencia principal

Depois de existir um profile canonico, o usuario precisa apenas de:

```bash
npm run qa:fuzz -- users
```

O comando carrega/migra o profile, executa lint e preflight, gera casos, executa workflows smoke seguros, envia requests, limpa recursos e gera report HTML/JSON. `smoke` e o modo padrao.

## Preparacao pela IA

Quando o profile nao existir, leia integralmente `agents/profile-builder.md` e siga a rota de descoberta aplicavel:

1. OpenAPI/Swagger aprovado.
2. `coverage.json` da `qa-api`, JSDoc e schemas Cypress.
3. Graphify como mapa e backend real como fonte contratual.
4. Respostas observadas apenas como complemento.

O profile canonico fica em:

```text
.agents/config/qa-api-fuzz/profiles/<api>.profile.json
```

Artefatos de lint, preflight, execucao e cleanup ficam em `.agents/state/qa-api-fuzz/`.

## Fluxo obrigatorio

1. Gere scaffold quando necessario:
   `node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-profile.mjs --api <api>`.
2. A IA completa o profile seguindo `agents/profile-builder.md`.
3. Rode lint:
   `node .agents/skills/qa-api-fuzz/scripts/qa-fuzz-lint.mjs --api <api>`.
4. Inspecione requests:
   `npm run qa:fuzz -- <api> plan`.
5. Rode smoke:
   `npm run qa:fuzz -- <api>`.
6. Use `full` somente com profile aprovado, ambiente seguro e cleanup validado.
7. Reproduza finding com `npm run qa:fuzz -- <api> replay <finding>`.

## Comandos

```bash
npm run qa:fuzz -- users
npm run qa:fuzz -- users full
npm run qa:fuzz -- users plan
npm run qa:fuzz -- users replay F001
```

Scripts de profile, migrate, lint, preflight e teste sao internos da skill. A IA pode executa-los
diretamente quando estiver preparando ou mantendo um profile; eles nao fazem parte da interface
diaria do projeto consumidor.

Credenciais entram por ambiente, nunca no profile:

```bash
QA_FUZZ_BASE_URL="http://localhost:3100"
QA_FUZZ_AUTH_HEADER="Authorization: Bearer <token>"
```

## Gates

- Profile `draft` pode executar smoke autonomo apenas em `local`, `dev` ou `qa` isolado.
- `full` exige `review.status=approved`. `deep` e `stateful` permanecem apenas por compatibilidade interna.
- `unknown`, `shared` e `production` exigem autorizacao explicita.
- Operacao `create` exige extracao de recurso e cleanup resolvido.
- `update`, `delete` e `restore` exigem workflow seguro ou `statelessSafe` explicitamente confirmado.
- Operacao `workflow-only` nunca recebe baseline direto; um workflow marcado para smoke mantém o comando diário simples.
- Stateful exige workflow.
- Finding contratual exige evidence/confidence `confirmed`.

## Regras inegociaveis

- Graphify aponta onde procurar; nunca e contrato final.
- Nao invente rota, payload, regra, status, mensagem, auth, massa ou cleanup.
- Preserve evidence e confidence por claim.
- `observed` e `inferred` geram robustez/suspeita, nao bug contratual.
- Nao associe POST ao primeiro DELETE encontrado.
- Registre recurso para cleanup imediatamente apos qualquer criacao 2xx.
- Nao use ID inventado como baseline positivo de GET/PUT/PATCH/DELETE dependente; propague massa criada pelo workflow.
- Quando houver contrato confirmado de ausência, teste DELETE repetido com o ID temporário e continue para GET 404; aplique leakage em ambas as respostas.
- Nao exponha credenciais no profile, JSON ou Markdown. O HTML local e a unica excecao:
  o botao `Copiar cURL` inclui os headers efetivamente enviados, inclusive Authorization/token sem
  mascara, para importacao no Insomnia. Trate esse HTML como segredo, mantenha-o em
  `.agents/state/` ignorado pelo Git e nunca o compartilhe ou anexe em chamados.
- Promova finding para Cypress somente depois de replay e oraculo confirmado.

## Referencias

- `agents/profile-builder.md`: procedimento completo da IA.
- `references/discovery.md`: roteamento de fontes e gaps.
- `references/profile.md`: Fuzz Profile 1.0.
- `references/oracles.md`: oraculos e severidade.
- `examples/`: profiles revisaveis por forma de API.
