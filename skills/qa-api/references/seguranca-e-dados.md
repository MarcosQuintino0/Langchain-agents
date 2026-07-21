# Proteger segurança e dados

Leia esta referência para endpoints protegidos, mutações, dados sensíveis ou estado compartilhado.

## Credenciais e logs

- Obter credenciais por variáveis de ambiente ou mecanismo seguro existente.
- Executar requests sensíveis com `log: false` e sanitizar objetos antes de logar ou persistir.
- Não registrar URL concreta: query e segmentos de path podem conter tokens de reset/convite, e-mail ou identificadores pessoais. Preferir método e nome estático da operação.
- Nunca incluir Authorization, cookie, senha, token ou cURL autenticado em report, fixture versionada ou chamado.
- Para uma credencial deliberadamente inválida, usar o sentinela literal `__INVALID_TEST_TOKEN__` (por exemplo, `Bearer __INVALID_TEST_TOKEN__`) ou a convenção sintética equivalente já aprovada pelo projeto; nunca copiar ou adaptar uma credencial real.
- Tratar HTML/JSON gerado como não confiável até confirmar sanitização.
- Ao validar erros, inspecionar corpo e headers relevantes, mas passar apenas predicados booleanos e rótulos sanitizados ao mecanismo de assertion; não anexar resposta bruta ao diagnóstico.

## Autenticação e autorização

- Testar ausência de autenticação quando o endpoint for protegido.
- Testar credencial inválida/expirada e permissão insuficiente quando o produto diferenciar esses estados.
- Cobrir ownership e autorização por propriedade somente quando houver papéis e massas confiáveis.
- Após escrita bloqueada, verificar ausência de persistência usando chave determinística ou reconsulta segura.
- Validar ausência de vazamento em todo erro de autenticação/autorização que possua corpo.

## Isolamento e cleanup

- Gerar namespace único por execução e registrar, antes das assertions, todo ID identificável retornado ou observado após uma tentativa de criação, inclusive quando status ou comportamento violarem o contrato.
- Tratar o ID retornado pelo POST como candidato, não como prova: envelopes de erro podem usar o mesmo campo para correlação.
- Manter toda tentativa de criação em registro iterável até provar ausência ou concluir o cleanup. No `afterEach`, consultar cada chave única, inclusive quando o POST não retornar ID ou retornar ID incorreto.
- Antes de qualquer atualização ou exclusão, comprovar por reconsulta segura que ID e chave única correspondem à tentativa da execução atual. Limpar somente recursos com essa proveniência.
- Em escrita rejeitada, a consulta por chave deve promover um recurso encontrado para cleanup antes de afirmar ausência; se a ausência for confirmada, descartar candidatos não comprovados sem executar DELETE.
- O oráculo fornecido exige status distintos para recurso encontrado e ausente. Se a API reutilizar o mesmo status, adapte-o com outro discriminante contratual inequívoco antes de usar o asset.
- Não varrer e excluir por prefixo compartilhado durante testes normais.
- Manter recuperação de resíduos antigos como ferramenta separada, limitada e explicitamente autorizada.
- Tornar cleanup tolerante a recurso já ausente, mas tornar falhas materiais visíveis.
- Remover um recurso do registro de cleanup somente depois que o oráculo apropriado confirmar sua ausência.
- Restaurar configuração global em `after`/`afterEach` usando snapshot confirmado antes da alteração.

## Ambiente

Evitar mutações em produção ou ambiente compartilhado desconhecido. Pedir autorização quando o risco não estiver coberto pelo pedido e explicar exatamente quais endpoints e dados serão alterados.
