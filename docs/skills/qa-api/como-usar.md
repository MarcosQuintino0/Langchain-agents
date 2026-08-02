# Como usar

## A sequência, do projeto vazio ao primeiro defeito provado

Três prompts, nesta ordem. Cada um pressupõe o anterior ter fechado sem bloqueio.

```text
1. Use $qa-api para preparar este projeto para automação de API do backend <nome>.
   O backend está clonado em <caminho local>.
   O ambiente autorizado é <URL> — e é o único destino permitido.

   (ao terminar, preencha você o .env a partir do .env.example que o preparo deixou)

2. Use $qa-api para implementar os testes de API do recurso <recurso>.

3. (quando algum teste ficar vermelho e você precisar provar o defeito ao desenvolvedor)
   Me dê o comando do FailLens para reproduzir a falha de <recurso>.
```

O passo 1 e o passo 2 **podem ir no mesmo prompt** quando o recurso já estiver decidido. Separá-los
serve para você conferir o preparo antes de gastar tempo com a suíte.

### Preparar um projeto do zero

```text
Use $qa-api para preparar este projeto para automação de API do backend <nome>.
O backend está clonado em <caminho local>. O ambiente autorizado é <URL>.
```

| Informação | Por que importa |
| --- | --- |
| Caminho **local** do backend | o mapa estrutural indexa código em disco; só a URL não serve, e sem inventário de endpoint a criação de testes não começa |
| Ambiente autorizado | vira allowlist explícita; a suíte recusa qualquer outro destino, e "parece que não é produção" não é garantia |
| Nome do backend | só organiza o relatório; não trava nada |

**Credencial não vai no prompt.** O preparo deixa o `.env.example` com os nomes das variáveis e o
`.env` protegido pelo `.gitignore`; quem preenche o valor é você, pelo mecanismo seguro que o time
já usa. Token colado no pedido acaba no histórico da sessão, e a skill proíbe gravá-lo em código,
fixture ou relatório. Enquanto o `.env` estiver vazio nenhum spec autentica — o preparo termina
apontando essa pendência com esse nome.

Não é preciso autorizar a instalação: um pedido de preparo já autoriza instalar as dependências
declaradas. Trocar versão de biblioteca existente ou adicionar dependência fora da lista continua
exigindo seu aval.

**No Windows, prefira um caminho curto** para o projeto e o backend. Caminho profundo estoura o
limite de 260 caracteres na indexação e o preparo termina com esse item bloqueado.

### Como saber se ficou pronto

O preparo fecha com uma tabela de verificações. Leia a coluna de resultado:

```text
| Verificação            | Comando                    | Resultado                     |
| Binário do Cypress     | npx cypress verify         | ok — 15.19.0                  |
| Lint e formatação      | npm run lint …             | ok                            |
| Proteção do .gitignore | git check-ignore …         | ok — três caminhos listados   |
| Mapa do backend        | qa-reindex --check         | BLOQUEADO — <erro literal>    |
```

Qualquer `BLOQUEADO` significa **não pronto**, e a linha diz o motivo. Só aceite a conclusão
"projeto preparado" com a tabela inteira limpa. E não confunda com "testes implementados": preparo
não cria spec nenhum.

## Criar testes para uma API

```text
Use $qa-api para criar testes Cypress completos para todos os endpoints da API <nome>.
O backend está em <caminho> e os testes devem ficar em <caminho>.
```

A IA deve primeiro inventariar os endpoints e depois aplicar o catálogo. Não é necessário fornecer OpenAPI quando o backend está disponível localmente.

## Ampliar uma suíte

```text
Use $qa-api para comparar os testes atuais com o backend e implementar toda cobertura ausente.
```

## Revisar sem alterar

```text
Use $qa-api para revisar esta suíte. Não altere arquivos. Informe endpoints ausentes, categorias não cobertas e oráculos fracos.
```

## Corrigir testes

```text
Use $qa-api para revisar e corrigir os testes desta API. Preserve o comportamento esperado e execute os testes afetados.
```

## Informações úteis

Quando possível, informe:

- raiz do backend, **em caminho local** — indexar código exige o repositório em disco;
- destino dos testes;
- comando Cypress;
- ambiente de teste permitido;
- forma segura de obter credenciais;
- recorte da API, se não for a aplicação inteira.

**Peça um recurso por vez.** Numa medição real, um backend de cinco endpoints levou cerca de uma
hora entre preparo, plano de cobertura, specs e execução. "Todos os endpoints da API" numa tacada
só costuma render plano grande e execução rasa — o contrário do que a skill busca.

Essas informações podem ficar em `.agents/context/qa-api.md` no consumidor. A ausência desse arquivo não impede o uso da skill.

## Como avaliar a entrega

Confirme que a resposta final informa:

- inventário de endpoints;
- checklist compacto por endpoint e categoria, expandindo todos os subcasos aplicáveis e informando
  fonte, oráculo, camada-alvo, camada exercitada e limites;
- spec e título exato para cada item coberto;
- testes executados e resultados;
- persistência ou ausência de efeito nas mutações;
- cabeçalhos curtos, títulos descritivos, mensagens diagnósticas nos `expect` e AAA nos fluxos complexos;
- perfis diferenciais que provem a permissão exata, quando houver permissões adjacentes;
- specs-base aplicáveis e somente capacidades reais quando não havia padrão coerente no consumidor;
  em recurso CRUD protegido, isso exige `crud.cy.js`, `validacoes.cy.js` e `seguranca.cy.js`;
- client HTTP compartilhado, rotas centralizadas, factories somente de entrada, helpers de
  setup/cleanup, assertions nomeadas e AJV quando houver contrato confirmado;
- resultados de Prettier e ESLint quando a arquitetura-base foi usada;
- resultado de `scripts/validar-suite-gerada.mjs` quando a arquitetura-base foi usada;
- cleanup e pendências.

**Suíte vermelha não é entrega falha.** Teste marcado `@bug`, com a expectativa preservada e o
caminho para reproduzir, vale mais que verde obtido afrouxando a assertion — encontrar defeito é o
objetivo. O que não se aceita é vermelho sem explicação nem `@bug`.

Não aceite “cobertura implementada completa” com assertions genéricas, itens pendentes, bloqueados ou prova abaixo da camada-alvo. Não confunda cobertura implementada, cobertura exercitada e suíte aprovada.
Também não aceite categorias inferidas por palavras do título, comportamento sem fonte, specs por
operação introduzidos pela geração nem uma matriz produzida por gerador.
