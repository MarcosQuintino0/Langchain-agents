# Primeiros passos

Este roteiro é para quem acabou de chegar. Ao final, você terá o projeto validado e saberá onde
alterar uma skill sem precisar entender o sincronizador por dentro.

Os comandos desta página não criam tag, não chamam API de produto e não abrem Merge Request.

## 1. Confira as ferramentas

| Ferramenta | Mínimo usado pelo projeto | Para que serve |
| --- | --- | --- |
| Git | versão compatível com o GitLab da empresa | Histórico, comparação e branches. |
| Node.js | 20 ou superior | Scripts e testes; a CI usa Node 22. |
| npm | fornecido com Node.js | Instalação exata pelo `package-lock.json`. |
| Python | 3.10 ou superior | Portal MkDocs e Graphify. |

```powershell
git --version
node --version
npm --version
python --version
```

Se o PowerShell bloquear `npm.ps1`, use `npm.cmd` no lugar de `npm`. Não é necessário alterar a
política global da máquina.

## 2. Instale as dependências

Na raiz de `qa-agent-skills`:

```powershell
npm ci --no-audit --no-fund
python -m pip install -r requirements-docs.txt
```

`npm ci` usa exatamente as versões do lock. O comando Python instala apenas o portal de
documentação.

## 3. Valide o projeto

```powershell
npm run validar
npm run validar:skills
npm test
npm run docs:build
```

| Comando | O que confirma |
| --- | --- |
| `npm run validar` | Catálogo, nomes, paths, dependências, exclusões, consumidores e `SKILL.md`. |
| `npm run validar:skills` | Conformidade de cada skill com o padrão do projeto. |
| `npm test` | Sincronização, hashes, impacto, release, publicador e contratos das skills. |
| `npm run docs:build` | Menu, links, Markdown e configuração do MkDocs em modo estrito. |

O número de skills e consumidores pode mudar. Considere sucesso quando os comandos terminarem sem
erro; não dependa de uma contagem copiada nesta página.

## 4. Abra o portal

```powershell
npm run docs:serve
```

O MkDocs abre o navegador e recarrega a página quando um Markdown é salvo. Esse servidor é local;
ele não publica o site no GitLab Pages.

## 5. Entenda o mínimo antes de editar

```text
skills/<nome>/        fonte editável da skill
catalog.json          cadastro e dependências
consumers.json        projetos que recebem as skills
docs/                 explicação para pessoas
```

Nunca edite `.agents/skills/<nome>` de um consumidor como se fosse a origem. Essa pasta é uma cópia
gerenciada e pode ser substituída na próxima sincronização.

## 6. Escolha a tarefa

- Para melhorar uma skill existente, use o [Guia prático](guia-pratico.md).
- Para criar uma capacidade nova, use [Adicionar uma nova skill](adicionar-nova-skill.md).
- Para conhecer e usar as skills do catálogo, veja [Skills disponíveis](skills/index.md).
- Para publicar uma versão, leia [Releases e versionamento](releases-e-versionamento.md).

## Checklist de ambiente pronto

- [ ] Node atende ao mínimo do `package.json`.
- [ ] `npm ci` terminou sem erro.
- [ ] `npm run validar` passou.
- [ ] `npm run validar:skills` passou.
- [ ] `npm test` passou.
- [ ] `npm run docs:build` passou sem warning.
- [ ] o portal abriu no navegador.
- [ ] você sabe a diferença entre `catalog.json` e `consumers.json`.
