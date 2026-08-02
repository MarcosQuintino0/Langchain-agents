# Oraculos do fuzz

## Universais

- Nao retornar 5xx para entrada controlavel.
- Nao vazar stack, SQL, pacote, classe ou exception.
- Respeitar content type/schema conhecidos.
- Nao travar ou exceder timeout.
- Nao deixar cleanup pendente.

## Contratuais

Somente confidence `confirmed` permite exigir rejeicao, status/mensagem exatos, tipo, formato, enum, limite, permissao ou transicao.

`observed` e `inferred` podem gerar suspeita/robustez, nunca bug contratual automaticamente.

## Configuraveis

- Auth ausente/invalida e verificacao de estado.
- Persistencia parcial apos rejeicao.
- Mass assignment por protectedFields e leitura posterior.
- Workflow stateful e restauracao.

Exemplo por operacao:

```json
{
  "oracles": {
    "rejectionPersistence": {
      "operationId": "find-user-by-name",
      "bindings": { "params.path.name": "$request.body#/name" },
      "expectedStatuses": [404]
    },
    "massAssignment": {
      "protectedFields": ["admin", "ownerId"],
      "readOperationId": "get-user",
      "bindings": { "params.path.id": "$resource.id" }
    }
  }
}
```

O probe de rejeicao tambem cobre auth negativa: se a API retorna 401/403 mas o recurso aparece na leitura, o finding e `unauthorized_state_change` critical.

## Severidade

- critical: 5xx, vazamento, timeout, auth bypass, corrupcao ou cleanup falho.
- high: contrato confirmado aceito/rejeitado indevidamente ou mass assignment confirmado.
- medium: schema/content type/status controlado divergente.
- low: lacuna ou ruido de profile/report.

Promova para Cypress somente quando o finding for reproduzivel, tiver oraculo confirmado e cleanup seguro.

## Classificação investigativa

- `probable-bug`: universal de segurança/estabilidade/integridade ou contrato confirmado.
- `suspect`: comportamento observado ou inferido que precisa de replay.
- `profile-gap`: baseline, massa ou schema de status insuficiente.

Se um finding revelar pacote ou classe interna, mantenha o oráculo como bug provável. Corrija o profile para remover ruído, não o detector para esconder o vazamento.
