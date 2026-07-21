---
name: qa-api
description: Preparar projetos, criar ou ampliar suítes, corrigir ou refatorar testes existentes, revisar testes e analisar execuções de APIs com Cypress segundo o padrão corporativo de QA. Usar para testes funcionais e de segurança baseados em contrato confirmado; usar Graphify quando criação, ampliação ou investigação depender da implementação real. Inclui reindexação e cobertura estática. Não usar para fuzzing ou property-based testing (usar qa-api-fuzz), testes de carga/performance, testes de UI ou automação não baseada em Cypress.
---

# QA API

Executar somente o fluxo pedido e carregar apenas as referências indicadas para ele.

## Carregar o contexto do consumidor

- Determinar a raiz do projeto consumidor antes de rotear a tarefa. Não confundir a raiz do projeto com a raiz desta skill.
- Verificar se existe `.agents/context/qa-api.md` na raiz do consumidor. Se existir, ler o arquivo integralmente antes de planejar, analisar ou editar; se não existir, continuar normalmente com as regras genéricas.
- Usar o contexto local para especializar alvos, comandos, autenticação, organização, fontes aprovadas e regras confirmadas do produto sem copiar essas peculiaridades para a skill genérica.
- Não tratar uma afirmação local sem fonte como contrato confirmado. Manter a lacuna explícita até existir evidência aprovada.
- Não permitir que o contexto local enfraqueça as invariantes desta skill. Se houver conflito entre contexto local, contrato aprovado e regra corporativa, não escolher silenciosamente: registrar o conflito e pedir decisão quando ele bloquear o trabalho.

## Rotear a tarefa

- **Preparar um projeto**: ler `references/preparar-projeto.md` e `references/descobrir-backend.md`.
- **Criar testes, ampliar cobertura ou fazer refatoração que exija descobrir a implementação**: ler `references/criar-testes.md`, `references/descobrir-backend.md` e `references/selecionar-cenarios.md`. Ler as referências condicionais abaixo somente quando se aplicarem.
- **Revisar ou corrigir testes existentes**: ler `references/revisar-testes.md`, `references/validar-respostas.md` e `references/organizar-codigo.md`. Correções estreitas, explicitamente autorizadas, podem usar um contrato local aprovado e completo sem Graphify; ler `references/descobrir-backend.md` se uma expectativa material continuar não resolvida. Se a mudança acrescentar endpoint, cenário ou cobertura, ou exigir descoberta da implementação, migrar para o fluxo de criação.
- **Analisar execução ou report**: ler `references/analisar-execucao.md`. Ler `references/descobrir-backend.md` somente quando a classificação depender da implementação.
- **Validar cobertura estática**: executar `node <skill-root>/scripts/qa-check.mjs`; gerar a matriz e o relatório com `node <skill-root>/scripts/qa-report.mjs` quando pedidos. Usar aliases do projeto somente após confirmar que apontam para esses scripts.
- **Validar o índice do backend**: executar `node <skill-root>/scripts/qa-reindex.mjs --check`. Regenerar o índice sem `--check` somente em preparo/criação e quando a alteração estiver autorizada; usar alias do projeto apenas se estiver comprovado.

Referências condicionais:

- Ler `references/validar-respostas.md` ao implementar ou avaliar assertions.
- Ler `references/seguranca-e-dados.md` para endpoints protegidos, mutações, dados sensíveis ou estado compartilhado.
- Ler `references/organizar-codigo.md` ao criar ou alterar a estrutura Cypress.
- Ler `references/documentar-contrato.md` ao criar ou revisar JSDoc, tags ou rastreabilidade.

## Preservar as invariantes

- Não inventar rota, payload, campo, regra, status, mensagem, autenticação, permissão, massa ou cleanup.
- Separar expectativa normativa de evidência da implementação. Tratar OpenAPI aprovado e regras aprovadas como contrato; usar backend e respostas observadas para explicar a implementação. Sinalizar conflitos sem redefinir a expectativa para acompanhar um defeito.
- Usar Graphify como mapa estrutural, nunca como contrato final.
- Manter o teste afirmando o comportamento correto quando houver defeito. Adicionar `@bug` somente após execução real ou evidência documentada; não enfraquecer a assertion para obter verde.
- Não registrar nem expor token, cookie, senha, header de autorização ou outro segredo.
- Registrar, antes das assertions, todo recurso identificável após uma tentativa de criação, inclusive comportamento inesperado, e restaurar estado global alterado.
- Não interpretar um pedido de revisão ou análise como autorização para editar arquivos.

## Usar os recursos reutilizáveis

- Ler `assets/cypress-base/template-manifest.json`: no preparo usar somente `preparationFiles`; na criação combinar `resourceCreationFiles` e cenários aplicáveis. Respeitar dependências condicionais e não deixar placeholders sem resolver.
- Tratar `assets/catalogo-testes.json` como fonte canônica de categorias, prioridades, oráculos, fronteiras, topologias e `CatalogoTags`; respeitar seu schema local.
- Resolver os caminhos a partir da raiz desta skill e consultar `node <skill-root>/scripts/qa-check.mjs --help`, `node <skill-root>/scripts/qa-report.mjs --help` ou `node <skill-root>/scripts/qa-reindex.mjs --help` antes de improvisar comandos complexos.
- Preferir scripts determinísticos às inspeções manuais que eles já cobrem.

## Concluir o trabalho

1. Executar os testes do projeto que estiverem no escopo e forem seguros no ambiente atual.
2. Executar `qa-check` sobre as suítes criadas ou revisadas.
3. Gerar o relatório estático quando houver specs suficientes.
4. Informar arquivos alterados, verificações executadas, lacunas contratuais e itens não executados.
5. Não declarar cobertura ou conformidade enquanto `qa-check` tiver violações `error` ou o relatório tiver achados `high` não resolvidos.
