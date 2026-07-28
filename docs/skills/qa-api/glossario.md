# Glossário da QA API

Estes termos pertencem à metodologia da `qa-api` e aparecem no `SKILL.md`, nas referências e nas
mensagens dos gates. Para o vocabulário da plataforma — catálogo, lock, release, distribuição —
veja o [Glossário](../../glossario.md).

## Escopo e cobertura

| Termo | Definição |
| --- | --- |
| Inventário | Lista de método, rota, handler e evidência dos endpoints do escopo. |
| Categoria de teste | Área do catálogo aplicada a um endpoint, como fluxo principal, validação, segurança ou paginação. |
| Situação de cobertura | `coberta`, `não se aplica`, `bloqueada` ou `pendente` para uma combinação de endpoint e categoria. |
| Gabarito | O manifesto `_support/cobertura.json`, escrito a partir do contrato **antes** dos specs. |
| Oráculo | Regra usada pelo teste para decidir se o comportamento observado está correto. |
| Contrato normativo | Fonte aprovada que define o comportamento esperado, como OpenAPI ou requisito formal. |

## Handlers compartilhados

| Termo | Definição |
| --- | --- |
| Handler compartilhado | Controller abstrato do backend do qual vários recursos herdam os mesmos endpoints. |
| Campeão | Recurso que prova um handler compartilhado em profundidade completa, para os demais herdarem essa prova. |
| Registro de handlers | `.agents/config/qa-api/handlers.json`, que declara o campeão de cada handler compartilhado. |
| Profundidade | Quanto cada recurso cobra por campo: `completa` no campeão, `contrato` em quem herda a prova dele. |

## Escrita dos testes

| Termo | Definição |
| --- | --- |
| Data-driven | Teste escrito uma vez e executado N vezes sobre uma tabela de dados (`forEach` sobre array literal). |
| Tag dinâmica | Linha de tag com `${...}` dentro de um loop data-driven, resolvida caso a caso pelo tooling. |
| Lista literal | Array escrito no próprio spec, sem import ou expressão — a única forma que o resolvedor aceita. |
| Cleanup | Remoção da massa criada ou restauração do estado alterado pelo teste. |
| Defeito confirmado | Divergência entre contrato e produto comprovada por execução — não por leitura do código. Marcada com `@bug` no `it`. |
| Vermelho esperado | Teste que falha por defeito confirmado do produto, e não por falha do teste. Sem a marcação, é indistinguível de uma regressão nova. |
