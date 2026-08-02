# Catálogo de testes: o que a skill cobre

Para cada endpoint do escopo, a `qa-api` aplica sempre as mesmas **12 categorias**. Elas não são
uma sugestão: toda API gerada com a skill passa pelas 12, e cada uma vira uma ou mais linhas na
matriz de cobertura, com a tag `@cat` correspondente marcada no `it` que a prova.

## Visão geral

| Código | Categoria | Pergunta que resolve |
| --- | --- | --- |
| `CAT-01` | Fluxo principal e resposta | O caminho feliz funciona e devolve o que deveria? |
| `CAT-02` | Ausência, nulidade e campos opcionais | O que acontece quando falta um campo, ou ele vem nulo? |
| `CAT-03` | Tipo, formato e valores permitidos | A API rejeita um valor do tipo errado, formato errado ou fora do enum? |
| `CAT-04` | Limites | A API aguenta o valor no limite, um a mais e um valor extremo? |
| `CAT-05` | Entrada e transporte inválidos | Body malformado, `Content-Type` errado, método errado? |
| `CAT-06` | Recurso ou relacionamento inexistente | Buscar ou referenciar algo que não existe dá o erro certo? |
| `CAT-07` | Regras de negócio e transições | Estado, unicidade, cálculo e permissões funcionais se comportam como o esperado? |
| `CAT-08` | Autenticação, autorização e isolamento | Quem não deveria acessar, de fato não acessa? |
| `CAT-09` | Campos controlados pelo servidor | Dá para o cliente forjar um ID, um status ou um papel? |
| `CAT-10` | Listagem, filtros, ordenação e paginação | Filtro, ordenação e paginação retornam exatamente o que prometem? |
| `CAT-11` | Repetição, idempotência e concorrência | Repetir a mesma chamada duplica algo que não deveria? |
| `CAT-12` | Upload e download | Arquivo enviado ou baixado chega íntegro, e só para quem pode vê-lo? |

Cada categoria é avaliada **em todo endpoint**, não só onde parecer óbvio — uma rota que hoje não
tem paginação ainda passa pela pergunta de `CAT-10`, e a resposta fica registrada como
"não se aplica" com o motivo, nunca como uma casa vazia sem explicação.

## O que cada categoria testa, com exemplo

### `CAT-01` — Fluxo principal e resposta
O caminho feliz: criar, listar, atualizar ou excluir com dados válidos, e confirmar que a resposta
bate com o que foi enviado — e que o efeito realmente aconteceu no backend, não só que a API disse
"200 OK".

> *Exemplo:* `POST /users` com um corpo válido retorna o usuário criado com um ID, e uma nova
> consulta a esse ID confirma que os dados persistiram.

### `CAT-02` — Ausência, nulidade e campos opcionais
Remover, um de cada vez, cada campo do corpo — obrigatório ou opcional — e enviar `null` onde isso
fizer sentido, para caracterizar o que a API faz em cada caso.

> *Exemplo:* criar um usuário sem o campo `email` deve ser rejeitado com uma mensagem clara; criar
> sem o campo opcional `apelido` deve funcionar e assumir o valor padrão.

### `CAT-03` — Tipo, formato e valores permitidos
Enviar um valor do tipo errado, um formato inválido (e-mail, UUID, data) ou um valor fora do
conjunto permitido, campo por campo.

> *Exemplo:* enviar `idade: "trinta"` (string em vez de número) ou `status: "inexistente"` (fora do
> enum) deve ser rejeitado, e o teste aponta exatamente qual campo falhou.

### `CAT-04` — Limites
Testar o valor exatamente na fronteira, um valor logo fora dela, e um valor de magnitude extrema —
mesmo quando o limite exato não está documentado, para garantir que a API não quebra por dentro.

> *Exemplo:* um campo `nome` com limite de 255 caracteres é testado com 255 (aceito), 256
> (rejeitado) e um texto de 5.000 caracteres (deve continuar respondendo com erro controlado, não
> travar ou vazar erro de banco).

### `CAT-05` — Entrada e transporte inválidos
Corpo ausente, vazio, malformado ou de tipo incompatível (array em vez de objeto); `Content-Type`
errado; método HTTP incorreto.

> *Exemplo:* enviar `Content-Type: text/plain` num endpoint que espera JSON deve devolver um erro
> de formato, nunca um erro genérico de servidor.

### `CAT-06` — Recurso ou relacionamento inexistente
Buscar por um ID que não existe, ou referenciar (no corpo) uma entidade relacionada que não existe.

> *Exemplo:* `GET /orders/999999` deve devolver `404`; criar um pedido apontando para um
> `clienteId` inexistente deve ser rejeitado antes de qualquer gravação.

### `CAT-07` — Regras de negócio e transições
Toda regra que não é validação de campo: transições de estado permitidas e proibidas, unicidade,
cálculos, e o que acontece ao excluir um recurso do qual outros dependem.

> *Exemplo:* tentar cancelar um pedido que já foi entregue deve ser rejeitado; excluir uma categoria
> que ainda tem produtos vinculados deve falhar em vez de deixar produtos órfãos.

### `CAT-08` — Autenticação, autorização e isolamento
Sem credencial, com credencial inválida, com credencial válida mas sem permissão, e tentativas de
ler ou alterar dados de outro usuário ou de outro tenant.

> *Exemplo:* o usuário A não consegue ler o pedido do usuário B, mesmo sabendo o ID; um perfil
> "leitor" não consegue chamar o endpoint de exclusão.

### `CAT-09` — Campos controlados pelo servidor
Tentar forjar, no corpo da requisição, um campo que só o servidor deveria definir — ID, status,
papel, dono, data de criação, total calculado.

> *Exemplo:* enviar `"role": "admin"` ou `"id": 1` num cadastro de usuário não deve ter efeito
> algum; o valor gravado é sempre o que o servidor decide.

### `CAT-10` — Listagem, filtros, ordenação e paginação
Coleção vazia e cheia, cada filtro isoladamente, página além da última, ordenação ascendente e
descendente com dados que realmente diferenciem a ordem.

> *Exemplo:* listar produtos filtrando por categoria retorna só os daquela categoria; ordenar por
> preço `desc` retorna os itens na ordem inversa da `asc`, comprovado com valores diferentes.

### `CAT-11` — Repetição, idempotência e concorrência funcional
Repetir a mesma operação e confirmar que não gera efeito duplicado indevido, quando o contrato
prevê alguma forma de idempotência ou deduplicação.

> *Exemplo:* reenviar a mesma chamada de pagamento com a mesma chave de idempotência não deve
> cobrar duas vezes.

### `CAT-12` — Upload e download
Arquivo válido, ausente, vazio, de tipo errado e no limite de tamanho para upload; existência,
inexistência e visibilidade correta do arquivo para download.

> *Exemplo:* baixar um anexo de um pedido de outro usuário deve ser negado, mesmo com o ID exato do
> arquivo.

## Quando uma categoria não é testada

Uma categoria só fica marcada como "não se aplica" quando o código ou o contrato **provam** que a
capacidade não existe naquele endpoint — por exemplo, `CAT-12` não se aplica a um endpoint que não
lida com arquivos. Falta de informação nunca vira "não se aplica": o item fica `pendente` (falta
investigar) ou `bloqueado` (impedimento objetivo para investigar ou implementar), e ambos aparecem
como lacuna visível no relatório final, nunca como cobertura silenciosamente dispensada.

## Reaproveitamento entre recursos parecidos

Quando vários recursos da mesma API compartilham o mesmo código genérico por trás (um controller
abstrato, por exemplo), a skill evita repetir prova idêntica dezenas de vezes — ver
[Handlers compartilhados](handlers-compartilhados.md). Nenhuma categoria some do relatório por
causa disso: o que muda é quem faz a prova campo a campo, não se ela existe.
