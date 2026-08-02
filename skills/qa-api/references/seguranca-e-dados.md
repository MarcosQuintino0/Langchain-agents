# Proteger segurança e dados

Usar esta referência para endpoints protegidos, mutações, dados sensíveis ou estado compartilhado.

## Ambiente e segredos

- Nunca executar contra produção.
- Confirmar base URL, ambiente, tenant e mecanismo de isolamento antes da primeira escrita.
- Obter credenciais pelo mecanismo seguro existente; nunca gravá-las em código, fixture, relatório ou comentário.
- Usar `log: false` em requests sensíveis e não imprimir URL concreta quando ela contiver dados pessoais.
- Usar valor sintético claramente inválido para credencial inválida; nunca adaptar uma credencial real.
- Não incluir resposta bruta em mensagem de assertion quando ela puder conter segredo.

## Autenticação e autorização

- Distinguir rota pública, ausência de credencial, credencial inválida e identidade sem permissão.
- Para provar a permissão exata, preferir identidade diferencial que mantenha as demais condições válidas e não possua somente a permissão alvo. Um perfil sem permissão alguma pode complementar, mas não ser a única prova quando permissões adjacentes existem.
- Testar token expirado somente quando houver mecanismo seguro e determinístico para produzi-lo.
- Usar perfis e massas confiáveis para ownership, tenant e autorização por propriedade.
- Verificar ausência de efeito depois de escrita bloqueada usando identidade autorizada.
- Validar não vazamento em todos os erros de acesso.

## Massa e isolamento

- Gerar namespace ou chave única por execução.
- Não depender de dados compartilhados cujo estado possa mudar fora do teste.
- Criar a massa necessária ao cenário ou usar fixture estável explicitamente aprovada.
- Quando o cenário depender de um registro que a suíte **não consegue criar** — uma FK de outra
  entidade, por exemplo —, o identificador vira **constante nomeada na factory do recurso**, com
  comentário de procedência dizendo de onde o valor veio e como reconfirmá-lo. Promover para
  `fixtures/massas/<recurso>.json` quando for um conjunto de valores ou quando mais de um recurso
  usar os mesmos dados. Nunca ler esse identificador de `Cypress.env` (`QAAPI-030`): o `.env` fica
  reservado a URL, credencial, token e chave de execução — o que é segredo ou muda de verdade por
  ambiente. Um id de negócio ali torna a suíte não-executável para quem não recebeu a variável, e a
  falha só aparece na primeira execução — que, sem disciplina, costuma nunca acontecer.
- Não fazer testes dependerem da ordem de execução.
- Serializar somente quando um recurso global não puder ser isolado e a execução segura estiver confirmada.

## Cleanup e restauração

- Registrar todo ID ou chave identificável antes das assertions, inclusive depois de comportamento inesperado.
- Limpar somente recursos comprovadamente criados pela execução atual.
- Antes de atualizar ou excluir, confirmar que o recurso pertence à massa do teste.
- Em escrita rejeitada, procurar por ID ou chave e promover qualquer efeito inesperado para cleanup antes de afirmar ausência.
- Tornar cleanup tolerante a recurso já ausente, mas tornar falha material visível.
- Remover o recurso do registro somente depois de confirmar sua ausência.
- Restaurar configuração global a partir de snapshot obtido antes da alteração e confirmar a restauração.
- Nunca varrer e excluir por prefixo amplo durante a suíte normal.
- Quando não houver endpoint de exclusão nem restauração segura para um recurso criado, comunicar a limitação no relatório final: quais recursos, por quê, e em que a suíte se apoia (chave única por execução, reset de ambiente).
