# Problemas comuns

## A IA criou testes para poucos endpoints

Confirme que ela leu `descobrir-backend.md`, inventariou controllers e routers antes de codificar e revisitou os arquivos candidatos no final. Testes existentes não definem o universo da API.

## Os testes validam somente status

Peça a revisão pelos oráculos fortes. Leituras devem validar conteúdo e regras; escritas devem reconsultar estado; rejeições devem comprovar ausência de efeito.

## Não existe OpenAPI

Isso não impede o trabalho. A IA pode ler o backend local e usar Graphify como mapa. Quando o código for a única fonte, os testes caracterizam o comportamento implementado e deixam incertezas explícitas.

## O Graphify está ausente ou desatualizado

Graphify é o ponto de partida **obrigatório por padrão** da descoberta, não um recurso opcional: a
IA valida o mapa em cache (`--check`) e, se ausente ou com drift, regenera com o reindex. Só cai
para a leitura direta do backend quando o Graphify não pode rodar por um impedimento objetivo —
não instalável ou não autorizado no projeto, backend fora de um repositório Git limpo, ou backend
em outro volume de disco — e nesse caso registra explicitamente a limitação no fechamento. Veja
[Graphify e reindexação](graphify.md).

## A reindexação termina com o grafo vazio (Windows)

Se a saída mencionar `No such file or directory` num arquivo `.tmp` e o grafo sair sem nós, o
motivo provável é o limite de 260 caracteres do Windows: o cache do Graphify grava temporários de
nome longo dentro do projeto. Mova o projeto para um caminho mais curto e reindexe.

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
