# Reproduzir falha para evidência

## Sumário

- Quem faz o quê
- O comando que a IA entrega ao QA
- O que o QA encontra na tela
- Regras
- Personalizar o relatório

## Quem faz o quê

Um teste vermelho diz que algo quebrou. Ele não convence o desenvolvedor de que o defeito é
da API — para isso o QA precisa **mostrar** a chamada acontecendo de novo.

O FailLens é a ferramenta desse momento, e é **do QA humano**. Ele roda a suíte no escopo que
quiser, a tela abre no fim, ele reenvia a chamada, vê a API responder errado outra vez e tira
o print para anexar ao chamado.

**A IA não reproduz falha.** O papel dela termina em entregar o comando. Ela não abre a tela,
não reenvia request e não usa o resultado do replay como argumento em parecer de cobertura.

## O comando que a IA entrega ao QA

```bash
node <skill>/scripts/qa-replay.mjs run --open --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
```

Executa o Cypress no escopo informado e abre o FailLens ao terminar. O escopo é livre: uma
pasta, um arquivo, ou nada — sem `--spec`, roda a suíte inteira.

Quando o consumidor declara os atalhos no `package.json`, a mesma coisa fica:

```bash
npm run qa:faillens -- --spec "cypress/e2e/apis/<recurso>/**/*.cy.js"
npm run qa:faillens:open
```

Os atalhos sugeridos:

```json
{
  "qa:faillens": "node .agents/skills/qa-api/scripts/qa-replay.mjs run --open",
  "qa:faillens:open": "node .agents/skills/qa-api/scripts/qa-replay.mjs open"
}
```

`qa:faillens:open` reabre o último relatório sem reexecutar nada — útil quando o QA fechou a
aba e quer voltar.

A execução **não altera** o `cypress.config.js` do projeto: a instrumentação gera uma
configuração temporária em `.agents/state/faillens/` que envolve a original. O código de saída do Cypress é
preservado, então o comando continua servindo de gate se alguém quiser usá-lo assim.

## O que o QA encontra na tela

O relatório abre filtrado nas falhas, com a chamada que quebrou o teste já selecionada.

- **Sequência capturada** — todas as chamadas do teste, agrupadas por fase, na ordem original.
- **Request** — método, URL, body, headers e token, editáveis antes do reenvio.
- **Resposta** — o JSON que a API devolveu, com uma faixa citando a validação que quebrou nas
  palavras do próprio teste e o valor citado destacado dentro do JSON.
- **Enviar esta request** — reenvia só a chamada selecionada.
- **Reproduzir sequência** — reexecuta as chamadas na ordem, substituindo identificadores
  encadeados: o ID que um `POST` devolve entra automaticamente nas seguintes.
- **Copiar cURL** — a chamada pronta para colar no chamado.

## Regras

- **O replay nunca dispara sozinho.** Nenhuma request é reenviada sem alguém clicar — vale
  principalmente para `POST`, `PUT` e `DELETE`.
- Reenviar somente contra ambiente autorizado. **Nunca produção.**
- A IA não executa `run --open` nem `open` dentro da própria sessão: o comando fica em
  primeiro plano enquanto o servidor local estiver de pé. Ela informa o comando e encerra.
- O relatório em `reports/faillens/` guarda **payloads reais** de request e resposta, porque é
  o que torna o replay fiel. É artefato local: não versionar e não enviar para fora do
  ambiente controlado. Acrescentar `reports/` ao `.gitignore` do projeto — `.agents/state/` a skill já cobre.
- O replay exige `localhost`. O `index.html` aberto por `file://` serve só para leitura,
  porque a política de segurança da página bloqueia chamadas de rede.
- É ferramenta de evidência, não de cobertura. Reproduzir uma chamada não prova que um alvo
  está coberto e não substitui `qa-cobertura.mjs`.

## Personalizar o relatório

Na maioria dos casos não é preciso configurar nada: o nome do projeto sai do `name` do
`package.json` (e, sem ele, do nome da pasta), e a logo pode ser só um arquivo em
`.agents/config/qa-api/faillens-logo.svg` (`png`, `webp` e `jpg` também servem; limite de 512 KB,
porque a imagem é embutida no HTML).

Para o resto — tema, paleta, mascaramento de dado sensível, renovação de token — existe um
`faillens.config.js` opcional na raiz do projeto:

```js
module.exports = {
  theme: "light",                                  // omitir para seguir o tema do sistema
  cores: { marca: "#1F2933", accent: "#2F6F8F" },  // sobrescreve tokens de cor
  logo: "data:image/svg+xml;base64,PHN2Zy4uLg==",  // omitir para o selo com a inicial
  // Só quando a autenticação não passa por cy.request. Do contrário o replay
  // descobre a chamada de login sozinho, pela resposta que traz o token.
  renovarToken: { url: process.env.AUTH_URL, method: "POST", campo: "access_token" },
};
```

Quando o token capturado expira, a aba **Token** oferece **Gerar novo token**: o replay refaz o
login e preenche o campo. O token renovado fica só na memória da aba. A renovação reenvia a
chamada de login como foi capturada, credenciais inclusive — mais um motivo para o relatório
não sair do ambiente controlado.

As três são **apresentação** e valem na hora de renderizar: trocar e rodar `generate` de novo
já reflete, sem reexecutar a suíte. A skill não embute a marca de nenhuma empresa — quem
quiser a sua declara aqui.

`logo` aceita **apenas data URI de imagem**. Uma URL da web não carregaria, porque a política
de segurança bloqueia host externo; e a imagem entra num `<img>`, contexto em que o navegador
não executa script embutido dentro de um SVG.

Dois limites do `cores`, ditos para não prometer o que ele não faz: um token sobrescrito passa
a valer igual no claro e no escuro; e `--accent-soft`, `--accent-line` e as sombras são valores
literais que não derivam de `--accent`, então precisam ser declarados também. Detalhes em
`faillens/README.md`.
