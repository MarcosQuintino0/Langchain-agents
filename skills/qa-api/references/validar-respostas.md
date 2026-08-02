# Validar respostas com oráculos fortes

Usar esta referência ao planejar ou revisar assertions. Um teste só é útil quando consegue falhar diante de um comportamento materialmente errado.

## Sumário

- Passar pelo gate semântico
- Escolher o oráculo
- Validar JSON Schema com AJV
- Validar erros
- Evitar assertions fracas
- Revisar a força do teste

## Passar pelo gate semântico

Antes de implementar ou considerar um cenário coberto, registrar:

1. **Comportamento esperado:** resultado material que deve ocorrer.
2. **Fonte:** contrato ou arquivo/linha/símbolo do backend que sustenta a expectativa.
3. **Defeito detectado:** comportamento errado que faria o teste falhar.
4. **Prova da resposta:** status, headers, schema e valores que distinguem certo de errado.
5. **Prova do estado:** persistência, preservação ou ausência de efeito; usar N/A somente quando a
   fonte comprovar que o cenário não pode alterar estado.
6. **Identidade da ação:** usuário, perfil, ownership e tenant que enviam a operação.
7. **Identidade da verificação:** identidade e escopo capazes de observar o efeito possível.

Não implementar como regra um comportamento sem fonte. Manter `pendente` enquanto ainda houver
investigação segura e concreta; marcar `bloqueada` quando a fonte ou dependência necessária estiver
objetivamente indisponível.

Aplicar também estes gates:

- Ordenação exige pelo menos dois valores deliberadamente distintos e massa que falharia se a
  sequência fosse invertida. Um item ou valores empatados não comprovam ordenação.
- Segurança diferencial exige um controle positivo que prove que a identidade é válida e conserva
  uma capacidade irrelevante, variando somente a permissão-alvo no mesmo tenant e ownership.
- Ausência de efeito exige verificação por identidade capaz de observar o local em que o efeito
  indevido seria persistido. Não consultar apenas outro proprietário que naturalmente não o veria.
- Repetição, idempotência, deduplicação, unicidade, geração de IDs e timestamps só podem ser
  exigidas quando sua semântica estiver confirmada na fonte.
- Não transformar a ausência de uma regra no router em garantia sobre um serviço, banco ou adapter
  cuja implementação não foi fornecida.
- Um teste pode sustentar mais de um alvo somente quando houver uma assertion ou prova identificável
  para cada vínculo; reutilizar o título não cria cobertura.

## Escolher o oráculo

### Resultado confirmado

Usar quando contrato aprovado ou backend sustentar a expectativa. Validar:

- status exato;
- headers relevantes;
- presença e ausência de body conforme o caso;
- estrutura, tipos, campos obrigatórios e campos permitidos;
- valores funcionais, enums, cálculos, ordenação e invariantes;
- correlação entre entrada, resposta e identidade usada.

Não fechar schema com `additionalProperties: false` sem fonte que confirme um contrato fechado.

### Estado determinístico

Usar em criação, alteração, transição, exclusão e rejeição com possível efeito:

- reconsultar pelo mesmo ID ou chave única;
- comparar o estado persistido com o efeito esperado;
- provar ausência depois de exclusão;
- provar preservação depois de operação rejeitada;
- conferir efeitos relacionados, como histórico, vínculo, evento ou arquivo, quando fizerem parte da regra.

Status de sucesso não comprova persistência. Status de erro não comprova ausência de efeito.

### Segurança configurada

Usar identidades, permissões, ownership e tenants confirmados. Comprovar:

- validade da identidade negativa por um controle positivo independente;
- bloqueio ou acesso conforme a política;
- ausência de dados de outro usuário ou tenant;
- ausência de elevação de privilégio;
- ausência de efeito depois de escrita não autorizada;
- ausência de segredo e detalhe interno na resposta.

### Robustez segura

Quando o resultado funcional exato ainda não puder ser confirmado, pode-se verificar resposta controlada, ausência de 5xx, não vazamento e ausência de corrupção ou persistência parcial.

Esse oráculo é complementar. Ele não encerra fluxo positivo, regra funcional, status, mensagem, aceitação ou rejeição desconhecidos. Manter a expectativa funcional como pendente ou bloqueada e continuar investigando o backend.

## Validar JSON Schema com AJV

Para resposta JSON com contrato confirmado, preservar o validador equivalente do consumidor ou
preferir `ajv`; incluir `ajv-formats` somente quando o schema declarar formatos que dependam do
pacote. Guardar os schemas em `cypress/fixtures/schemas/<recurso>/`: uma subpasta por recurso e o
nome do arquivo sem repetir o recurso — `reason/entidade.schema.json`, referenciado como
`reason/entidade`. Achatar tudo na raiz com prefixo no nome (`reason-entidade.schema.json`) não
escala: com dezenas de APIs a pasta vira um monte indistinguível e o prefixo passa a ser a única
pista de quem é o dono do arquivo. O gate sinaliza esse layout legado com `QAAPI-029`. Schemas
realmente compartilhados por vários recursos, como o envelope de erro, ficam em `schemas/comum/`.
Reutilizar um schema entre endpoints quando o formato for realmente o mesmo; não criar um arquivo
por teste.

Aplicar os oráculos nesta ordem:

1. status e headers exatos;
2. schema com estrutura, tipos, campos obrigatórios, enums e formatos confirmados;
3. valores e regras de negócio;
4. releitura de persistência ou ausência de efeito, quando aplicável.

O schema não substitui comparação entre entrada e resposta, ownership, ordenação, cálculos,
transições ou persistência. Derivar o schema de DTO, serializer, OpenAPI ou outra fonte normativa;
não transformar uma única resposta observada em contrato.

- **AJV em `strict: true` recusa schema válido em dois casos.** `"type": ["string", "null"]` exige
  `allowUnionTypes: true` na construção do validador — o asset já traz —, e `required` citando
  campo sem entrada correspondente em `properties` é recusado mesmo quando a intenção é só exigir
  presença. Os dois erram na direção perigosa: o schema fiel ao contrato é rejeitado, e o caminho
  fácil vira afrouxar o contrato até o AJV aceitar. Corrigir a configuração ou declarar a
  propriedade; nunca apagar a união de tipos que o produto realmente tem.
- Não fechar com `additionalProperties: false` sem evidência de contrato fechado.
- Não validar body em resposta `204`.
- Para download ou stream, validar bytes, tamanho, tipo e headers em vez de JSON Schema.
- Para resposta deliberadamente dinâmica sem contrato estrutural confirmado, registrar a lacuna e
  aplicar somente os oráculos sustentados pelas fontes.
- Escrever mensagem que identifique qual resposta violou o schema e apresentar os erros do AJV.
- Não instalar dependências sem autorização; se o consumidor já usa validador equivalente,
  preservar o padrão existente.

## Validar erros

- Validar status e código exatos somente quando confirmados.
- Validar estrutura e campos obrigatórios do erro.
- Validar mensagem exata somente quando ela fizer parte do contrato estável.
- Rejeitar stack trace, SQL, caminho interno, nome de pacote, segredo, token ou detalhe de infraestrutura.
- Em escrita rejeitada, reconsultar o estado sempre que houver mecanismo seguro.

## Evitar assertions fracas

As verificações abaixo não bastam sozinhas:

```js
expect(response.status).to.be.lessThan(500);
expect(response.body).to.exist;
expect(response).to.not.be.null;
expect(response.body.items).to.be.an("array");
```

Também evitar:

- aceitar vários status sem explicar por que todos são corretos;
- validar somente tamanho maior ou igual a zero;
- usar snapshot sem compreender os campos relevantes;
- repetir o valor retornado pela própria resposta como expectativa;
- validar apenas schema quando a regra exige valor ou estado;
- criar helper de assertion que não recebe a resposta real.

## Revisar a força do teste

Perguntar para cada cenário:

1. Qual defeito este teste detecta?
2. A assertion falharia se o backend retornasse dados errados com o mesmo status?
3. A assertion falharia se uma escrita fosse ignorada ou parcialmente persistida?
4. A assertion falharia se o usuário acessasse dados alheios?
5. A expectativa veio de uma fonte verificável?
6. A massa diferencia o comportamento correto do incorreto?
7. A identidade da verificação conseguiria observar um efeito indevido?
8. Cada vínculo de cobertura aponta para uma prova específica, e não apenas para o mesmo `it`?

Se a resposta for não, fortalecer o oráculo ou registrar a lacuna.
