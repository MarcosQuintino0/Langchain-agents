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
