# Primeiros passos

Este roteiro prepara a máquina e confirma que catálogo, testes e documentação funcionam. Os
comandos desta página não publicam tags, não abrem MRs em consumidores e não acessam APIs de
produto.

## 1. Pré-requisitos

Você precisa de:

| Ferramenta | Uso |
| --- | --- |
| Git | Histórico, comparação entre tags e envio das branches. |
| Node.js 20 ou superior | Sincronizador, publicador, validações e testes. |
| npm | Instalação determinística das dependências Node. |
| Python 3.10 ou superior | MkDocs e portal local. |

Confirme no terminal:

=== "PowerShell"

    ```powershell
    git --version
    node --version
    npm --version
    python --version
    ```

=== "Bash"

    ```bash
    git --version
    node --version
    npm --version
    python --version
    ```

!!! tip "Se o PowerShell bloquear o npm"
    Os exemplos usam o comando padrão `npm`. Em máquinas que bloqueiam `npm.ps1`, use `npm.cmd`
    como fallback, conforme a página de [problemas comuns](resolucao-problemas.md).

## 2. Instale as dependências

Na raiz de `qa-agent-skills`:

```powershell
npm ci --no-audit --no-fund
python -m pip install -r requirements-docs.txt
```

`npm ci` respeita exatamente o `package-lock.json`. O segundo comando instala MkDocs Material e o
plugin usado para incorporar as páginas das próprias skills ao menu.

## 3. Rode as validações seguras

```powershell
npm run validar
npm test
npm run docs:build
```

O resultado esperado inclui:

```text
Catálogo válido: 3 skills e 1 consumidor(es).
tests ... pass
Documentation built ...
```

| Comando | O que verifica | Altera projeto consumidor? |
| --- | --- | --- |
| `npm run validar` | JSON, dependências, paths, nomes e `SKILL.md`. | Não. |
| `npm test` | Sincronização, segurança, hashes, impacto e publicador em fixtures. | Não. |
| `npm run docs:build` | Navegação, links, Markdown e configuração MkDocs. | Não. |

## 4. Abra o portal localmente

```powershell
npm run docs:serve
```

O navegador abre automaticamente em
`http://127.0.0.1:8000/tecnologia/qualidade/agentes/qa-agent-skills/`. O servidor observa mudanças:
ao salvar um Markdown, a página é recarregada automaticamente.

!!! warning "O servidor é local"
    `mkdocs serve` serve apenas para revisão. Ele não publica a documentação no GitLab Pages e não
    deve ser exposto como serviço da empresa.

## 5. Faça uma leitura orientada

Uma boa ordem para entender sem se perder é:

1. [Conceitos essenciais](conceitos.md);
2. [Arquitetura](arquitetura.md);
3. [Catálogo e dependências](catalogo-e-dependencias.md);
4. [Projetos consumidores](projetos-consumidores.md);
5. [Publicação automática](publicacao-automatica.md).

## Checklist de máquina pronta

- [ ] `node --version` atende ao mínimo do `package.json`.
- [ ] `npm ci` termina sem alterar o lock.
- [ ] `npm run validar` reconhece catálogo e consumidores.
- [ ] todos os testes passam.
- [ ] `mkdocs build --strict` termina sem warning.
- [ ] o portal abre com tema claro e escuro.
