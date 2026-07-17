# Como usar

## Fluxo padrão

Depois que existir um profile canônico para a API, use o modo smoke:

```bash
npm run qa:fuzz -- <api>
```

Exemplos:

```bash
npm run qa:fuzz -- users
npm run qa:fuzz -- users plan
npm run qa:fuzz -- users full
npm run qa:fuzz -- users replay F001
```

## Criar ou manter um profile

1. Gere o scaffold quando necessário.
2. Confirme o contrato no backend, OpenAPI ou fontes aprovadas.
3. Complete e valide o profile.
4. Inspecione o plano antes de enviar requests.
5. Execute smoke em ambiente seguro.

O profile fica em `.agents/config/qa-api-fuzz/profiles/<api>.profile.json`. Artefatos de execução e
cleanup ficam em `.agents/state/qa-api-fuzz/`.

## Limites de segurança

- `smoke` é o modo padrão.
- `full` exige profile aprovado, ambiente seguro e cleanup validado.
- Ambientes `unknown`, compartilhados ou de produção exigem autorização explícita.
- Criação, atualização e exclusão exigem estratégia de cleanup ou workflow seguro.
- Credenciais entram por variáveis de ambiente, nunca no profile ou na documentação.
