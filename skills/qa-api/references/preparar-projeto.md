# Preparar o projeto

Leia esta referência ao configurar a infraestrutura Cypress/API antes de criar suítes de recursos.

## Resultado esperado

Entregar uma base mínima, integrada às convenções existentes e pronta para receber testes sem inventar contrato do produto.

## Procedimento

1. Ler `AGENTS.md`, `package.json`, configuração Cypress, lint, formatação e estrutura de testes existente.
2. Identificar o gerenciador de pacotes e reutilizar versões, aliases e convenções já adotados.
3. Validar a descoberta do backend conforme `references/descobrir-backend.md`.
4. Registrar apenas o perfil técnico confirmado: base URL, mecanismo de autenticação, envelope de erro, paginação, statuses e caminhos de schemas. Marcar valores contratuais ausentes como não confirmados.
5. Verificar quais dependências realmente faltam. Instalar somente dependências de teste necessárias e somente dentro do escopo autorizado.
6. Ler `assets/cypress-base/template-manifest.json`, validar os requisitos de runtime e, quando necessário, copiar somente `preparationFiles`; `resourceCreationFiles` e cenários condicionais pertencem ao fluxo de criação de testes. Se o runtime existente for incompatível, não atualizar versão sem autorização. Adaptar imports, módulos, nomes e configuração ao projeto.
7. Manter requests em um cliente comum com `log: false`, sanitização e controle explícito de `failOnStatusCode`.
8. Criar ou integrar scripts de reindexação, check e cobertura sem substituir comandos existentes incompatíveis silenciosamente. Manter `.agents/state/qa-api/` como estado local ignorado pelo Git.
9. Executar lint, testes unitários dos helpers e uma validação mínima do Cypress quando o ambiente permitir.

## Limites

- Não criar suites de APIs específicas durante o preparo.
- Não substituir configuração global de ESLint, Prettier, Cypress ou TypeScript quando uma configuração existente puder ser estendida.
- Não adicionar Faker, Ajv, `ajv-formats` ou outra biblioteca sem uma necessidade concreta do asset escolhido.
- Não usar default para status, mensagem, permissão, schema ou regra de negócio.
- Usar defaults técnicos conservadores somente quando forem locais, reversíveis e não contratuais.
- Não editar autenticação, secrets, pipeline ou ambientes compartilhados sem autorização explícita.

## Critérios de pronto

- Imports e templates copiados passam por validação sintática.
- Credenciais entram por ambiente e não aparecem em logs.
- Rotas relativas possuem uma fonte única.
- Os comandos adicionados têm ajuda e comportamento não interativo.
- O relatório final separa itens prontos, lacunas contratuais e bloqueios ambientais.
