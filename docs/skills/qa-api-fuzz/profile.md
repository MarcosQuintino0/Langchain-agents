# Entender o profile

Um **profile** é o arquivo que informa à skill como uma API pode ser exercitada com segurança. Ele
evita que o fuzzing tente adivinhar rotas, dados ou limpeza.

```text
.agents/config/qa-api-fuzz/profiles/<api>.profile.json
```

## O que ele descreve

| Parte | Pergunta que responde |
| --- | --- |
| `target` | Em qual ambiente essa execução é permitida? |
| `operations` | Quais operações e entradas a API aceita? |
| `responses` | Quais respostas são confirmadas e quais são apenas observadas? |
| `effects` | A operação cria, altera ou remove dados? |
| `workflows` | Qual sequência segura cria, consulta e limpa a massa? |
| `gaps` | O que ainda precisa ser confirmado? |

## Comece pelo modo seguro

```bash
npm run qa:fuzz -- <api> plan
npm run qa:fuzz -- <api>
```

`plan` mostra o que seria enviado. O comando seguinte usa `smoke`, o modo padrão. Só use `full`
quando o profile estiver aprovado, o ambiente for seguro e o cleanup tiver sido validado.

!!! danger "Fuzzing não é chute"
    Não use IDs inventados para operações que dependem de um recurso real. Quando a API cria dados,
    o workflow deve capturar o ID retornado e removê-lo ao final.
