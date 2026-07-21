# Validar respostas

Leia esta referência ao criar ou revisar assertions.

## Aplicar oráculos em camadas

1. **Transporte**: validar status exato confirmado e presença/ausência de corpo quando contratual.
2. **Estrutura**: validar schema, tipos, campos obrigatórios e formatos confirmados.
3. **Negócio**: validar valores, mensagens e invariantes específicas da regra.
4. **Persistência**: reconsultar ou verificar efeito observável após mutações quando houver mecanismo confiável.
5. **Segurança**: validar bloqueio, ausência de vazamento e ausência/preservação de efeito colateral.

Aplicar somente camadas relevantes, mas nunca considerar o status isolado suficiente para um fluxo de negócio.

## Schemas

- Usar `additionalProperties: false` somente quando o contrato for explicitamente fechado.
- Manter schema extensível quando campos adicionais forem compatíveis.
- Habilitar validação de formatos com `ajv-formats` apenas quando o contrato declarar formatos.
- Preferir configuração estrita do Ajv e tratar erros do próprio schema como falha de preparação.
- Validar valores correlacionados ao payload com assertions específicas; schema não comprova persistência.

## Erros

- Validar status e envelope confirmados.
- Validar mensagem exata somente quando for contratual.
- Verificar que corpo, headers e logs não exponham stack trace, SQL, caminhos internos, tokens ou detalhes sensíveis.
- Diferenciar token ausente, credencial inválida e permissão insuficiente quando o produto fizer essa distinção.

## Mutações

- Criação: validar identidade retornada e reconsulta quando disponível.
- Atualização: validar campos alterados e preservação dos imutáveis.
- Exclusão: validar ausência confirmada ou estado previsto após a operação.
- Escrita rejeitada: validar que o recurso não foi criado/alterado; não assumir que um 4xx impediu persistência.
