# FailLens Replay

Fork replay-only do FailLens, empacotado dentro da skill `qa-api`.
Serve a um único propósito: **reproduzir manualmente as requests capturadas em um teste
Cypress que falhou**, como um Postman embutido no projeto de automação, para o QA tirar
print e anexar como evidência ao chamado do desenvolvedor.

## O que este fork faz

- Instrumenta o Cypress sem alterar o `cypress.config.js` do projeto (gera uma configuração
  temporária em `.agents/state/faillens/` que envolve a original — a skill já estabelece essa
  pasta como estado derivado e não versionado, então nenhum consumidor precisa acrescentar
  linha nova ao `.gitignore`).
- Captura toda chamada `cy.request`: método, URL, headers, body, status e resposta.
- Gera `reports/faillens/index.html` e `reports/faillens/faillens-report.json`.
- Abre um servidor local em `127.0.0.1` protegido por token, onde o QA reenvia as requests.

## O que foi removido do FailLens original

Diagnóstico automático de falha, cenário BDD, comparador de payload com diff, provas de
procedência, contratos JSDoc, tags de catálogo, screenshots, geração de chamado e a aba de
script de reprodução. Sobrou a sequência capturada, o editor de request e o comparador de
resposta capturada × replay.

## Comandos

```bash
node bin/faillens.js run --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
node bin/faillens.js run --open --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
node bin/faillens.js open --report reports/faillens
node bin/faillens.js generate --input reports/faillens/faillens-report.json --output reports/faillens/index.html
```

No projeto consumidor, prefira o wrapper em português da skill: `scripts/qa-replay.mjs`.

## Replay só funciona em localhost

O `index.html` aberto por `file://` serve apenas para leitura: a política de segurança da
página bloqueia chamadas de rede. Para reenviar requests é obrigatório usar `open`, que sobe
o servidor local e relaxa a política apenas para a própria origem.

O servidor aceita somente origens que já apareceram nas requests capturadas, recusa URL sem
`http`/`https`, recusa credenciais embutidas na URL e encerra sozinho após inatividade.

## Segurança

O replay **nunca** roda sozinho. Nenhuma request é reenviada sem o QA clicar em
**Enviar request** ou **Reproduzir sequência** — inclusive as mutáveis (POST, PUT, DELETE).
Rode apenas contra ambientes autorizados, nunca produção.

O token capturado pode ser substituído na aba **Token**; o valor digitado fica só na memória
da aba e não é gravado em disco.

## Configuração pelo projeto consumidor

**Nome e logo saem de convenção, sem arquivo de config.** O nome vem do `name` do
`package.json` e, na falta dele, do nome da pasta do projeto. A logo é lida de
`.agents/config/qa-api/faillens-logo.{svg,png,webp,jpg}` — a mesma área de configuração versionada
que a skill já usa. O limite é 512 KB porque a imagem é embutida em todo relatório gerado.
Um `logo` declarado no config vence a convenção: quem escreveu o data URI à mão teve um motivo.

Opcional. Um `faillens.config.js` na raiz do projeto ajusta o resto:

```js
module.exports = {
  theme: "light",                                  // omitir para seguir o tema do sistema
  cores: { marca: "#1f2933", accent: "#2f6f8f" },  // sobrescreve tokens de cor
  logo: "data:image/svg+xml;base64,PHN2Zy4uLg==",  // omitir para o selo com a inicial
};
```

As três são **apresentação** e valem na hora de renderizar: trocar e rodar `generate` de
novo já reflete, sem reexecutar a suíte.

`logo` aceita **apenas data URI de imagem** (`svg+xml`, `png`, `webp`, `jpeg`). A política de
segurança da página bloqueia host externo, então uma URL da web não carregaria; e a imagem
entra num `<img>`, contexto em que o navegador não executa script embutido dentro de um SVG.

**Até onde `cores` alcança.** O bloco injetado mira `:root`, `[data-theme="light"]` e
`[data-theme="dark"]` de uma vez, e vence por vir depois na cascata. Duas consequências
que valem saber antes de usar:

- Um token sobrescrito passa a ter **o mesmo valor no claro e no escuro** — quem trocar
  `accent` perde a inversão que o padrão faz (`#004f51` no claro, `#6cca98` no escuro).
- `--accent-soft`, `--accent-line` e as sombras (`--shadow-card`, `--shadow-drawer`,
  `--shadow-modal`, `--track-faint`, `--divider-faint`) são `rgba()` literais e **não**
  derivam de `--accent` nem de `--marca`. Trocar só `accent` deixa halos e sombras na cor
  padrão. Para trocar de verdade, declarar esses tokens também.

## Manutenção

Este pacote é **JavaScript já compilado**: o projeto TypeScript de origem não acompanha o
fork. Os `.map` e `.d.ts` foram removidos porque apontariam para fontes inexistentes.
Alterações são feitas diretamente em `dist/`.

### Como o support do projeto é resolvido

A instrumentação substitui o `supportFile` pelo arquivo gerado, e o gerado carrega o support do
projeto **antes** de instalar os hooks. Errar essa resolução não produz erro nenhum: o support
do projeto some da execução, todo comando customizado deixa de existir e a suíte inteira fica
vermelha por um motivo que não tem nada a ver com a API — o pior desfecho possível numa
ferramenta cuja saída é evidência de defeito.

Por isso a fonte é o config do projeto, e a ordem é (`dist/cli/detectCypress.js`):

1. **`e2e.supportFile` declarado** — vale como está, resolvido a partir da raiz do projeto.
   `false` é decisão explícita: nada é carregado.
2. **Declarado mas inexistente** — nada é carregado e o `run` avisa. Cair na convenção aqui
   rodaria a suíte com um arquivo que o projeto não usa: trocar um erro claro por um
   comportamento silenciosamente diferente.
3. **Sem declaração** — a convenção do próprio Cypress, `cypress/support/e2e.{js,jsx,ts,tsx}`,
   com `index.*` herdado da versão 9.
4. **Config ilegível neste Node** (TypeScript ou ESM fora do alcance da versão instalada,
   variável de ambiente ausente) — convenção, com aviso. É o único caminho em que a resolução é
   palpite, e o aviso existe para o QA ter o fio da meada se a suíte explodir.

Ler o `supportFile` exige **exigir o `cypress.config.js` do projeto no processo do CLI**. O
config gerado já o exige de qualquer forma, num processo à parte, então efeito colateral
idempotente (um `dotenv.config()`, por exemplo) acontece duas vezes sem consequência. Qualquer
falha nessa leitura é capturada e vira o caso 4 — o CLI nunca quebra por causa do config alheio.

### Print da dupla request/resposta

O botão **Copiar print** rasteriza os dois painéis e põe um PNG no clipboard. A técnica é
serializar o DOM dentro de um `<foreignObject>` de SVG e desenhar num canvas: **sem biblioteca
externa** — o CSP bloquearia CDN, e `html2canvas` reimplementa a renderização, errando
justamente em `color-mix` e custom properties, que a folha usa bastante.

O clone é mutado, nunca o DOM vivo — sem piscada na tela e sem estado para restaurar se algo
falhar no meio. Quatro ajustes acontecem só na imagem:

- **Área rolável que transborda** ganha a altura do conteúdo inteiro; a que cabe solta a
  altura. Print com a linha que interessa cortada é pior que print nenhum, porque ninguém
  percebe o corte.
- **Token vira `Token ocultado no print`.** É credencial de sessão: colada num chamado, vaza
  acesso a quem ler.
- **`<textarea>` vira `<pre>`** — numa imagem é texto, não campo, e assim toma a altura do
  conteúdo em vez de guardar a caixa vazia da tela.
- **Legenda no topo** com o teste e o endpoint, e **controles interativos removidos**.

`ClipboardItem` com imagem não é universal (o Firefox é irregular); quando o clipboard recusa,
o PNG é baixado e a tela avisa qual dos dois aconteceu.

**Gerar PNG** grava a mesma imagem em `<outputDir>/prints/` pelo endpoint `POST
/__faillens/print`. Essa é a **única capacidade de escrita em disco** do servidor local, e o
nome do arquivo vem do navegador — por isso ele é *reconstruído* a partir de uma lista de
caracteres permitidos, e não filtrado: lista de bloqueio sempre esquece um caso. O caminho
final ainda é conferido contra a pasta de destino, o conteúdo precisa ter a assinatura de PNG,
e o corpo é limitado. Os testes atacam o endpoint com travessia de caminho de verdade.

### Renovar o token expirado

O token capturado envelhece, e sem renovação o replay morre em 401 justamente quando o QA
precisa dele. A aba **Token** traz um botão **Gerar novo token**.

A chamada de autenticação **se identifica sozinha**: é aquela cuja *resposta* traz um campo de
token (`access_token`, `id_token`, `jwt`…), detectado por `findTokenField`. Não existe anotação
no código do projeto nem convenção de nome de rota — por isso funciona em qualquer projeto e em
qualquer idioma. Uma candidata vira botão direto; várias viram lista; nenhuma vira uma
explicação do que fazer.

**Por que não anotar o método de login do projeto:** em suíte de API esse método é um
`cy.request`, e o servidor de replay roda em Node puro, onde `cy` não existe. Chamá-lo exigiria
subir um Cypress inteiro só para pegar um token.

Para projetos cuja autenticação não passa por `cy.request` (token vindo do ambiente, script
externo), o `faillens.config.js` aceita a declaração explícita:

```js
renovarToken: {
  url: process.env.AUTH_URL,
  method: "POST",
  form: true,
  auth: { username: process.env.CLIENT_ID, password: process.env.CLIENT_SECRET },
  body: { grant_type: "password", username: process.env.USER, password: process.env.PASS },
  campo: "access_token",
}
```

Ela tem precedência sobre a descoberta. As credenciais continuam vindo do ambiente — não do
arquivo.

**O que isso implica.** A renovação funciona reenviando a chamada de login **como ela foi
capturada**, credenciais inclusive. O `faillens-report.json` já guardava esses dados (é o preço
da fidelidade do replay, e o motivo de `reports/` estar no `.gitignore`), mas o botão torna isso
operacional. Aceitável em ambiente de teste autorizado; inaceitável se o relatório circular.

O token renovado tem o mesmo destino do digitado à mão: **memória da aba, nunca disco**.

### Aviso de pasta desprotegida

O wrapper `scripts/qa-replay.mjs` checa, ao fim de um `run`, se o diretório do relatório e
`.agents/state/` estão ignorados pelo Git, e avisa quando não estão. A checagem delega ao
próprio Git (`git ls-files` + `git check-ignore`) reusando `caminhoIgnoradoPeloGit` do
`scripts/qa-reindex.mjs` — interpretar o `.gitignore` à mão erraria negação, arquivo aninhado e
configuração global.

O diretório vem do `outputDir` resolvido pelo config, não de um palpite: aviso apontando pasta
errada é pior que aviso nenhum. Fora de repositório Git, silêncio.

**O aviso nunca altera o código de saída**, ao contrário do `qa-reindex`, que reprova no caso
equivalente. O `run` carrega o exit code do Cypress e serve de gate em pipeline; transformar uma
linha faltando no `.gitignore` em pipeline vermelha confundiria configuração com teste quebrado.
A divergência é escolhida, não esquecimento.

### Como a request causadora é escolhida

`inferFailureRequest` (`dist/reporter/buildReportModel.js`) tenta as fontes em ordem de força:

1. **O corpo citado na mensagem da asserção.** Se a mensagem contém, literalmente, o
   `JSON.stringify` da resposta de exatamente uma request capturada, é dela que a asserção
   fala. Evidência direta.
2. **O carimbo dos hooks.** `assertion.requestId ||= latestCompletedRequestId`
   (`dist/cypress/support/hooks.js:128`) associa a asserção à **última request concluída**, não
   àquela de que ela trata. Num teste que valida o erro de um `PUT` só depois de conferir que o
   registro não mudou, o carimbo aponta para a verificação. Por isso vale `medium`, não `high`.
3. Request com erro de transporte, depois casamento de status numérico, depois request única.

O resultado vai para `test.failureRequestCorrelation` (`{ confidence, strategy,
citedBodyUnmatched }`), e a tela usa isso para avisar em âmbar quando não conseguiu identificar
a chamada ou quando a validação fala de uma resposta que não está na sequência. Nos casos de
alta confiança nada é exibido — aviso que aparece sempre é aviso que ninguém lê.

A correção de raiz seria correlacionar por identidade do objeto de resposta (um `WeakMap`
populado em `dist/cypress/support/autoCapture.js`) em vez de por tempo. Fica registrado aqui
para quem for mexer não repetir a escavação.

### Proveniência

Origem: FailLens interno do repositório `qa-debug-report` (fonte TypeScript em
`packages/faillens/`, runtime compilado em `vendor/faillens/`), versão **0.1.0**. O
`dist/templates/clientScript.js` de origem tinha 1642 linhas e SHA-256 iniciando em
`85c0a19879665e43dcdd`.

O `clientScript.js` deste fork **não é uma cópia**: foi remontado a partir de faixas de
linha daquele build, descartando o código das funcionalidades cortadas. As faixas usadas
foram `45-72`, `79-142`, `147-152`, `203-246`, `517-528`, `533-535`, `544`, `626-647`,
`666-783`, `807-839` e `1243-1371`. A apresentação (HTML e CSS) foi reescrita, não herdada.

**Estes arquivos são fonte agora.** `dist/templates/clientScript.js` e
`dist/templates/styles.js` devem ser editados diretamente. Não existe script de geração no
repositório, e isso é deliberado: um extrator de faixas de linha só vale contra aquele build
exato, e rodá-lo contra outra versão produziria um arquivo sutilmente errado em silêncio.
Quem precisar refazer o fork um dia parte deste registro.
