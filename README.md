# Langchain Agents

## Catálogo de skills de QA

Este repositório é a fonte oficial das skills usadas pelo time de Qualidade. Aqui o time escreve,
valida, versiona e distribui as skills para os projetos de automação.

## Clonar e instalar

Requisitos: Node.js 20+ e Python 3.10+.

```bash
git clone https://gitlab.com/nexdom/tecnologia/qualidade/agentes/qa-agent-skills.git
cd qa-agent-skills
npm ci --no-audit --no-fund
python -m pip install -r requirements-docs.txt
```

## Abrir a documentação completa

```bash
npm run docs:serve
```

O comando abre o portal local no navegador, com recarregamento automático a cada alteração salva.
Também é possível ler a versão publicada em
[nexdom.gitlab.io/tecnologia/qualidade/agentes/qa-agent-skills](https://nexdom.gitlab.io/tecnologia/qualidade/agentes/qa-agent-skills/),
ou começar direto pelo arquivo [`docs/index.md`](docs/index.md).

Todo o resto — conceitos, como criar e manter uma skill, releases e distribuição, resolução de
problemas — está no portal, não neste arquivo.
