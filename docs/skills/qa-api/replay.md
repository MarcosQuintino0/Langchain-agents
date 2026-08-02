# Replay de falhas (FailLens)

## Em uma frase

**Serve para reenviar as requisições de um teste que falhou e reproduzir o erro ao vivo,
gerando a evidência que vai anexada ao chamado do desenvolvedor.**

É um Postman embutido no projeto de automação. A diferença é que ele já vem preenchido: cada
chamada que o teste fez foi capturada com método, URL, headers, body, status e resposta. Você
não precisa remontar nada à mão.

## Por que isso importa

Um teste vermelho diz que algo quebrou. Ele não convence ninguém sozinho — o desenvolvedor vai
perguntar se não foi o teste, o ambiente ou a massa de dados.

Com o replay você responde clicando: reenvia a mesma chamada, na hora, e mostra a API
devolvendo o erro de novo. O print dessa tela é a evidência.

## Como você usa, do começo ao fim

1. Rodar os testes do escopo que interessa. A tela abre sozinha quando termina.
2. O relatório já abre **filtrado nas falhas**, com a chamada que quebrou o teste selecionada.
3. Clicar em **Enviar esta request**. A chamada vai de verdade para a API.
4. Comparar as duas colunas: **No teste** (o que aconteceu na execução) e **Replay** (o que
   acabou de acontecer). Se o erro se repetiu, está provado.
5. Tirar o print e anexar ao chamado. Se preferir, **Copiar cURL** entrega a chamada pronta
   para o desenvolvedor colar no terminal dele.

## O comando

```bash
node <skill>/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
```

Roda o Cypress no escopo informado e abre o FailLens ao terminar. O escopo é livre — uma
pasta, um arquivo, ou nada, e aí roda a suíte inteira:

```bash
# uma pasta
node <skill>/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/pedidos/**/*.cy.js"
# um arquivo só
node <skill>/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/pedidos/crud.cy.js"
# tudo
node <skill>/scripts/qa-replay.mjs run --open
```

Rodar com o FailLens **não muda nada** no seu projeto: o `cypress.config.js` fica intacto (a
instrumentação gera uma cópia temporária em `.agents/state/faillens/`, que a skill já ignora) e o código de
saída do Cypress é preservado, então continua servindo de gate em pipeline.

### Deixando o comando mais curto

A forma acima funciona em qualquer projeto. Para encurtar, declare no `package.json`:

```json
{
  "qa:faillens": "node .agents/skills/qa-api/scripts/qa-replay.mjs run --open",
  "qa:faillens:open": "node .agents/skills/qa-api/scripts/qa-replay.mjs open"
}
```

E passe a usar:

```bash
npm run qa:faillens -- --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
npm run qa:faillens:open
```

O `:open` reabre o último relatório **sem reexecutar nada** — para quando você fechou a aba e
quer voltar.

## O que tem na tela

- **Sequência capturada** — todas as chamadas daquele teste, agrupadas por fase e na ordem em
  que aconteceram. A que quebrou vem marcada. Clicar em qualquer uma troca o que está aberto
  abaixo.
- **Request** — método, URL, body, headers e token. Tudo editável antes de reenviar: dá para
  corrigir um campo e ver se o erro some, ou colar um token novo se o antigo expirou.
- **Resposta** — o JSON que a API devolveu, com uma faixa vermelha acima citando **a validação
  que quebrou nas palavras do próprio teste**, e o valor citado destacado dentro do JSON.
- **Enviar esta request** — reenvia só a chamada selecionada.
- **Reproduzir sequência** — reexecuta todas as chamadas na ordem original. Os identificadores
  encadeados são substituídos sozinhos: o ID que um `POST` devolve entra automaticamente nas
  chamadas seguintes. Use quando a falha só aparece depois de um fluxo, não numa chamada
  isolada.
- **Copiar cURL** — a chamada pronta para colar no chamado.
- **Copiar print** — gera uma imagem da request e da resposta e coloca no seu clipboard: é só
  colar no chamado, no Teams ou onde for. Três cuidados já vêm resolvidos: o conteúdo rolável
  entra **inteiro** (um print da tela cortaria o JSON no meio, e ninguém percebe o corte), o
  **token é ocultado** na imagem, e uma legenda no topo diz de qual teste e de qual endpoint
  aquilo veio — sem ela o desenvolvedor recebe dois JSON sem contexto. Se o navegador recusar
  imagem no clipboard, o PNG é baixado e a tela avisa.
- **Gerar PNG** — a mesma imagem, mas gravada direto em `reports/faillens/prints/`, sem janela
  de escolha de pasta. Serve para juntar várias evidências antes de anexar, ou quando você
  precisa do arquivo em disco em vez do clipboard. O nome sai do teste, do endpoint e da hora,
  então dois prints do mesmo teste **não se sobrescrevem** — você não perde a primeira
  evidência sem perceber. A pasta já fica coberta pelo `reports/` do `.gitignore`.

Na lateral, os arquivos vêm **agrupados pela pasta que os distingue**. Como é comum cada
recurso ter os mesmos nomes de arquivo (`crud`, `validacoes`, `seguranca`), sem esse
agrupamento a lista repetiria os mesmos três nomes e você não saberia de que API é cada um.
Quando todos os testes estão numa pasta só, o nível extra não aparece.

### Quando o token expira

Acontece: você abre um relatório de uma hora atrás e o replay volta **401**. A aba **Token** tem
um botão **Gerar novo token** — ele refaz o login e preenche o campo, sem você sair da tela.

Ele descobre sozinho qual é a chamada de login: é aquela cuja resposta trouxe um token na
execução. Se o projeto tiver mais de uma, aparece uma lista para você escolher. Se não tiver
nenhuma capturada, a tela explica o que configurar em vez de mostrar um botão que não funciona.

Para isso valer, a chamada de login precisa ter passado por `cy.request` durante a execução — o
que é o caso quando a suíte se autentica sozinha. Se o seu token vem de outro lugar (variável de
ambiente, script à parte), declare `renovarToken` no `faillens.config.js`.

Duas coisas que valem saber: o token renovado fica **só na memória da aba**, nunca em disco. E a
renovação funciona reenviando a chamada de login como ela foi capturada, **credenciais
inclusive** — mais um motivo para o relatório não sair do ambiente controlado.

### Quando a ferramenta não tem certeza

Nem sempre dá para saber qual chamada quebrou o teste — a pista depende do que a validação
escreveu na mensagem de erro. Quando não dá, **a tela avisa em âmbar** em vez de apontar um
palpite como se fosse certeza, e o caminho é percorrer a Sequência capturada para achar a
chamada com problema. Sem aviso, a chamada selecionada é a identificada com segurança.

## Antes de clicar em enviar

- **Nada é reenviado sozinho.** A tela não dispara nenhuma chamada até você clicar — vale
  principalmente para `POST`, `PUT` e `DELETE`, que alteram dados de verdade.
- **Nunca produção.** Só ambiente autorizado.
- O relatório em `reports/faillens/` guarda os **payloads reais** de request e resposta —
  é isso que torna o replay fiel, e é por isso que ele pode conter dados sensíveis, inclusive
  credenciais de login. Trate como arquivo local: acrescente `reports/` ao
  `.gitignore` e não mande para fora do ambiente controlado.
- O replay precisa de `localhost`. Abrir o `index.html` direto pelo Explorer (`file://`) serve
  só para ler; a política de segurança da página bloqueia as chamadas de rede.

Você não precisa lembrar do parágrafo acima: **o comando avisa.** Ao terminar, se `reports/`
(ou `.agents/state/`) não estiver protegido pelo `.gitignore` daquele projeto, ele imprime um
aviso com a linha exata a acrescentar. Se já estiver, não diz nada — e o aviso nunca muda o
código de saída, para não confundir configuração com teste quebrado numa pipeline.

## Quem faz o quê

A ferramenta é sua, do QA. A IA roda os testes normalmente no gate dela e, quando algo quebra,
apenas entrega o comando acima. Ela não abre a tela, não reenvia request e não usa o resultado
do replay como argumento em parecer de cobertura.

## O que o replay não é

Não é ferramenta de cobertura. Reproduzir uma chamada prova que o defeito existe — não prova
que um endpoint está coberto, e não substitui o `qa-cobertura.mjs`.

## Personalizar o relatório

Opcional. Um `faillens.config.js` na raiz do projeto ajusta a aparência:

```js
module.exports = {
  theme: "light",                                  // omitir para seguir o tema do sistema
  cores: { marca: "#1F2933", accent: "#2F6F8F" },  // sobrescreve tokens de cor
  logo: "data:image/svg+xml;base64,PHN2Zy4uLg==",  // omitir para o selo com a inicial
};
```

Na maioria dos casos você **não precisa desse arquivo**. O nome do projeto sai do `name` do `package.json` (e, sem ele, do nome da pasta). E a logo pode ser só um arquivo em `.agents/config/qa-api/faillens-logo.svg` — `png`, `webp` e `jpg` também servem, com limite de 512 KB porque a imagem é embutida no HTML. Sem logo, o cabeçalho mostra um selo com a inicial do projeto. A skill não embute a
marca de nenhuma empresa — quem quiser a sua declara aqui.

As três opções são **aparência** e valem na hora de gerar o HTML: trocar a logo e rodar
`generate` de novo já reflete, sem reexecutar a suíte.

`logo` aceita **apenas data URI de imagem**. Uma URL da web não carregaria, porque a página
bloqueia host externo por segurança; e a imagem entra num `<img>`, contexto em que o navegador
não executa script escondido dentro de um SVG.

Dois limites do `cores`, ditos para não prometer o que ele não faz: um token sobrescrito passa
a valer igual no tema claro e no escuro; e `--accent-soft`, `--accent-line` e as sombras são
valores fixos que não derivam de `--accent`, então precisam ser declarados também. Detalhes em
`skills/qa-api/faillens/README.md`.

:material-feather: Criado e mantido por **Marcos Quintino**
{: .skill-credit }
