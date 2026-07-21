# Descobrir o backend

Leia esta referência antes de criar testes oficiais, ampliar cobertura, fazer refatoração estrutural que exija a implementação real ou quando uma análise/correção tiver expectativa material não resolvida localmente.

## Validar o índice

No projeto consumidor, verificar:

- `.agents/state/qa-api/graphify-out/graph.json`;
- `.agents/state/qa-api/backend-graph.lock.json`;
- opcionalmente `GRAPH_REPORT.md` como resumo humano.

Executar `npm run qa:reindex:check` quando existir. Se o índice estiver ausente ou desatualizado e a execução estiver autorizada, executar `npm run qa:reindex`. Consultar `node .agents/skills/qa-api/scripts/qa-reindex.mjs --help` para integração direta.

Ler `backendRoot` relativo no lock e validar que o caminho ainda existe. Aceitar `backendRootAbsolute` somente para locks legados, sem perpetuá-lo ao regenerar. Obter pacote, comando e versão do Graphify no `manifest.json` da skill `graphify`; não duplicar versão em instruções.

Tratar `.agents/state/qa-api/` como estado local e mantê-lo ignorado pelo Git; locks, grafos e reports não devem publicar paths absolutos nem detalhes internos do backend.

## Usar as fontes corretamente

- Tratar OpenAPI aprovado, requisitos aprovados e regras formais como fontes normativas.
- Tratar grafo como índice para localizar controllers, DTOs, validações, autenticação e persistência.
- Tratar código e respostas observadas como evidência de implementação.
- Quando fonte normativa e implementação divergirem, preservar a expectativa normativa e registrar possível defeito.
- Tratar o código como contrato somente quando a organização declarar essa política e não existir fonte aprovada conflitante.

## Bloqueios

Não iniciar criação, ampliação de cobertura ou refatoração estrutural dependente da implementação quando grafo/lock estiverem ausentes ou desatualizados e não puderem ser atualizados. Informar o comando tentado, o erro e a ação mínima necessária. Não substituir silenciosamente o gate por descoberta manual e não criar `mapeamento-api.md` ou `mapeamento-api.json`. Uma correção estreita de testes existentes pode prosseguir sem o índice somente quando estiver autorizada, não ampliar cobertura e tiver todas as expectativas resolvidas por contrato local aprovado.
