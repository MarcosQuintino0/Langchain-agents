import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(testDir, "..", "..", "..");
const skillRoot = resolve(repoRoot, "skills", "qa-api");
const wrapper = join(skillRoot, "scripts", "qa-replay.mjs");
const faillensRoot = join(skillRoot, "faillens");

function executar(...args) {
  return spawnSync(process.execPath, [wrapper, ...args], { encoding: "utf8" });
}

test("o wrapper exibe ajuda em português e sai com 0", () => {
  const semArgumento = executar();
  assert.equal(semArgumento.status, 0);
  assert.match(semArgumento.stdout, /qa-replay/);
  assert.match(semArgumento.stdout, /npm run qa:faillens/);
  // A garantia de que o replay nunca dispara sozinho precisa estar visível na ajuda.
  assert.match(semArgumento.stdout, /nunca dispara sozinho/);

  for (const bandeira of ["--help", "-h", "help"]) {
    assert.equal(executar(bandeira).status, 0, `${bandeira} deveria sair com 0`);
  }
});

test("o wrapper recusa comando fora da lista permitida", () => {
  // "init" existe no FailLens original e é deliberadamente não exposto pela skill.
  for (const comando of ["init", "config", "qualquer-coisa"]) {
    const resultado = executar(comando);
    assert.equal(resultado.status, 1, `${comando} deveria sair com 1`);
    assert.match(resultado.stderr, /Comando desconhecido ou nao exposto pela skill/);
  }
});

test("cada comando permitido tem ajuda própria", () => {
  for (const comando of ["run", "open", "generate"]) {
    const resultado = executar(comando, "--help");
    assert.equal(resultado.status, 0);
    assert.match(resultado.stdout, /Uso:/);
  }
});

test("o wrapper propaga o código de saída do FailLens", () => {
  // "generate" sem --input falha dentro do FailLens; o wrapper não pode engolir o erro.
  const resultado = executar("generate");
  assert.equal(resultado.status, 1);
  assert.match(resultado.stderr, /FailLens/);
});

test("o FailLens empacotado responde e é a variante replay-only", () => {
  const binario = join(faillensRoot, "bin", "faillens.js");
  assert.ok(existsSync(binario), "binário do FailLens ausente na skill");

  const resultado = spawnSync(process.execPath, [binario, "--help"], { encoding: "utf8" });
  assert.equal(resultado.status, 0);
  assert.match(resultado.stdout, /FailLens Replay/);
  // "init" não deve mais ser anunciado.
  assert.doesNotMatch(resultado.stdout, /faillens init/);

  const pacote = JSON.parse(readFileSync(join(faillensRoot, "package.json"), "utf8"));
  assert.equal(pacote.name, "faillens-replay");
  assert.match(pacote.version, /replay/);
});

test("os módulos das funcionalidades removidas não voltaram para o pacote", () => {
  const removidos = [
    "dist/reporter/diagnostics/diagnoseFailure.js",
    "dist/reporter/buildBddScenario.js",
    "dist/reporter/buildPayloadDiff.js",
    "dist/reporter/evidence.js",
    "dist/reporter/provenance/buildFacts.js",
    "dist/templates/embeddedFont.js",
    "dist/templates/evidenceClipboard.js",
    "dist/collector/extractTestTags.js",
    "dist/collector/parseContractJsdoc.js",
    "dist/cypress/screenshotEvidence.js",
    "dist/cli/init.js",
  ];
  for (const caminho of removidos) {
    assert.equal(existsSync(join(faillensRoot, caminho)), false, `${caminho} deveria ter sido removido`);
  }
});

test("o script do navegador mantém o replay e perdeu as abas removidas", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  for (const peca of ["data-replay-send", "data-replay-sequence", "applyReplayVariables", "__faillens/replay"]) {
    assert.ok(clientScript.includes(peca), `peça do replay ausente: ${peca}`);
  }
  for (const removido of ["data-detail-tab", "buildIssueContent", "analysisSections", "timelineHtml"]) {
    assert.ok(!clientScript.includes(removido), `símbolo removido ainda presente: ${removido}`);
  }
});

test("sem expectativa de status asserida, a referência vira o status capturado", async () => {
  // Suíte que assevera corpo, schema ou invariante booleana não produz statusExpectation.
  // Sem o guarda, a UI dizia "o contrato exige n/a", que não quer dizer nada.
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /function temExpectativaDeStatus\(test\)/);

  // O guarda protege os três pontos que decidem o rótulo "esperado".
  for (const trecho of [
    'request.id === test.failureRequestId && temExpectativaDeStatus(test)) return replayExpectedLabel(test)',
    'request.id === test.failureRequestId && temExpectativaDeStatus(test)) return replayMatchesExpectation(test, status)',
    'request.id === test.failureRequestId && temExpectativaDeStatus(test) ? "contract" : "captured"',
  ]) {
    assert.ok(clientScript.includes(trecho), `guarda ausente em: ${trecho}`);
  }

  // O texto impreciso herdado não pode voltar.
  assert.ok(!clientScript.includes("A request de preparacao retornou"));
});

test("o veredito só sugere token expirado quando o capturado não era 401/403", async () => {
  // Em teste de segurança o 401 é o comportamento esperado; sugerir token ali
  // faria o QA abrir chamado errado.
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /var naoAutorizado = atual === 401 \|\| atual === 403;/);
  assert.match(clientScript, /var eraNaoAutorizado = capturado === 401 \|\| capturado === 403;/);
  assert.match(clientScript, /if \(naoAutorizado && !eraNaoAutorizado\)/);
  assert.ok(clientScript.includes("O token provavelmente expirou"));
  assert.ok(clientScript.includes("O ambiente pode estar fora do ar"));
  assert.ok(clientScript.includes("Nao foi possivel confirmar"));
});

test("a sequência é lista vertical agrupada por fase, aberta por padrão", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /function sequenciaHtml\(test, selecionada\)/);
  assert.match(clientScript, /function linhaHtml\(test, request, selecionada\)/);
  assert.ok(clientScript.includes("seq-linha"), "linha da sequência ausente");
  assert.ok(clientScript.includes("seq-fase"), "rótulo de fase ausente");
  assert.ok(clientScript.includes("quebrou aqui"), "marcação da falha ausente");

  // Recolher é escolha do QA; vir recolhido de fábrica esconde informação.
  assert.match(clientScript, /return Boolean\(state\.fasesRecolhidas\[chaveFase\(test, request\)\]\);/);
  assert.ok(
    !/fasesRecolhidas\[[^\]]+\]\s*=\s*true/.test(clientScript),
    "alguma fase está sendo recolhida por padrão",
  );

  // Ao recolher a fase que contém a falha, o cabeçalho precisa avisar.
  assert.ok(clientScript.includes('recolhida && temFalha ? \'<span class="seq-quebrou">quebrou aqui</span>\''),
    "fase recolhida sem aviso da falha");
});

test("o pacote não conhece nenhuma API específica", () => {
  // O replay precisa servir qualquer backend. O que não pode existir é
  // acoplamento à API que motivou o fork: rota, campo de domínio ou host.
  // O nome da marca aparece só como comentário da paleta padrão, que é
  // sobrescrevível pelo consumidor — isso não acopla a ferramenta a backend nenhum.
  const arquivos = [];
  const varrer = (dir) => {
    for (const entrada of readdirSync(dir, { withFileTypes: true })) {
      const caminho = join(dir, entrada.name);
      if (entrada.isDirectory()) varrer(caminho);
      else if (entrada.name.endsWith(".js")) arquivos.push(caminho);
    }
  };
  varrer(join(faillensRoot, "dist"));

  const acoplamento = /\b(enterpriseId|hashPk|descriptionCategory|sgusuite|unimed|protocolador)\b|\/crm\//i;
  for (const caminho of arquivos) {
    const conteudo = readFileSync(caminho, "utf8");
    assert.ok(!acoplamento.test(conteudo), `acoplamento a uma API específica em ${caminho}`);
  }
});

test("o relatório usa a paleta da marca e as pilhas de fonte do sistema", async () => {
  const { styles } = await import(
    `file://${join(faillensRoot, "dist/templates/styles.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Paleta Nexdom nos tokens.
  for (const cor of ["#06262d", "#6cca98", "#004f51"]) {
    assert.ok(styles.includes(cor), `cor da marca ausente: ${cor}`);
  }
  // O claro é o padrão e o escuro entra pela preferência do sistema.
  assert.match(styles, /@media \(prefers-color-scheme: dark\)/);
  assert.match(styles, /\[data-theme="dark"\]/);
  assert.match(styles, /\[data-theme="light"\]/);

  // A fonte embutida foi removida no corte replay-only: pedir webfont aqui
  // resultaria em fallback silencioso.
  assert.ok(!styles.includes("'Inter'"), "ainda pede a webfont Inter");
  assert.ok(!styles.includes("@font-face"), "voltou a embutir fonte");
  assert.match(styles, /--font-main: ui-sans-serif/);
});

test("a barra de rolagem é regra universal, não uma lista de seletores", async () => {
  const { styles } = await import(
    `file://${join(faillensRoot, "dist/templates/styles.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Enumerar quem rola sempre esquece alguém: foi assim que a lateral e a
  // área principal ficaram com a barra padrão do navegador.
  assert.match(styles, /\*\s*\{[^}]*scrollbar-width: thin/, "falta a regra universal");
  assert.match(styles, /\*::-webkit-scrollbar\b/, "falta o pseudo-elemento universal");

  // A cor vem do token, então acompanha o tema e a paleta do consumidor.
  assert.match(styles, /scrollbar-color: var\(--line-strong\) transparent/);
  assert.ok(
    !/scrollbar[^}]*rgba\(128/.test(styles),
    "sobrou cinza fixo na barra de rolagem",
  );
});

test("o rodapé rola junto com o conteúdo em vez de ficar preso na janela", async () => {
  const fonte = readFileSync(
    join(faillensRoot, "dist/templates/reportTemplate.js"),
    "utf8",
  );

  // O rodapé precisa estar dentro da coluna que rola, não como irmão do
  // workspace — senão ele volta a ficar colado na base da janela.
  const coluna = fonte.indexOf('<div class="main-col">');
  const rodape = fonte.indexOf('<footer class="rodape">');
  const fimWorkspace = fonte.indexOf("</div>", coluna);
  assert.ok(coluna > 0, "a coluna principal sumiu");
  assert.ok(rodape > coluna, "o rodapé saiu de dentro da coluna");
  assert.ok(rodape < fimWorkspace || fimWorkspace < 0, "o rodapé escapou da coluna");

  const { styles } = await import(
    `file://${join(faillensRoot, "dist/templates/styles.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);
  assert.match(styles, /\.main-col \{[^}]*overflow-y: auto/);
  assert.ok(
    !/\.rodape \{[^}]*position: (fixed|sticky)/.test(styles),
    "o rodapé voltou a ser fixo",
  );
});

test("o tema só é carimbado quando o projeto escolhe, e a paleta é sobrescrevível", async () => {
  const { reportTemplate } = await import(
    `file://${join(faillensRoot, "dist/templates/reportTemplate.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const base = {
    generatedAt: new Date().toISOString(),
    tool: { name: "FailLens Replay", packageName: "faillens", version: "1" },
    project: { name: "projeto" },
    summary: { tests: 1, passed: 0, failed: 1, skipped: 0, requests: 1, durationMs: 1, passRate: 0 },
    specs: [{ specPath: "a.cy.js", durationMs: 1, tests: [] }],
  };

  // Sem escolha: a página segue o sistema.
  assert.match(reportTemplate(base), /<html lang="pt-BR">/);
  assert.match(reportTemplate({ ...base, theme: "light" }), /<html lang="pt-BR" data-theme="light">/);

  const bloco = (html) => {
    const i = html.lastIndexOf('<style>:root,');
    return i < 0 ? "" : html.slice(i, html.indexOf("</style>", i));
  };

  // Sem `cores` não injeta nada; com `cores` válidas injeta os tokens.
  assert.equal(bloco(reportTemplate(base)), "");
  const comCores = bloco(reportTemplate({ ...base, cores: { marca: "#123456", accent: "#ff8800" } }));
  assert.match(comCores, /--marca: #123456;/);
  assert.match(comCores, /--accent: #ff8800;/);

  // Nome ou valor fora do formato esperado não podem virar CSS.
  const sujo = bloco(reportTemplate({
    ...base,
    cores: { "x</style><script>alert(1)": "#000", ok: "red; } body { display:none" },
  }));
  assert.equal(sujo, "", "valor malicioso chegou na folha de estilo");
});

test("a logo é do projeto consumidor, e o pacote não embute marca de ninguém", async () => {
  const { reportTemplate } = await import(
    `file://${join(faillensRoot, "dist/templates/reportTemplate.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const base = {
    generatedAt: new Date().toISOString(),
    tool: { name: "FailLens", packageName: "faillens", version: "1" },
    project: { name: "projeto" },
    summary: { tests: 1, passed: 0, failed: 1, skipped: 0, requests: 1, durationMs: 1, passRate: 0 },
    specs: [{ specPath: "a.cy.js", durationMs: 1, tests: [] }],
  };

  // Comparamos marcação, não o documento todo: a folha de estilo embutida
  // menciona as duas classes e faria um includes() passar por engano.
  const imgLogo = /<img class="marca-logo"/;
  const spanSelo = /<span class="marca-selo"/;

  // Sem logo declarada, o cabeçalho fica com o selo da inicial.
  const semLogo = reportTemplate(base);
  assert.ok(!imgLogo.test(semLogo), "renderizou logo sem o projeto pedir");
  assert.match(semLogo, spanSelo);

  // Com logo, entra como <img> — que não executa script embutido no SVG.
  const comLogo = reportTemplate({ ...base, logo: "data:image/svg+xml;base64,AAAA" });
  assert.match(comLogo, /<img class="marca-logo" src="data:image\/svg\+xml;base64,AAAA"/);
  assert.ok(!spanSelo.test(comLogo), "selo e logo apareceram juntos");

  // O pacote distribuído não pode carregar a marca de nenhuma empresa.
  const arquivos = [
    join(faillensRoot, "dist/templates/reportTemplate.js"),
    join(faillensRoot, "dist/templates/styles.js"),
    join(faillensRoot, "dist/templates/clientScript.js"),
  ];
  for (const arquivo of arquivos) {
    const fonte = readFileSync(arquivo, "utf8");
    // Mira o payload embutido, não o esquema: o print monta um data URI em
    // runtime para rasterizar a própria tela, e isso não é marca de ninguém.
    assert.ok(
      !/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]{100,}/.test(fonte),
      `logo embutida em ${arquivo}`,
    );
  }
});

test("o nome exibido é FailLens, sem o sufixo Replay", async () => {
  const { reportTemplate } = await import(
    `file://${join(faillensRoot, "dist/templates/reportTemplate.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const html = reportTemplate({
    generatedAt: new Date().toISOString(),
    tool: { name: "FailLens", packageName: "faillens", version: "1" },
    project: { name: "projeto" },
    summary: { tests: 1, passed: 0, failed: 1, skipped: 0, requests: 1, durationMs: 1, passRate: 0 },
    specs: [{ specPath: "a.cy.js", durationMs: 1, tests: [] }],
  });

  assert.match(html, /<title>projeto · FailLens<\/title>/);
  assert.match(html, /<h1 class="report-title">FailLens<\/h1>/);
  assert.match(html, /<span class="rodape-marca">FailLens<\/span>/);
  assert.ok(!html.includes("FailLens Replay"), "sobrou o sufixo Replay na tela");
});

test("o pacote não cita empresa nenhuma e registra a própria procedência", () => {
  const styles = readFileSync(join(faillensRoot, "dist/templates/styles.js"), "utf8");
  const readme = readFileSync(join(faillensRoot, "README.md"), "utf8");

  // A paleta padrão pode ser a que for; o que não pode é um artefato
  // redistribuído carregar o nome da empresa de quem o escreveu.
  for (const arquivo of ["dist/templates/styles.js", "README.md", "package.json"]) {
    const fonte = readFileSync(join(faillensRoot, arquivo), "utf8");
    assert.ok(!/nexdom/i.test(fonte), `nome de empresa em ${arquivo}`);
  }
  assert.match(styles, /Paleta padrão/);

  // clientScript.js e styles.js não têm script de geração: sem o registro das
  // faixas de linha, refazer o fork vira arqueologia sem mapa.
  assert.match(readme, /## Proveniência|### Proveniência/);
  assert.match(readme, /1243-1371/, "faltam as faixas de linha do recorte");
  assert.match(readme, /85c0a19879665e43dcdd/, "falta o hash do compilado de origem");
  assert.match(readme, /são fonte agora|é fonte agora/i);

  // O README é a doc que acompanha a ferramenta: precisa dizer até onde o
  // override de cores alcança, senão a promessa do SKILL.md fica falsa.
  assert.match(readme, /--accent-soft/);
  assert.match(readme, /logo/);
});

test("a referência manda o comando na forma direta, que funciona em qualquer projeto", () => {
  // Normaliza CRLF: o arquivo é gravado com quebra do Windows, e uma regex que
  // exija \n direto casa zero blocos — a asserção passaria sem testar nada.
  const referencia = readFileSync(
    join(skillRoot, "references/reproduzir-falha.md"),
    "utf8",
  ).replace(/\r\n/g, "\n");

  // SKILL-004 valida caminhos `node` contra a distribuição e ignora `npm run`
  // por completo. Liderar com npm run tiraria a cobertura do gate e emitiria um
  // comando que falha em todo consumidor que não declarou o script.
  assert.match(referencia, /node <skill>\/scripts\/qa-replay\.mjs run --open/);

  // O primeiro bloco de comando é o que o leitor copia: precisa ser o direto.
  const blocosBash = [...referencia.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(blocosBash.length > 0, "nenhum bloco bash encontrado — a varredura seria vazia");
  assert.ok(
    !/npm run/.test(blocosBash[0]),
    "o primeiro bloco lidera com npm run em vez da forma direta",
  );

  // O exemplo de paleta não pode ser a cor de uma empresa real.
  assert.ok(
    !/#06262D|#6CCA98|#004F51/i.test(referencia),
    "exemplo de cores usa a paleta de uma empresa",
  );
  // E o limite do override precisa estar dito.
  assert.match(referencia, /--accent-soft/);
});

test("a divisão de trabalho está escrita: quem reproduz é o QA, não a IA", () => {
  const skill = readFileSync(join(skillRoot, "SKILL.md"), "utf8");
  const referencia = readFileSync(join(skillRoot, "references/reproduzir-falha.md"), "utf8");

  // O SKILL.md roteia por arquivo, como faz com todas as outras referências.
  // Âncora interna (#secao) é o único link do arquivo que não resolve para um
  // arquivo real e quebra em quem abre o markdown num editor.
  assert.match(skill, /\[reproduzir-falha\.md\]\(references\/reproduzir-falha\.md\)/);
  assert.ok(!/\]\(#/.test(skill), "voltou link de âncora interna no SKILL.md");

  // O passo de execução da IA (11) não pode arrastar o FailLens junto: a
  // captura é disparada pelo QA, no escopo que ele escolher.
  const passo11 = skill.split(/\r?\n/).find((linha) => linha.startsWith("11."));
  assert.ok(passo11, "passo 11 sumiu do fluxo");
  assert.ok(
    !/qa-replay|faillens/i.test(passo11),
    "o passo de execução da IA voltou a disparar o replay",
  );

  // A IA roda sem captura, então não existe relatório para `open` abrir sozinho.
  // O comando entregue ao QA precisa ser o que executa E abre.
  for (const [, comando] of skill.matchAll(/`node <skill>\/scripts\/qa-replay\.mjs ([^`]+)`/g)) {
    assert.ok(
      comando.startsWith("run --open"),
      `comando entregue ao QA não reexecuta com captura: ${comando}`,
    );
  }

  assert.match(referencia, /A IA não reproduz falha/);
  assert.match(referencia, /do QA humano/);
});

test("o help do wrapper não manda rodar script que o consumidor pode não ter", () => {
  const fonte = readFileSync(wrapper, "utf8").replace(/\r\n/g, "\n");

  // Os `npm run` do help pressupõem que o consumidor declarou os atalhos no
  // package.json. Nenhum declara por padrão — quem lê o help copia um comando
  // que falha. A forma direta funciona em qualquer projeto.
  const linhasDeComando = fonte
    .split("\n")
    .filter((linha) => /^\s{2}(npm run|node )/.test(linha));
  assert.ok(linhasDeComando.length > 0, "nenhuma linha de comando no help — varredura vazia");

  const comNpm = linhasDeComando.filter((linha) => linha.includes("npm run"));
  assert.deepEqual(comNpm, [], "help lidera com npm run em vez da forma direta");

  // E o exemplo não pode citar um recurso de um projeto específico.
  assert.ok(!/apis\/category/.test(fonte), "exemplo do help usa recurso de um projeto real");
});

test("a referência documenta o replay e a regra de disparo manual", () => {
  const referencia = readFileSync(join(skillRoot, "references/reproduzir-falha.md"), "utf8");
  assert.match(referencia, /Reproduzir falha para evidência/);
  assert.match(referencia, /qa-replay\.mjs/);
  assert.match(referencia, /O replay nunca dispara sozinho/);
  assert.match(referencia, /Nunca produção/);

  // Os atalhos sugeridos precisam estar escritos, senão o consumidor não sabe
  // o que declarar no package.json para o comando curto existir.
  assert.match(referencia, /qa:faillens/);
  assert.match(referencia, /qa:faillens:open/);
});

// ---------------------------------------------------------------------------
// Correlação da request causadora
//
// O carimbo de `latestCompletedRequestId` (hooks.js) associa a asserção à última
// request concluída, não àquela de que ela fala. Num teste que valida o erro de
// um PUT só depois de conferir que o registro não mudou, ele aponta para a
// verificação. Estas guardas travam a correção — e a função não tinha nenhuma.
// ---------------------------------------------------------------------------

const carregarReporter = () =>
  import(`file://${join(faillensRoot, "dist/reporter/buildReportModel.js").replaceAll("\\", "/")}`)
    .then((modulo) => modulo.default ?? modulo);

function requisicao(id, order, corpo, status) {
  return { id, order, method: "POST", url: `http://api.local/${id}`, responseBody: corpo, receivedStatus: status };
}

test("o corpo citado na asserção vence o carimbo da última request concluída", async () => {
  const { inferFailureRequest } = await carregarReporter();

  const erro = { id: "r-erro", corpo: { status: 400, error: "InvalidFormatException", campo: "pk" } };
  const conferencia = { id: "r-ok", corpo: { code: 200, entity: { id: 7, nome: "registro intacto" } } };

  const resultado = inferFailureRequest({
    state: "failed",
    // O Chai escapa as aspas ao imprimir a string; a comparação tem que aguentar.
    error: { message: `erro nao deve vazar interno: expected '${JSON.stringify(erro.corpo).replaceAll('"', '\\"')}' not to match /Exception/i` },
    requests: [requisicao(erro.id, 1, erro.corpo, 400), requisicao(conferencia.id, 2, conferencia.corpo, 200)],
    // O carimbo aponta para a request errada — é exatamente o defeito.
    assertions: [{ state: "failed", requestId: conferencia.id }],
  });

  assert.equal(resultado.request.id, erro.id, "seguiu o carimbo em vez da evidência");
  assert.equal(resultado.strategy, "assertion-body");
  assert.equal(resultado.confidence, "high");
});

test("duas respostas iguais não decidem, e o carimbo volta a valer", async () => {
  const { inferFailureRequest } = await carregarReporter();
  const corpo = { code: 200, entity: { id: 7, descricao: "mesma resposta nas duas" } };

  const resultado = inferFailureRequest({
    state: "failed",
    error: { message: `expected '${JSON.stringify(corpo)}' to be something else` },
    requests: [requisicao("a", 1, corpo, 200), requisicao("b", 2, corpo, 200)],
    assertions: [{ state: "failed", requestId: "b" }],
  });

  // Ambiguidade não é evidência: sem um vencedor único, cai na lógica antiga.
  assert.equal(resultado.request.id, "b");
  assert.equal(resultado.strategy, "assertion-request");
  // E o carimbo é "medium", não "high": medimos que ele erra.
  assert.equal(resultado.confidence, "medium");
});

test("corpo curto não decide — casaria com qualquer request por coincidência", async () => {
  const { inferFailureRequest } = await carregarReporter();

  const resultado = inferFailureRequest({
    state: "failed",
    error: { message: "expected 'null' to be an object" },
    requests: [requisicao("a", 1, null, 204), requisicao("b", 2, null, 204)],
    assertions: [{ state: "failed", requestId: "b" }],
  });

  assert.equal(resultado.strategy, "assertion-request", "um corpo nulo virou evidência");
});

test("corpo não serializável não derruba a geração do relatório", async () => {
  const { inferFailureRequest } = await carregarReporter();

  const ciclico = { nome: "resposta com ciclo" };
  ciclico.self = ciclico;

  const resultado = inferFailureRequest({
    state: "failed",
    error: { message: "expected algo to be outra coisa" },
    requests: [requisicao("a", 1, ciclico, 500)],
    assertions: [],
  });

  // Uma exceção aqui quebraria o relatório inteiro; só não decidir é o certo.
  assert.ok(resultado, "lançou em vez de desistir da estratégia");
});

test("a tela recebe a confiança da correlação, para poder avisar quando não sabe", async () => {
  const { buildReportModel } = await carregarReporter();

  const modelo = buildReportModel([{
    specPath: "cypress/e2e/apis/recurso/a.cy.js",
    durationMs: 1,
    tests: [{
      id: "t1", title: "sem pista nenhuma", state: "failed", durationMs: 1,
      error: { message: "expected algo to be outra coisa" },
      requests: [requisicao("a", 1, { x: 1 }, 500)],
      assertions: [],
    }],
  }], { generatedAt: new Date().toISOString(), config: { maskFields: [], maskPatterns: [] } });

  const teste = modelo.specs[0].tests[0];
  assert.ok(teste.failureRequestCorrelation, "correlação continua sendo descartada");
  assert.ok("confidence" in teste.failureRequestCorrelation);
  assert.ok("citedBodyUnmatched" in teste.failureRequestCorrelation);
});

test("os avisos de incerteza existem e não aparecem em alta confiança", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Três causas distintas exigem três conselhos distintos. Mandar procurar a
  // request certa quando o teste quebrou por TypeError é conselho errado: não
  // há request culpada, o defeito está no código do teste.
  assert.ok(clientScript.includes("parou por um erro de codigo"), "falta o caso do teste que quebrou sozinho");
  assert.ok(clientScript.includes("Nao deu para saber qual chamada quebrou"), "falta o caso sem correlação");
  assert.ok(clientScript.includes("nao bate com a chamada aberta"), "falta o caso da resposta divergente");
  assert.match(clientScript, /veredito-alerta atencao/);

  // A distinção entre "reprovou" e "quebrou" vem do nome do erro.
  assert.ok(
    clientScript.includes('erro.name !== "AssertionError"'),
    "não distingue erro de código de falha de validação",
  );

  // Existir a função não basta: sem a chamada dentro do veredito o aviso nunca
  // chega à tela, e os testes acima continuariam verdes.
  assert.match(clientScript, /alertaCorrelacao\(test\) \+/, "o aviso não é renderizado pelo veredito");

  // A guarda que impede o ruído: sem uma das duas condições, retorna vazio.
  // Avisar nos 76% de casos em que só o carimbo decidiu treinaria o QA a
  // ignorar o aviso justamente quando ele importa.
  assert.match(clientScript, /citedBodyUnmatched/);
  assert.match(clientScript, /if \(test\.state !== "failed"\) return "";/);
});

test("a lateral separa os specs pela pasta que os distingue", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /data-group-toggle/);
  assert.match(clientScript, /expandedGroups/);

  // Fechados por padrao: a ausencia da chave significa recolhido, igual ao
  // que expandedSpecs ja faz. Abrir tudo devolveria a parede de nomes.
  assert.ok(
    clientScript.includes("var recolhido = !state.expandedGroups[nome];"),
    "os grupos não vêm fechados por padrão",
  );
  assert.match(clientScript, /prefixoComumDosSpecs/);

  // O rótulo sai do prefixo comum calculado. Cravar "apis" amarraria a
  // ferramenta ao layout de um projeto só.
  assert.ok(
    !/["'`]apis["'`]/.test(clientScript),
    "o agrupamento cravou uma pasta de convenção no código",
  );

  // Projeto de pasta única não ganha nível extra — seria embrulho vazio.
  assert.match(clientScript, /ordemGrupos\.length < 2/);
});

test("com regex na asserção, só o que a regex casa fica destacado", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // O Chai imprime o corpo inteiro dentro da mensagem. Varrer aspas ali marca
  // toda chave e todo valor do JSON — pintando de vermelho justamente o que não
  // tem nada de errado. Havendo regex, ela é a declaração exata do defeito.
  assert.ok(
    clientScript.includes("if (padroes.length) return { textos: [], padroes: padroes };"),
    "o destaque volta a varrer aspas mesmo havendo regex",
  );

  // A extração por aspas continua existindo, como fallback para asserção sem regex.
  assert.match(clientScript, /'\[\^'\]\{3,60\}'\|"\[\^"\]\{3,60\}"/);
});

test("mensagem truncada pelo Chai não vira alarme de divergência", async () => {
  const { buildReportModel } = await carregarReporter();

  const corpo = { code: 200, entity: { id: 1, descricao: "resposta longa o suficiente para truncar" } };
  const modelo = buildReportModel([{
    specPath: "cypress/e2e/apis/recurso/a.cy.js",
    durationMs: 1,
    tests: [{
      id: "t1", title: "corpo truncado na mensagem", state: "failed", durationMs: 1,
      // O Chai corta o corpo e emenda reticências: o casamento falha por um
      // motivo inocente, e tratar isso como divergência gera alarme falso.
      error: { name: "AssertionError", message: `expected '{"code":200,"entity":{"id":1,…' to be something` },
      requests: [requisicao("a", 1, corpo, 200)],
      assertions: [{ state: "failed", requestId: "a" }],
    }],
  }], { generatedAt: new Date().toISOString(), config: { maskFields: [], maskPatterns: [] } });

  const correlacao = modelo.specs[0].tests[0].failureRequestCorrelation;
  assert.equal(correlacao.citedBodyUnmatched, false, "mensagem truncada virou divergência");
});

// ---------------------------------------------------------------------------
// Renovar token
//
// O token capturado expira, e sem renovação o replay morre em 401 justamente
// quando o QA precisa dele. A chamada de login já está no relatório: basta
// reenviá-la. O que faltava era o replay reproduzir `auth` e `form`.
// ---------------------------------------------------------------------------

test("a captura preserva auth, form e qs — sem eles o replay envia outra coisa", async () => {
  const { normalizeCyRequestArgs } = await import(
    `file://${join(faillensRoot, "dist/collector/normalizeCyRequestArgs.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const normalizado = normalizeCyRequestArgs([{
    method: "POST",
    url: "https://api.local/oauth/token",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    auth: { username: "cliente", password: "segredo" },
    form: true,
    qs: { tenant: "42" },
    body: { grant_type: "password" },
  }]);

  assert.deepEqual(normalizado.auth, { username: "cliente", password: "segredo" });
  assert.equal(normalizado.form, true);
  assert.deepEqual(normalizado.qs, { tenant: "42" });
});

// ---------------------------------------------------------------------------
// Exportar coleção
//
// v2.1 em JSON, não YAML: coleção do Postman não existe em YAML, e o único YAML
// que os dois importam é OpenAPI, que descreve endpoints — oito POST iguais com
// corpos diferentes viram uma operação só, perdendo a chamada que se quer
// reproduzir. O Insomnia importa coleção Postman, então um arquivo serve aos dois.
// ---------------------------------------------------------------------------

async function gerarColecao(relatorio, teste) {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // O gerador vive no script do navegador; aqui ele é avaliado com os stubs
  // mínimos, para o teste exercitar o código de verdade e não uma cópia.
  const fonte = clientScript.slice(
    clientScript.indexOf("var CHAVES_SECRETAS"),
    clientScript.indexOf("function exportarColecao"),
  );
  const { postmanCollection } = new Function(
    "report",
    "URL",
    `${fonte}\nreturn { postmanCollection: postmanCollection };`,
  )(relatorio, URL);
  return postmanCollection(teste);
}

test("a coleção exportada abre no Postman e no Insomnia sem ajuste", async () => {
  const teste = {
    id: "t1",
    title: "deve rejeitar atualizacao com titulo em array",
    requests: [
      {
        id: "r1",
        method: "POST",
        url: "https://api.exemplo.com/crm/mensagem_rapida/cadastrar",
        requestHeaders: { "Content-Type": "application/json", Authorization: "Bearer abc.123.xyz" },
        requestBody: { titulo: "QA-1" },
        responseBody: { id: 762 },
        generatedVariablePaths: { $ID: "id" },
      },
      {
        id: "r2",
        method: "PUT",
        url: "https://api.exemplo.com/crm/mensagem_rapida/atualizar",
        requestHeaders: { Authorization: "Bearer abc.123.xyz" },
        requestBody: { id: 762, titulo: [1, 2, 3] },
        usedVariables: ["$ID"],
      },
      {
        id: "r3",
        method: "POST",
        url: "https://api.exemplo.com/uaa2/oauth/token",
        requestHeaders: { "Content-Type": "application/x-www-form-urlencoded" },
        requestBody: { grant_type: "password", username: "admin@exemplo.io", password: "s3nh4-real" },
        requestForm: true,
        requestAuth: { username: "cliente", password: "segredo" },
      },
    ],
  };
  const colecao = await gerarColecao(
    { project: { name: "crm" }, generatedAt: "2026-07-31T00:00:00.000Z" },
    teste,
  );
  const texto = JSON.stringify(colecao);

  assert.match(colecao.info.schema, /v2\.1\.0/, "sem o schema o Postman recusa o arquivo");
  assert.equal(colecao.item.length, 3, "uma request capturada, um item");

  // Nenhum segredo literal: o arquivo sai da máquina e vai para anexo de chamado.
  assert.ok(!texto.includes("abc.123.xyz"), "o token foi junto no arquivo");
  assert.ok(!texto.includes("s3nh4-real"), "a senha do login foi junto no arquivo");
  assert.ok(!texto.includes("segredo"), "a senha do basic auth foi junto no arquivo");
  assert.match(texto, /Bearer \{\{token\}\}/);

  // Identificador encadeado: exportar 762 cru entrega coleção que só dá 404,
  // porque o registro morreu no cleanup. E número não pode virar string.
  const put = colecao.item[1];
  assert.match(put.request.body.raw, /"id": \{\{ID\}\}/, "o id virou texto ou ficou cru");
  assert.ok(!put.request.body.raw.includes("762"), "o id capturado foi exportado literal");
  const geradora = colecao.item[0];
  assert.match(
    geradora.event[0].script.exec.join("\n"),
    /pm\.collectionVariables\.set\("ID"/,
    "ninguém preenche a variável encadeada",
  );

  // Variável usada e não declarada é campo em branco no Postman, sem aviso.
  const usadas = [...new Set((texto.match(/\{\{([A-Za-z0-9_]+)\}\}/g) ?? []))].map((m) => m.slice(2, -2));
  const declaradas = colecao.variable.map((v) => v.key);
  assert.deepEqual(
    usadas.filter((nome) => !declaradas.includes(nome)),
    [],
    "variável usada sem declaração",
  );
  assert.equal(colecao.variable.find((v) => v.key === "baseUrl").value, "https://api.exemplo.com");

  // form-urlencoded precisa continuar urlencoded, senão o login não autentica.
  assert.equal(colecao.item[2].request.body.mode, "urlencoded");
  assert.equal(colecao.item[2].request.auth.type, "basic");
});

test("a legenda se explica sem o leitor precisar deduzir", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // "762 → 771" se lê sozinho; um número solto obriga a adivinhar qual dos dois
  // está na tela. E dizer "trocado automaticamente no envio" evita a leitura de
  // que o replay mandou o valor errado.
  assert.match(clientScript, /e\(de\) \+ " → " \+ e\(para\)/);
  assert.match(clientScript, /trocado automaticamente no envio/);
  assert.match(clientScript, /o registro do teste ja nao existe/);

  // O "?" antigo aparecia sempre que o valor faltava, sem dizer nada.
  assert.ok(
    !clientScript.includes('"era " + e(String(item.from == null ? "?"'),
    "voltou o texto que mostrava ? no lugar do valor",
  );
});

test("o painel do corpo não promete mostrar o que foi enviado", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // O textarea mostra o corpo CAPTURADO e editável; a troca dos identificadores
  // encadeados acontece só no envio. Com o rótulo antigo ("Payload enviado no
  // replay"), quem reproduzia a sequência via o id velho na tela e concluía que
  // o replay tinha reenviado o id errado — quando não tinha.
  assert.ok(
    !clientScript.includes("<b>Payload enviado no replay</b>"),
    "o rótulo voltou a prometer o envio",
  );
  assert.match(clientScript, /<b>Corpo da request<\/b>/);
  assert.match(clientScript, /sao trocados <b>no envio<\/b>/);
  // A explicação só aparece quando a request realmente usa variável encadeada:
  // aviso que aparece sempre é aviso que ninguém lê.
  assert.match(clientScript, /encadeadas\.length\s*\n?\s*\?/);
});

test("a legenda de substituição diz o que trocou, não só de onde veio", async () => {
  const { applyReplayVariables, captureReplayVariables } = await import(
    `file://${join(faillensRoot, "dist/templates/replayVariables.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // No teste o POST devolveu id 7; no replay ele devolveu 42. O PUT seguinte
  // precisa sair com 42, e a tela precisa DIZER isso.
  const test = {
    requests: [
      {
        id: "r1",
        method: "POST",
        url: "/recurso/cadastrar",
        responseBody: { id: 7 },
        generatedVariablePaths: { $ID: "id" },
      },
      { id: "r2", method: "PUT", url: "/recurso/atualizar", usedVariables: ["$ID"] },
    ],
  };
  const estado = {};
  captureReplayVariables(test.requests[0], { id: 42 }, estado);
  const resultado = applyReplayVariables(
    test,
    test.requests[1],
    { url: "/recurso/atualizar", headers: {}, body: { id: 7 } },
    estado,
  );

  assert.equal(resultado.payload.body.id, 42, "o replay reenviou o id velho");

  // A tela renderiza "<to> · era <from> no teste · veio de <origem>". Sem os
  // dois campos a caixa saía vazia e o antigo virava "?" — aviso que aparecia
  // em todo replay encadeado sem dizer o que foi trocado.
  const substituicao = resultado.substitutions[0];
  assert.equal(substituicao.from, 7, "a legenda não sabe o valor do teste");
  assert.equal(substituicao.to, 42, "a legenda não sabe o valor novo");
  assert.equal(substituicao.sourceRequestId, "r1");
});

test("o replay monta Basic auth e form-urlencoded como o cy.request faria", () => {
  const fonte = readFileSync(join(faillensRoot, "dist/server/localReportServer.js"), "utf8");

  // O cy.request deriva o header a partir de `auth`; o replay precisa derivar
  // igual, senão o servidor de autenticação recusa e nada renova. Checar só a
  // string "Basic" não basta: ela pode existir sem ser atribuída a header nenhum.
  assert.ok(
    fonte.includes("headers.Authorization = `Basic ${credencial}`"),
    "o Basic auth não é atribuído ao cabeçalho",
  );
  assert.ok(
    fonte.includes("body = formulario.toString();"),
    "o corpo não é serializado como formulário",
  );
  assert.match(fonte, /application\/x-www-form-urlencoded/);

  // Header HTTP é case-insensitive, mas o objeto preserva o caso: procurar em
  // minúsculas criaria um segundo Content-Type e o destino receberia um dos
  // dois de forma imprevisível.
  assert.match(fonte, /chave\.toLowerCase\(\) === nome/);
});

test("a chamada de autenticação é descoberta pela resposta, sem anotação no projeto", async () => {
  const { buildReportModel } = await carregarReporter();

  const login = {
    ...requisicao("login", 1, { access_token: "abc123", expires_in: 3600 }, 200),
    method: "POST",
    url: "https://api.local/oauth/token",
    requestAuth: { username: "cliente", password: "segredo" },
    requestForm: true,
  };
  const negocio = requisicao("dados", 2, { code: 200, entity: { id: 1 } }, 200);

  const modelo = buildReportModel([{
    specPath: "cypress/e2e/apis/recurso/a.cy.js",
    durationMs: 1,
    // A mesma chamada de login acontece em todo teste: a tela precisa de uma
    // entrada por endpoint, não de uma por execução.
    tests: [
      { id: "t1", title: "um", state: "passed", durationMs: 1, requests: [login, negocio], assertions: [] },
      { id: "t2", title: "dois", state: "passed", durationMs: 1, requests: [{ ...login, id: "login2" }], assertions: [] },
    ],
  }], { generatedAt: new Date().toISOString(), config: { maskFields: [], maskPatterns: [] } });

  assert.equal(modelo.autenticacoes.length, 1, "candidata duplicada ou não descoberta");
  const candidata = modelo.autenticacoes[0];
  assert.equal(candidata.origem, "capturada");
  assert.equal(candidata.campo, "access_token", "não achou o caminho do token na resposta");
  assert.deepEqual(candidata.auth, { username: "cliente", password: "segredo" });
  assert.equal(candidata.form, true);
});

test("a autenticação declarada no config vence a descoberta", async () => {
  const { buildReportModel } = await carregarReporter();

  const login = {
    ...requisicao("login", 1, { access_token: "abc123" }, 200),
    method: "POST",
    url: "https://api.local/oauth/token",
  };

  const modelo = buildReportModel([{
    specPath: "cypress/e2e/apis/recurso/a.cy.js",
    durationMs: 1,
    tests: [{ id: "t1", title: "um", state: "passed", durationMs: 1, requests: [login], assertions: [] }],
  }], {
    generatedAt: new Date().toISOString(),
    config: {
      maskFields: [], maskPatterns: [],
      // Saída para projeto cuja autenticação não passa por cy.request.
      renovarToken: { url: "https://sso.local/token", method: "POST", campo: "id_token" },
    },
  });

  assert.equal(modelo.autenticacoes[0].origem, "config", "a declaração explícita ficou atrás da descoberta");
  assert.equal(modelo.autenticacoes[0].campo, "id_token");
});

test("sem candidata, a aba Token explica o que fazer em vez de mostrar botão morto", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /function renovarTokenHtml\(test\)/);
  assert.match(clientScript, /data-renovar-token/);
  assert.ok(clientScript.includes("Gerar novo token"));

  // Um controle desabilitado sem motivo aparente não ajuda ninguém.
  assert.ok(clientScript.includes("Nenhuma chamada de autenticacao foi capturada"));
  assert.ok(clientScript.includes("renovarToken"), "não aponta a saída pelo faillens.config.js");

  // O token renovado tem o mesmo destino do digitado à mão: memória da aba.
  assert.match(clientScript, /replayUi\.tokenValue\[escopo\] = token;/);
});

// ---------------------------------------------------------------------------
// Print da dupla request/resposta
//
// Rasterizamos o próprio DOM por <foreignObject> de SVG. Sem biblioteca externa
// (o CSP bloquearia CDN) e sem reimplementar renderização, que é onde
// html2canvas erra com color-mix e custom properties.
// ---------------------------------------------------------------------------

test("o print não pode levar o token junto", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Token é credencial de sessão: colado num chamado, vaza acesso a quem ler.
  // Esta é a guarda mais importante do print inteiro.
  assert.ok(clientScript.includes("Token ocultado no print"), "o token não é ocultado");
  assert.match(clientScript, /\.replay-token-preview span/);
  assert.match(clientScript, /\.replay-token-input/);
});

test("o print mostra o conteúdo inteiro, não só o pedaço visível", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Um print com a linha que interessa cortada é pior que print nenhum, porque
  // ninguém percebe o corte — nem quem manda, nem quem recebe.
  assert.match(clientScript, /var transborda = vivos\[i\]\.scrollHeight > vivos\[i\]\.clientHeight \+ 1;/);
  assert.ok(
    clientScript.includes('transborda ? vivos[i].scrollHeight + "px" : "auto"'),
    "não expande o que transborda, ou não encolhe o que cabe",
  );

  // Textarea numa imagem é texto, não campo: como <pre> toma a altura do
  // conteúdo em vez de guardar a caixa vazia que tinha na tela.
  assert.match(clientScript, /createElement\("pre"\)/);
});

test("o print se explica sozinho e não leva controle que não funciona", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  // Sem legenda o desenvolvedor recebe dois JSON sem saber de que teste vieram.
  assert.ok(clientScript.includes('"print-legenda"'), "sem legenda no print");
  // Botão numa imagem estática só ocupa espaço e confunde quem lê.
  assert.match(clientScript, /\[data-ampliar\], \[data-copy-kind\], \.icon-wrap, \.renovar-token/);
  // URL vive num <input> e sairia cortada na largura do campo.
  assert.match(clientScript, /\[data-replay-url\]/);
});

test("o print não depende de biblioteca externa e cai para download se o clipboard recusar", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /foreignObject/);
  assert.match(clientScript, /image\/svg\+xml/);
  // O CSP do relatório bloqueia CDN: qualquer import externo morreria em silêncio.
  // Citar html2canvas num comentário não é depender dele — o comentário existe
  // justamente para explicar por que não usamos. O que não pode existir é o
  // mecanismo de carga, e é isso que estas duas guardas proíbem.
  assert.ok(!/createElement\(["']script["']\)/.test(clientScript), "cria <script> em runtime");
  assert.ok(!/\bimport\s*\(/.test(clientScript), "faz import dinâmico");

  // Firefox tem suporte irregular a imagem no ClipboardItem; um botão que não
  // faz nada é pior que um download.
  assert.match(clientScript, /function baixarPng/);
  assert.match(clientScript, /ClipboardItem\(\{ "image\/png": blob \}\)/);
  assert.ok(clientScript.includes("o clipboard foi recusado"), "não avisa quando cai no download");
});

// ---------------------------------------------------------------------------
// Gravar o PNG em reports/faillens/prints/
//
// Esta é a ÚNICA capacidade de escrita em disco do servidor local, e o nome do
// arquivo vem do navegador. Os testes abaixo sobem o servidor de verdade e
// atacam o endpoint: guarda de caminho não se verifica lendo código.
// ---------------------------------------------------------------------------

const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function comServidor(executar) {
  const { startReportServer } = await import(
    `file://${join(faillensRoot, "dist/server/localReportServer.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const { mkdtemp, writeFile, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const raiz = await mkdtemp(join(tmpdir(), "faillens-print-"));
  const reportDir = join(raiz, "reports", "faillens");
  await mkdir(reportDir, { recursive: true });
  await writeFile(join(reportDir, "index.html"), "<html></html>", "utf8");
  await writeFile(join(reportDir, "faillens-report.json"), JSON.stringify({ specs: [] }), "utf8");

  const servidor = await startReportServer({ reportDir, projectRoot: raiz, browser: false, idleTimeoutMs: 60_000 });
  try {
    return await executar({ servidor, reportDir, raiz });
  } finally {
    await servidor.close();
  }
}

function gravarPrint(servidor, corpo) {
  return fetch(`http://127.0.0.1:${servidor.port}/__faillens/print?token=${encodeURIComponent(servidor.token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  }).then((r) => r.json());
}

test("o print é gravado dentro de prints/, sem janela de escolha de pasta", async () => {
  await comServidor(async ({ servidor, reportDir }) => {
    const resposta = await gravarPrint(servidor, { nome: "minha evidência", png: `data:image/png;base64,${PNG_1PX}` });
    assert.equal(resposta.ok, true, `gravação falhou: ${resposta.error}`);
    assert.equal(resposta.relativo, join("prints", "minha-evidencia.png"));
    assert.ok(existsSync(join(reportDir, "prints", "minha-evidencia.png")), "arquivo não foi criado");
  });
});

test("nome malicioso não escapa da pasta de prints", async () => {
  await comServidor(async ({ servidor, reportDir, raiz }) => {
    // O nome vem do navegador. Se um destes escrevesse fora de prints/, o
    // servidor local viraria uma primitiva de escrita arbitrária em disco.
    for (const ataque of [
      "../../../../fora-da-pasta",
      "..\..\fora-no-windows",
      "/etc/absoluto",
      "....//....//escapa",
    ]) {
      const resposta = await gravarPrint(servidor, { nome: ataque, png: `data:image/png;base64,${PNG_1PX}` });
      assert.equal(resposta.ok, true, `deveria gravar com nome saneado: ${resposta.error}`);
      const destino = resolve(reportDir, resposta.relativo);
      assert.equal(
        dirname(destino),
        resolve(reportDir, "prints"),
        `"${ataque}" escapou para ${destino}`,
      );
    }
    // Nada pode ter aparecido fora de reports/.
    assert.ok(!existsSync(join(raiz, "fora-da-pasta.png")));
    assert.ok(!existsSync(join(raiz, "fora-no-windows.png")));
  });
});

test("o endpoint de print recusa token errado e conteúdo que não é imagem", async () => {
  await comServidor(async ({ servidor }) => {
    const semToken = await fetch(`http://127.0.0.1:${servidor.port}/__faillens/print?token=errado`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nome: "x", png: `data:image/png;base64,${PNG_1PX}` }),
    });
    assert.equal(semToken.status, 403, "gravou sem o token certo");

    for (const lixo of ["", "não é base64!!", "data:image/png;base64,AAA"]) {
      const r = await gravarPrint(servidor, { nome: "x", png: lixo });
      assert.equal(r.ok, false, `aceitou conteúdo inválido: ${JSON.stringify(lixo)}`);
    }
  });
});

test("o botão de gerar PNG existe e não abre janela de download", async () => {
  const { clientScript } = await import(
    `file://${join(faillensRoot, "dist/templates/clientScript.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  assert.match(clientScript, /data-gerar-png/);
  assert.match(clientScript, /__faillens\/print/);
  // Dois prints do mesmo teste não podem se sobrescrever: o QA perderia a
  // primeira evidência sem perceber.
  assert.match(clientScript, /function nomeDoPrint/);
  assert.match(clientScript, /toISOString\(\)\.slice\(0, 19\)/);
  // Baixar é o caminho do "Copiar print" quando o clipboard recusa; o "Gerar
  // PNG" grava pelo servidor e não pode cair em download.
  const trecho = clientScript.slice(clientScript.indexOf("function gerarPng"), clientScript.indexOf("function copiarPrint"));
  assert.ok(!trecho.includes("baixarPng"), "o gerar PNG está baixando em vez de gravar");
});

test("o diretório de trabalho fica dentro da área de estado da skill", async () => {
  const fonte = readFileSync(
    join(faillensRoot, "dist/cypress/createInstrumentedConfig.js"),
    "utf8",
  );

  // `.agents/state/` já é a área de estado derivado da skill, e o .gitignore
  // que ela entrega como asset já a cobre. Uma pasta irmã na raiz obrigaria
  // cada consumidor a lembrar de mais uma linha — e quem esquece só descobre
  // pelo lixo aparecendo no git status.
  assert.match(fonte, /node_path_1\.default\.join\(project\.projectRoot, "\.agents", "state", "faillens"\)/);
  assert.ok(
    !/join\(project\.projectRoot, "\.faillens"\)/.test(fonte),
    "voltou a criar a pasta na raiz do projeto",
  );

  // E o asset precisa continuar ignorando essa área, senão a premissa cai.
  const ignore = readFileSync(join(skillRoot, "assets/cypress-api-base/.gitignore"), "utf8");
  assert.match(ignore, /^\.agents\/state\/$/m, "o asset parou de ignorar a área de estado");
});

test("nome e logo saem de convenção, sem exigir faillens.config.js", async () => {
  const { loadFailLensConfig } = await import(
    `file://${join(faillensRoot, "dist/cli/config.js").replaceAll("\\", "/")}`
  ).then((modulo) => modulo.default ?? modulo);

  const { mkdtemp, writeFile, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");

  // 1. Sem package.json com "name", o nome vira o da pasta. O último recurso
  //    antes disso era o caminho do primeiro spec, que não diz nada a quem lê.
  const semNome = await mkdtemp(join(tmpdir(), "faillens-projeto-"));
  await writeFile(join(semNome, "package.json"), JSON.stringify({ private: true }), "utf8");
  const configSemNome = await loadFailLensConfig(semNome);
  assert.equal(configSemNome.projectName, basename(semNome));
  assert.equal(configSemNome.logo, undefined, "inventou logo onde não há arquivo");

  // 2. Com package.json nomeado, ele vence o nome da pasta.
  const comNome = await mkdtemp(join(tmpdir(), "faillens-projeto-"));
  await writeFile(join(comNome, "package.json"), JSON.stringify({ name: "minha-suite" }), "utf8");
  assert.equal((await loadFailLensConfig(comNome)).projectName, "minha-suite");

  // 3. Logo por arquivo em .agents/config/qa-api/, sem config nenhum. Nao em
  //    .agents/skills/, que o sincronizador apaga inteiro a cada atualizacao.
  await mkdir(join(comNome, ".agents", "config", "qa-api"), { recursive: true });
  await writeFile(join(comNome, ".agents", "config", "qa-api", "faillens-logo.svg"), "<svg/>", "utf8");
  const comLogo = await loadFailLensConfig(comNome);
  assert.match(comLogo.logo, /^data:image\/svg\+xml;base64,/);

  // 4. Logo grande demais falha com mensagem clara em vez de inchar todo
  //    relatório gerado — a imagem é embutida no HTML.
  const grande = await mkdtemp(join(tmpdir(), "faillens-projeto-"));
  await writeFile(join(grande, "package.json"), JSON.stringify({ name: "x" }), "utf8");
  await mkdir(join(grande, ".agents", "config", "qa-api"), { recursive: true });
  await writeFile(join(grande, ".agents", "config", "qa-api", "faillens-logo.png"), Buffer.alloc(600 * 1024), "utf8");
  await assert.rejects(() => loadFailLensConfig(grande), /512 KB/);
});

// ---------------------------------------------------------------------------
// Aviso de pasta desprotegida
//
// O relatório guarda o corpo real do login, com credencial em texto claro. Sem
// `reports/` no .gitignore, um `git add .` distraído põe senha no histórico.
// O aviso NUNCA pode alterar o código de saída: o `run` carrega o exit code do
// Cypress e serve de gate em pipeline.
// ---------------------------------------------------------------------------

async function projetoTemporario({ git = true, gitignore, config } = {}) {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const raiz = await mkdtemp(join(tmpdir(), "faillens-aviso-"));
  await writeFile(join(raiz, "package.json"), JSON.stringify({ name: "x", devDependencies: { cypress: "^13" } }), "utf8");
  if (git) spawnSync("git", ["init", "-q", "."], { cwd: raiz, encoding: "utf8" });
  if (gitignore !== undefined) await writeFile(join(raiz, ".gitignore"), gitignore, "utf8");
  if (config) await writeFile(join(raiz, "faillens.config.js"), config, "utf8");
  return raiz;
}

function rodarEm(raiz, ...args) {
  // Sem projeto Cypress de verdade o FailLens falha rápido — o que serve: o
  // aviso e o exit code são o que está sob teste, não a execução da suíte.
  return spawnSync(process.execPath, [wrapper, ...args], { cwd: raiz, encoding: "utf8" });
}

test("o aviso aparece quando a pasta do relatório não está ignorada", async () => {
  const raiz = await projetoTemporario({ gitignore: "node_modules/\n" });
  const r = rodarEm(raiz, "run");
  assert.match(r.stderr, /ATENCAO/);
  assert.match(r.stderr, /reports\/faillens\//);
  assert.match(r.stderr, /credenciais/i, "o aviso não explica o risco");
});

test("o aviso não altera o código de saída — o run é gate de pipeline", async () => {
  const semProtecao = await projetoTemporario({ gitignore: "node_modules/\n" });
  const comProtecao = await projetoTemporario({ gitignore: "reports/\n.agents/state/\n" });

  const comAviso = rodarEm(semProtecao, "run");
  const semAviso = rodarEm(comProtecao, "run");

  // Mesmo exit code nos dois: o aviso é ortogonal ao resultado do comando.
  assert.equal(comAviso.status, semAviso.status, "o aviso mudou o código de saída");
  assert.match(comAviso.stderr, /ATENCAO/);
  assert.doesNotMatch(semAviso.stderr, /ATENCAO/, "avisou onde a pasta já está protegida");

  // A comparação acima não basta: nestes projetos o FailLens já sai com 1, então
  // um bug que forçasse 1 passaria por ela. O que garante o contrato é a forma —
  // uma única atribuição, antes do aviso, e o aviso sem acesso a ela.
  const fonte = readFileSync(wrapper, "utf8");
  const atribuicoes = fonte.match(/process\.exitCode\s*=/g) ?? [];
  assert.equal(atribuicoes.length, 1, "o exit code é atribuído em mais de um lugar");
  assert.ok(
    fonte.indexOf("process.exitCode =") < fonte.indexOf("avisarSePastaDesprotegida()"),
    "o exit code passou a ser definido depois do aviso",
  );
  const corpoDoAviso = fonte.slice(fonte.indexOf("async function avisarSePastaDesprotegida"));
  assert.ok(!/process\.exitCode/.test(corpoDoAviso), "a checagem de higiene mexe no exit code");
});

test("fora de repositório Git o aviso fica calado", async () => {
  const raiz = await projetoTemporario({ git: false });
  const r = rodarEm(raiz, "run");
  // Sem Git não há o que proteger; avisar ali seria ruído puro.
  assert.doesNotMatch(r.stderr, /ATENCAO/);
});

test("o aviso aponta o outputDir configurado, não um palpite", async () => {
  const raiz = await projetoTemporario({
    gitignore: "reports/\n.agents/state/\n",
    config: 'module.exports = { outputDir: "evidencias/qa" };\n',
  });
  const r = rodarEm(raiz, "run");
  // `reports/` está ignorado, mas o relatório vai para outro lugar: avisar sobre
  // a pasta errada seria pior que não avisar.
  assert.match(r.stderr, /evidencias\/qa\//);
});

test("o aviso é só do run, não de open nem generate", async () => {
  const raiz = await projetoTemporario({ gitignore: "node_modules/\n" });
  for (const comando of ["open", "generate"]) {
    assert.doesNotMatch(rodarEm(raiz, comando).stderr, /ATENCAO/, `${comando} avisou sem criar arquivo`);
  }
});

test("o preparo exige reports/ ignorado e oferece os atalhos do FailLens", () => {
  const preparo = readFileSync(join(skillRoot, "references/preparar-projeto.md"), "utf8");

  // O passo do .gitignore precisa cobrir reports/ e dizer POR QUE — regra sem
  // motivo é a primeira coisa que alguém remove por achar desnecessária.
  assert.match(preparo, /`reports\/`/);
  assert.match(preparo, /credencial em texto claro/);

  // Os atalhos entram no bloco que a IA já mescla no package.json.
  assert.match(preparo, /"qa:faillens": "node \.agents\/skills\/qa-api\/scripts\/qa-replay\.mjs run --open"/);
  assert.match(preparo, /"qa:faillens:open"/);
});

// ---------------------------------------------------------------------------
// Resolução do support do projeto
//
// A instrumentação troca o `supportFile` pelo arquivo gerado, que carrega o do
// projeto antes de instalar os hooks. Errar essa resolução não dá erro: o
// support do projeto some da execução, todo comando customizado deixa de
// existir e a suíte inteira fica vermelha por um motivo que não tem nada a ver
// com a API. É a falha mais cara possível numa ferramenta de evidência — o QA
// leva o print achando que provou um defeito.
// ---------------------------------------------------------------------------

async function projetoCypress({ configFile = "cypress.config.js", config, supports = [] }) {
  const { mkdtemp, writeFile, mkdir } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const raiz = await mkdtemp(join(tmpdir(), "faillens-support-"));
  await mkdir(join(raiz, "cypress", "support"), { recursive: true });
  await writeFile(
    join(raiz, "package.json"),
    JSON.stringify({ name: "projeto", devDependencies: { cypress: "^13" } }),
    "utf8",
  );
  await writeFile(join(raiz, configFile), config, "utf8");
  for (const support of supports) {
    await writeFile(join(raiz, support), "// support do projeto\n", "utf8");
  }
  return raiz;
}

async function instrumentar(raiz) {
  const importar = (caminho) =>
    import(`file://${join(faillensRoot, caminho).replaceAll("\\", "/")}`).then(
      (modulo) => modulo.default ?? modulo,
    );
  const { detectCypress } = await importar("dist/cli/detectCypress.js");
  const { createInstrumentedConfig } = await importar("dist/cypress/createInstrumentedConfig.js");
  const { loadFailLensConfig } = await importar("dist/cli/config.js");

  const config = await loadFailLensConfig(raiz);
  const projeto = await detectCypress(raiz, config.cypressConfigFile);
  const gerado = await createInstrumentedConfig(projeto, config);
  return { projeto, suporteGerado: readFileSync(gerado.supportPath, "utf8") };
}

function carregaDoProjeto(suporteGerado, raiz) {
  // O support gerado também requer os módulos do FailLens, que moram numa pasta
  // chamada `cypress/support`. Comparar pela raiz do projeto é o que distingue.
  return suporteGerado.split("\n").some((linha) => {
    const normalizada = linha.replaceAll("\\\\", "/");
    return normalizada.startsWith("require(") && normalizada.includes(raiz.replaceAll("\\", "/"));
  });
}

test("o support declarado pelo projeto é carregado, seja qual for o caminho", async () => {
  // O padrão do Cypress é `cypress/support/e2e.js`, mas nada obriga o projeto a
  // usá-lo. Procurar por nome fixo funcionava só nos projetos que a própria
  // skill gera — em TypeScript, ou com caminho próprio, o arquivo era descartado
  // em silêncio.
  const casos = [
    { rotulo: "caminho próprio", supportFile: "cypress/support/api.js" },
    { rotulo: "TypeScript", supportFile: "cypress/support/e2e.ts" },
    { rotulo: "herança do Cypress 9", supportFile: "cypress/support/index.js" },
  ];

  for (const caso of casos) {
    const raiz = await projetoCypress({
      config: `module.exports = { e2e: { supportFile: ${JSON.stringify(caso.supportFile)} } };`,
      supports: [caso.supportFile],
    });
    const { projeto, suporteGerado } = await instrumentar(raiz);

    assert.equal(projeto.supportOrigem, "config", `${caso.rotulo}: origem errada`);
    assert.ok(
      suporteGerado.includes(basename(caso.supportFile)),
      `${caso.rotulo}: o support do projeto ficou de fora da execução`,
    );
    // E os hooks continuam entrando: resolver o support não pode custar a captura.
    assert.match(suporteGerado, /installFailLensHooks\(\);/);
    assert.match(suporteGerado, /installAutoCapture\(\);/);
  }
});

test("sem declaração, a convenção do Cypress vale inteira — inclusive .ts", async () => {
  const raiz = await projetoCypress({
    config: "module.exports = { e2e: { specPattern: \"cypress/e2e/**/*.cy.ts\" } };",
    supports: ["cypress/support/e2e.ts"],
  });
  const { projeto, suporteGerado } = await instrumentar(raiz);

  assert.equal(projeto.supportOrigem, "convencao");
  assert.ok(carregaDoProjeto(suporteGerado, raiz), "o support na convenção não foi carregado");
  assert.equal(projeto.supportAviso, undefined, "avisou onde a resolução foi certeira");
});

test("supportFile false é decisão do projeto, não lacuna a preencher", async () => {
  const raiz = await projetoCypress({
    config: "module.exports = { e2e: { supportFile: false } };",
    // O arquivo da convenção existe e mesmo assim não pode ser carregado: o
    // projeto declarou que não quer support.
    supports: ["cypress/support/e2e.js"],
  });
  const { projeto, suporteGerado } = await instrumentar(raiz);

  assert.equal(projeto.supportOrigem, "desabilitado");
  assert.ok(!carregaDoProjeto(suporteGerado, raiz), "carregou support que o projeto desligou");
  assert.match(suporteGerado, /installAutoCapture\(\);/, "a captura precisa continuar de pé");
});

test("support declarado e inexistente avisa em vez de carregar outro arquivo", async () => {
  const raiz = await projetoCypress({
    config: 'module.exports = { e2e: { supportFile: "cypress/support/sumiu.js" } };',
    supports: ["cypress/support/e2e.js"],
  });
  const { projeto, suporteGerado } = await instrumentar(raiz);

  // Cair na convenção aqui rodaria a suíte com um support que o projeto não usa
  // — trocar um erro claro por um comportamento silenciosamente diferente.
  assert.equal(projeto.supportOrigem, "declarado-ausente");
  assert.ok(!carregaDoProjeto(suporteGerado, raiz), "substituiu o support declarado por outro");
  assert.match(projeto.supportAviso, /sumiu\.js/);
});

test("config que este Node não consegue ler cai na convenção e diz que caiu", async () => {
  // Config em TypeScript ou ESM fora do alcance deste Node, ou que depende de
  // variável de ambiente ausente. O Cypress ainda o carrega; nós não.
  const raiz = await projetoCypress({
    config: 'throw new Error("Variável obrigatória ausente: API_BASE_URL");',
    supports: ["cypress/support/e2e.js"],
  });
  const { projeto, suporteGerado } = await instrumentar(raiz);

  assert.equal(projeto.supportOrigem, "convencao");
  assert.ok(carregaDoProjeto(suporteGerado, raiz), "não caiu na convenção");
  // O aviso existe porque este é o único caminho em que a resolução é palpite.
  assert.match(projeto.supportAviso, /convenção do Cypress/);
});

test("o aviso de support chega ao QA antes da execução, não no log do Cypress", async () => {
  const raiz = await projetoCypress({
    config: 'module.exports = { e2e: { supportFile: "cypress/support/sumiu.js" } };',
  });
  // Sem Cypress instalado o run falha logo depois; o que está sob teste é o
  // aviso ter saído antes disso.
  const resultado = spawnSync(process.execPath, [wrapper, "run"], { cwd: raiz, encoding: "utf8" });
  assert.match(resultado.stderr, /ATENCAO/);
  assert.match(resultado.stderr, /sumiu\.js/);
});
