# Entendendo o sincronizador

Este documento é destinado a quem precisar alterar
`scripts/sincronizar-skills.mjs`. Para apenas cadastrar, atualizar ou usar uma skill, consulte o
[guia prático](guia-pratico.md).

## Por que o sincronizador existe

Os projetos consumidores não usam npm, plugin ou submodule. Portanto, precisamos de uma ferramenta
pequena que leia o cadastro central e copie os arquivos corretos para `.agents/skills`.

O sincronizador trabalha somente com arquivos locais. Ele não acessa o GitLab, não cria branch e
não abre Merge Request.

## Os quatro comandos

| Comando | Função principal | Resultado |
| --- | --- | --- |
| `validar` | `validarRepositorio` | Confere catálogo, consumidores, dependências e arquivos das skills. |
| `sincronizar` | `sincronizarSkills` | Copia as skills necessárias e grava `skills.lock.json`. |
| `verificar` | `verificarSincronizacao` | Compara o cadastro central, o lock e os hashes instalados. |
| `impacto` | `calcularImpactoDosCaminhos` | Descobre quais skills e consumidores foram afetados por arquivos modificados. |

## Fluxo da sincronização

```mermaid
flowchart TD
    CON[consumers.json] --> LOC[localizarConsumidor]
    LOC --> CAT[carregarCatalogo]
    CAT --> RES[resolverSkills]
    RES -->|inclui dependências| EXC[Aplicar distribution.exclude]
    EXC --> TMP[Copiar projeção para pasta temporária]
    TMP --> APL[Atualizar .agents/skills]
    APL --> LOCK[Calcular hashes e gravar skills.lock.json]
```

## Decisões importantes do código

### Dependências antes da skill principal

`resolverSkills` usa uma busca em profundidade. Ao solicitar uma skill, cada dependência aparece
antes de quem depende dela, e a mesma busca detecta dependência inexistente ou circular.

### Skills locais são preservadas

O sincronizador remove somente pastas registradas no `skills.lock.json` anterior. Uma pasta local
que não esteja no lock não é apagada.

### Cópia temporária

Os arquivos distribuíveis são copiados primeiro para `.skills-sync-tmp-*`. Isso evita iniciar a
atualização da pasta definitiva antes que todas as skills estejam disponíveis. Quando uma skill
declara caminhos em `distribution.exclude`, esses materiais permanecem na fonte e não entram no
temporário.

### Projeção de distribuição

`obterExclusoesDistribuicao` valida a linguagem restrita do catálogo. A mesma lista é usada para:

1. filtrar a cópia;
2. calcular o hash esperado na origem;
3. comparar o conteúdo temporário;
4. registrar `excluded` no lock;
5. verificar a instalação;
6. ignorar mudanças exclusivamente de desenvolvimento no cálculo de impacto.

A fonte completa ainda é percorrida para rejeitar links simbólicos, inclusive dentro de uma pasta
excluída. Portanto, a exclusão reduz a distribuição, mas não cria uma área sem validação no catálogo.

### Hash dos arquivos

O hash SHA-256 considera o caminho relativo e o conteúdo de cada arquivo distribuído, sempre em
ordem. Isso permite detectar arquivo adicionado, removido, renomeado ou alterado. Antes de aplicar a
cópia, o hash da projeção da origem deve ser idêntico ao hash da pasta temporária.

Para produzir o mesmo resultado no Windows e no Linux, quebras de linha `CRLF` de arquivos de texto
UTF-8 são normalizadas para `LF` durante o cálculo. Arquivos binários permanecem byte a byte.

### Segurança de caminhos

`resolverCaminhoSeguro` impede que um caminho com `../` saia da pasta permitida. Links simbólicos
também são rejeitados para evitar que uma skill aponte para arquivos externos.

### Compatibilidade com Windows

`renomearComNovaTentativa` repete temporariamente uma renomeação quando o Windows retorna `EACCES`,
`EBUSY` ou `EPERM`. Esses bloqueios podem acontecer enquanto um antivírus ou indexador examina uma
pasta recém-criada.

## Por que alguns campos continuam em inglês

Campos como `schemaVersion`, `projectPath`, `dependencies` e `installed` pertencem aos formatos
JSON usados pelo catálogo e pelos consumidores. Eles foram mantidos para que o contrato dos arquivos
seja estável. Funções, variáveis, comandos, mensagens e comentários do código estão em português.

## Como validar uma alteração

Depois de modificar o sincronizador:

```bash
npm run validar
npm run validar:skills
npm test
```

Os testes criam consumidores temporários, exercitam a sincronização e apagam esses diretórios ao
final. Nenhum projeto de automação real é usado durante a suíte.

A etapa que publica branches e Merge Requests está descrita separadamente no
[guia de publicação automática](publicacao-automatica.md).

## Mapa das funções principais

| Função | Entrada | Saída ou efeito |
| --- | --- | --- |
| `carregarCatalogo` | Raiz do catálogo | Objeto validado de `catalog.json`. |
| `carregarConsumidores` | Raiz do catálogo | Objeto de `consumers.json`. |
| `localizarConsumidor` | Cadastro + `projectPath` | Consumidor exato ou erro. |
| `resolverSkills` | Catálogo + skills diretas | Lista ordenada com dependências. |
| `obterExclusoesDistribuicao` | Cadastro da skill | Lista validada de paths que ficam somente na fonte. |
| `calcularHashDiretorio` | Diretório e exclusões opcionais | SHA-256 e quantidade de arquivos da projeção. |
| `sincronizarSkills` | Consumidor, destino, versão e commit | Atualiza cópia e devolve o lock. |
| `verificarSincronizacao` | Consumidor + destino | Confirma ou lança divergência. |
| `calcularImpactoDosCaminhos` | Catálogo + paths alterados | Skills diretas e transitivas. |
| `calcularConsumidoresAlterados` | Cadastro anterior e atual | Projetos novos ou modificados. |

## Validação do repositório

`validarRepositorio` falha cedo. Antes de qualquer cópia, ele confirma:

- versão do schema;
- `projectPath` central;
- existência e formato de `skills`;
- nome seguro de cada skill;
- path dentro da raiz;
- presença de `SKILL.md`;
- dependências existentes e sem ciclo;
- exclusões relativas, correspondentes a arquivos reais e sem `SKILL.md`;
- consumidores com `projectPath`, `defaultBranch` e pelo menos uma skill válida.

O validador atual não rejeita duas entradas com o mesmo `projectPath`. Essa duplicação deve ser
evitada na revisão de `consumers.json`; consulte a página de projetos consumidores.

Essa ordem evita descobrir um catálogo quebrado depois de começar a atualizar consumidores.

## Preparação antes da aplicação

O destino não é sobrescrito arquivo por arquivo diretamente. Primeiro, o conteúdo resolvido e
filtrado é copiado para `.skills-sync-tmp-*` e comparado por hash com a projeção da origem. Só depois
de todas as cópias funcionarem o sincronizador atualiza as pastas gerenciadas e grava o lock.

Se ocorrer falha durante a preparação, a pasta definitiva ainda não foi alterada e o temporário é
apagado no `finally`. Durante a aplicação, as skills são substituídas uma a uma e o lock é gravado
somente no final; isso reduz a janela de inconsistência, mas não é uma transação com rollback. Se a
execução for interrompida nessa fase, rode a sincronização novamente e depois use `verificar`.

No Windows, a remoção/renomeação pode sofrer bloqueio momentâneo de antivírus; os erros temporários
conhecidos são repetidos sem esconder outras falhas.

## Arquivos gerenciados e não gerenciados

O lock anterior define o conjunto sob responsabilidade do sincronizador. Isso é proposital:

```text
lock anterior: skill-a, skill-b
novo resultado: skill-a, skill-c
```

Nesse cenário, `skill-b` só seria removida se não fosse dependência de `skill-c`. Uma pasta local
fora do lock não é removida. Nomes vindos do lock passam novamente por validação para impedir path
traversal caso o JSON tenha sido adulterado.

## Normalização portátil do hash

Arquivos são lidos como bytes. Se não contêm byte NUL e formam UTF-8 válido, pares `CRLF` são
convertidos para `LF` apenas no fluxo enviado ao hash. O arquivo físico não é reescrito.

Arquivos com NUL ou UTF-8 inválido são considerados binários e preservados byte a byte. Os testes
mantêm dois contratos:

- texto equivalente em Windows/Linux gera o mesmo SHA;
- binário com um byte diferente gera SHA diferente.

## Relação com o publicador

O sincronizador não conhece token nem API. O publicador importa suas funções e fornece um clone
temporário como `raizProjeto`. Essa separação permite testar toda a lógica de cópia sem rede.

```mermaid
flowchart LR
    PUB[publicar-atualizacoes] --> CLONE[Clone temporário]
    PUB --> SYNC[sincronizarSkills]
    SYNC --> CLONE
    CLONE --> DIFF[git diff staged]
    DIFF -->|com mudança| PUSH[commit + push + MR]
    DIFF -->|sem mudança| STOP[sem MR]
```

## Estratégia de testes

Os testes criam diretórios temporários dentro da raiz controlada, usam fixtures pequenas e removem
o conteúdo ao final. Cenários do publicador em modo simulação não recebem token e não acessam rede.
O teste de execução sem token confirma que a falha acontece antes de qualquer tentativa externa.

!!! warning "O motor de uma skill não é coberto pela suíte central"
    O `npm test` roda `tests/**/*.test.mjs`. Um teste que a skill distribui dentro do próprio pacote
    — para quem mantém o consumidor rodar depois de instalado — fica fora desse alcance e **não é
    executado pela CI central**. Se o comportamento de um motor precisa ser garantido aqui, o teste
    correspondente precisa existir em `tests/skills/<nome>/`.
