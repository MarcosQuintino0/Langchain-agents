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

```text
consumers.json
       |
       v
localizarConsumidor
       |
       v
carregarCatalogo
       |
       v
resolverSkills  ---- inclui dependências
       |
       v
copiar para pasta temporária
       |
       v
atualizar .agents/skills
       |
       v
calcular hashes e gerar skills.lock.json
```

## Decisões importantes do código

### Dependências antes da skill principal

`resolverSkills` usa uma busca em profundidade. Assim, ao solicitar `qa-api`, o resultado fica
`graphify` e depois `qa-api`. A mesma busca detecta uma dependência inexistente ou circular.

### Skills locais são preservadas

O sincronizador remove somente pastas registradas no `skills.lock.json` anterior. Uma pasta local
que não esteja no lock não é apagada.

### Cópia temporária

Os arquivos são copiados primeiro para `.skills-sync-tmp-*`. Isso evita iniciar a atualização da
pasta definitiva antes que todas as skills estejam disponíveis.

### Hash dos arquivos

O hash SHA-256 considera o caminho relativo e o conteúdo de cada arquivo, sempre em ordem. Isso
permite detectar arquivo adicionado, removido, renomeado ou alterado.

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
| `calcularHashDiretorio` | Diretório de uma skill | SHA-256 e quantidade de arquivos. |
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
- consumidores com path único, branch e skills válidas.

Essa ordem evita descobrir um catálogo quebrado depois de começar a atualizar consumidores.

## Atualização atômica na prática

O destino não é sobrescrito arquivo por arquivo diretamente. Primeiro, o conteúdo resolvido é
copiado para `.skills-sync-tmp-*`. Só depois de todas as cópias funcionarem o sincronizador atualiza
as pastas gerenciadas e grava o lock.

Se ocorrer falha antes da aplicação, a pasta temporária é apagada no `finally`. No Windows, a
remoção/renomeação pode sofrer bloqueio momentâneo de antivírus; os erros temporários conhecidos são
repetidos sem esconder outras falhas.

## Arquivos gerenciados e não gerenciados

O lock anterior define o conjunto sob responsabilidade do sincronizador. Isso é proposital:

```text
lock anterior: graphify, qa-api
novo resultado: graphify, qa-api-fuzz
```

Nesse cenário, `qa-api` só seria removida se não fosse dependência de `qa-api-fuzz`. Uma pasta local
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

Além dos testes unitários, a suíte executa a `qa-api-fuzz` num layout de consumidor temporário para
detectar quebra real de dependência ou path.
