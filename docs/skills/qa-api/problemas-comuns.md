# Problemas comuns

## A IA criou testes para poucos endpoints

Confirme que ela leu `descobrir-backend.md`, inventariou controllers e routers antes de codificar e revisitou os arquivos candidatos no final. Testes existentes não definem o universo da API.

## Os testes validam somente status

Peça a revisão pelos oráculos fortes. Leituras devem validar conteúdo e regras; escritas devem reconsultar estado; rejeições devem comprovar ausência de efeito.

## Não existe OpenAPI

Isso não impede o trabalho. A IA pode ler o backend local e usar Graphify como mapa. Quando o código for a única fonte, os testes caracterizam o comportamento implementado e deixam incertezas explícitas.

## O Graphify está ausente ou desatualizado

Continue pela leitura direta do código. Regenerar o mapa é opcional e depende de autorização e da versão travada da skill `graphify`.

## Não há credencial para um perfil

Se a credencial impedir analisar ou implementar o cenário, marque-o `bloqueada` e identifique o
perfil necessário. Se o teste já estiver implementado e faltar credencial apenas para executá-lo,
mantenha o estado de cobertura e registre a execução como `impedida pelo ambiente`. Não invente
token nem transforme falta de credencial em “não se aplica”.

## O ambiente pode ser produção

Não execute. Confirme base URL, tenant e ambiente de teste antes de qualquer request, especialmente escrita.

## O produto parece estar errado

Mantenha a expectativa sustentada pela fonte aprovada, preserve o teste capaz de detectar o defeito e relate a divergência. Não enfraqueça a assertion para obter verde.

## A suíte depende da ordem

Refatore a preparação para que cada teste crie ou obtenha seu próprio estado. Use cleanup independente e não dependa de um teste anterior para fornecer IDs.
