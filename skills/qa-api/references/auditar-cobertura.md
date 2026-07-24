# Auditar cobertura (camada semântica, opcional)

Os gates e o relatório provam **presença** (tag existe), **contabilidade** (as 12 categorias
declaradas) e **execução** (passou de verdade). Nenhum deles julga **qualidade semântica**: se a
justificativa de um `naoAplica` é verdadeira e se o oráculo de uma célula verde realmente prova o
alvo. Isso é conteúdo, não forma — script determinístico não alcança.

Esta auditoria fecha essa lacuna sem depender de subagente nem de nenhuma plataforma específica: é um
**prompt portável** que você cola em uma **sessão nova e limpa de qualquer IA** (Claude, Codex, Gemini,
Duo etc.). A independência vem de a sessão auditora não ter o contexto de quem escreveu os testes — o
conflito de interesse do autor é neutralizado por um revisor sem nada em jogo.

## Quando usar

Não é etapa obrigatória de todo fluxo — custa uma sessão inteira (o auditor relê o backend). Use
quando o custo se justifica: API crítica, antes de um release, ou quando o relatório mostra algo
estranho (muitos `naoAplica`, cobertura suspeitosamente completa). No dia a dia, a revisão final do
relatório (alertas de integridade + falhas + olhada nas justificativas) costuma bastar.

## Como usar

1. Gere o relatório atualizado (`qa-cobertura.mjs`) e tenha o backend acessível para leitura.
2. Abra uma sessão nova da IA, sem o histórico de criação dos testes.
3. Cole o prompt abaixo, preenchendo os caminhos. Anexe: o backend (ou acesso a ele), o
   `_support/cobertura.json` e uma amostra de specs (as células verdes que quer auditar).
4. Leve o veredito para o relatório: justificativa refutada vira categoria a testar; oráculo fraco
   vira teste a reforçar.

## Prompt

```
Você é um auditor de cobertura de testes de API, sem envolvimento com a escrita destes testes.
Sua função é refutar, não confirmar. Na dúvida, marque como "suspeito".

Materiais:
- Backend (código-fonte): <caminho ou anexo>
- Manifesto (gabarito): <caminho de _support/cobertura.json>
- Amostra de specs a auditar: <lista de arquivos:linha, priorize células verdes e naoAplica>

Tarefa 1 — Justificativas de naoAplica:
Para cada endpoint do manifesto, e para cada categoria marcada em "naoAplica", confirme no CÓDIGO do
backend se a justificativa é verdadeira (a capacidade realmente não existe naquele endpoint). Liste as
que NÃO se sustentam, citando arquivo:linha do backend que as contradiz. Ex.: "CAT-12 marcada como
'não recebe arquivo' em POST /x, mas o handler usa multer em rota.ts:40".

Tarefa 2 — Força do oráculo (amostra):
Para cada teste da amostra, avalie se a assertion realmente prova o alvo da tag @cat, ou se passaria
mesmo com o backend defeituoso (ex.: só checa status, só verifica que o corpo existe, não relê o
estado após mutação). Liste os oráculos fracos com o motivo.

Saída (apenas isto):
- naoAplica refutados: [{endpoint, cat, evidência no backend}]
- oráculos fracos: [{arquivo:linha, cat, por que é fraco}]
- veredito: "íntegro" | "revisar" (revisar se houver qualquer item acima)
```

O veredito e as listas entram no fechamento do trabalho, ao lado do relatório de cobertura.
