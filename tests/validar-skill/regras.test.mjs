/**
 * Testes das regras de conformidade de skill.
 *
 * Cada cenário monta um catálogo temporário com uma skill mínima e defeituosa
 * de propósito. Assim a regra é exercitada sem depender do estado das skills
 * reais, que mudam a cada release.
 *
 * Convenção dos cenários: a versão correta é sempre testada junto com a
 * incorreta. Uma regra que só é testada pelo lado do defeito passa a acusar
 * qualquer coisa sem ninguém perceber.
 */

import verificar from "node:assert/strict";
import sistemaArquivos from "node:fs/promises";
import caminho from "node:path";
import teste from "node:test";

import {
  analisarRepositorio,
  contarLinhasDoCorpo,
  extrairComandosNode,
  extrairLinksMarkdown,
  lerFrontmatter,
  normalizarComando,
} from "../../scripts/validar-skill.mjs";
import { raizRepositorio } from "../../scripts/sincronizar-skills.mjs";

const FRONTMATTER_VALIDO = [
  "---",
  "name: mini",
  "description: Skill de teste. Usar nos cenários do linter. Não usar em produção.",
  "---",
].join("\n");

/**
 * Cria um catálogo temporário com uma única skill.
 *
 * Por padrão a documentação humana obrigatória já vem montada — página, nav e
 * card. Assim cada cenário isola um defeito só: um teste de SKILL-004 não
 * reprova também por documentação faltando. Os testes de SKILL-014 e SKILL-016
 * desligam a peça que querem exercitar.
 *
 * @param {object} opcoes
 * @param {Record<string, string>} opcoes.arquivos Caminhos relativos à skill e seu conteúdo.
 * @param {object} [opcoes.cadastro] Campos extras da entrada no catalog.json.
 * @param {string} [opcoes.nome] Nome da skill no catálogo.
 * @param {string} [opcoes.caminhoSkill] Path declarado no catálogo.
 * @param {boolean} [opcoes.pagina] Cria docs/skills/<nome>/index.md.
 * @param {boolean} [opcoes.nav] Registra a página no mkdocs.yml.
 * @param {boolean} [opcoes.card] Adiciona o card em docs/skills/index.md.
 */
async function criarCatalogoTemporario({
  arquivos,
  cadastro = {},
  nome = "mini",
  caminhoSkill = "skills/mini",
  pagina = true,
  nav = true,
  card = true,
}) {
  const raiz = await sistemaArquivos.mkdtemp(caminho.join(raizRepositorio, ".tmp-test-lint-"));

  await sistemaArquivos.writeFile(
    caminho.join(raiz, "catalog.json"),
    JSON.stringify(
      {
        schemaVersion: 1,
        projectPath: "grupo/catalogo",
        skills: { [nome]: { path: caminhoSkill, dependencies: [], ...cadastro } },
      },
      null,
      2,
    ),
  );

  for (const [relativo, conteudo] of Object.entries(arquivos)) {
    const destino = caminho.join(raiz, caminhoSkill, relativo);
    await sistemaArquivos.mkdir(caminho.dirname(destino), { recursive: true });
    await sistemaArquivos.writeFile(destino, conteudo);
  }

  await sistemaArquivos.mkdir(caminho.join(raiz, "docs", "skills", nome), { recursive: true });
  if (pagina) {
    await sistemaArquivos.writeFile(
      caminho.join(raiz, "docs", "skills", nome, "index.md"),
      `# ${nome}\n`,
    );
  }
  await sistemaArquivos.writeFile(
    caminho.join(raiz, "docs", "skills", "index.md"),
    card ? `# Conheça as skills\n\n[Comece aqui](${nome}/index.md)\n` : "# Conheça as skills\n",
  );
  await sistemaArquivos.writeFile(
    caminho.join(raiz, "mkdocs.yml"),
    nav ? `nav:\n  - Skills:\n      - Comece aqui: skills/${nome}/index.md\n` : "nav:\n  - Skills: []\n",
  );

  return raiz;
}

/** Roda o linter no catálogo temporário e devolve só os identificadores de regra. */
async function regrasAcusadas(opcoes) {
  const raiz = await criarCatalogoTemporario(opcoes);
  try {
    const resultado = await analisarRepositorio(raiz);
    return {
      regras: resultado.skills.flatMap((skill) => skill.problemas.map((item) => item.regra)),
      problemas: resultado.skills.flatMap((skill) => skill.problemas),
      erros: resultado.erros,
      avisos: resultado.avisos,
    };
  } finally {
    await sistemaArquivos.rm(raiz, { recursive: true, force: true });
  }
}

// --- SKILL-001 --------------------------------------------------------------

teste("SKILL-001 rejeita a description em bloco YAML dobrado", async () => {
  const { regras, problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": ["---", "name: mini", "description: >", "  Texto real da skill.", "---", "", "# Mini"].join(
        "\n",
      ),
    },
  });

  verificar.ok(
    regras.includes("SKILL-001"),
    "o bloco dobrado grava '>' como descrição no leitor simples e passaria despercebido",
  );
  verificar.match(
    problemas.find((item) => item.regra === "SKILL-001").titulo,
    /mais de uma linha|ausente|vazia/i,
  );
});

teste("SKILL-001 rejeita campo desconhecido no frontmatter", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": ["---", "name: mini", "descrption: typo do campo", "---", "", "# Mini"].join("\n"),
    },
  });

  verificar.ok(regras.includes("SKILL-001"));
});

teste("SKILL-001 rejeita description acima de 1024 caracteres", async () => {
  const { problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": ["---", "name: mini", `description: ${"a".repeat(1100)}`, "---", "", "# Mini"].join(
        "\n",
      ),
    },
  });

  verificar.ok(problemas.some((item) => /1100 caracteres/.test(item.detalhe)));
});

teste("SKILL-001 aceita o frontmatter mínimo correto", async () => {
  const { regras } = await regrasAcusadas({ arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` } });

  verificar.equal(regras.includes("SKILL-001"), false);
});

// --- SKILL-002 --------------------------------------------------------------

teste("SKILL-002 rejeita diretório com nome diferente do catálogo", async () => {
  const { regras, erros } = await regrasAcusadas({
    caminhoSkill: "skills/outro-nome",
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  verificar.ok(regras.includes("SKILL-002"));
  verificar.equal(erros > 0, true);
});

teste("SKILL-002 rejeita frontmatter que declara outro nome", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": ["---", "name: outro", "description: Texto válido de descrição.", "---", "", "# Mini"].join(
        "\n",
      ),
    },
  });

  verificar.ok(regras.includes("SKILL-002"));
});

// --- SKILL-003 --------------------------------------------------------------

teste("SKILL-003 rejeita link markdown para arquivo inexistente", async () => {
  const { regras, problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nLeia [criar](references/criar-teste.md).\n`,
      "references/criar-testes.md": "# Criar testes\n",
    },
  });

  verificar.ok(regras.includes("SKILL-003"));
  const achado = problemas.find((item) => item.regra === "SKILL-003");
  verificar.equal(achado.linha, 6, "o log precisa apontar a linha do link");
  verificar.equal(achado.trecho, "references/criar-teste.md", "o trecho é o que fica sublinhado");
  verificar.match(achado.correcao, /references\/criar-testes\.md/, "sugere o vizinho mais próximo");
});

teste("SKILL-003 rejeita link para arquivo excluído da distribuição", async () => {
  const { problemas } = await regrasAcusadas({
    cadastro: { distribution: { exclude: ["references/**"] } },
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nLeia [criar](references/criar-testes.md).\n`,
      "references/criar-testes.md": "# Criar testes\n",
    },
  });

  const problema = problemas.find((item) => item.regra === "SKILL-003");
  verificar.ok(problema, "o arquivo existe aqui, mas não chega ao consumidor");
  verificar.equal(problema.titulo, "referência fora da distribuição");
  verificar.match(problema.correcao, /Remova 'references\/\*\*' de distribution\.exclude/);
});

teste("SKILL-003 aceita link válido e ignora endereço externo", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md":
        `${FRONTMATTER_VALIDO}\n\nLeia [criar](references/criar-testes.md) e ` +
        "[o portal](https://exemplo.com/pagina).\n",
      "references/criar-testes.md": "# Criar testes\n",
    },
  });

  verificar.equal(regras.includes("SKILL-003"), false);
});

// --- SKILL-004 --------------------------------------------------------------

teste("SKILL-004 rejeita comando que aponta para script inexistente", async () => {
  const { regras, problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nValide com \`node <skill>/scripts/validar-suite.mjs\`.\n`,
      "scripts/validar-suite-gerada.mjs": "console.log('ok');\n",
    },
  });

  verificar.ok(regras.includes("SKILL-004"));
  verificar.match(problemas.find((item) => item.regra === "SKILL-004").titulo, /script não existe/);
});

teste("SKILL-004 rejeita comando cujo script foi excluído da distribuição", async () => {
  const { problemas } = await regrasAcusadas({
    cadastro: { distribution: { exclude: ["scripts/**"] } },
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nValide com \`node <skill>/scripts/validar.mjs\`.\n`,
      "scripts/validar.mjs": "console.log('ok');\n",
    },
  });

  const problema = problemas.find((item) => item.regra === "SKILL-004");
  verificar.ok(problema, "é o caso que a validação atual aprova e quebra só no consumidor");
  verificar.equal(problema.titulo, "script fora da distribuição");
  verificar.match(
    problema.correcao,
    /Remova 'scripts\/\*\*' de distribution\.exclude/,
    "a correção precisa nomear o padrão exato que removeu o arquivo",
  );
});

teste("SKILL-004 aceita as duas formas verificáveis de comando", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md":
        `${FRONTMATTER_VALIDO}\n\n` +
        "Rode `node <skill>/scripts/validar.mjs` ou\n" +
        "`node .agents/skills/mini/scripts/validar.mjs --check`.\n",
      "scripts/validar.mjs": "console.log('ok');\n",
    },
  });

  verificar.equal(regras.includes("SKILL-004"), false);
});

teste("SKILL-012 avisa quando o comando não tem prefixo verificável", async () => {
  const { regras, erros } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nRode \`node scripts/validar.mjs\`.\n`,
      "scripts/validar.mjs": "console.log('ok');\n",
    },
  });

  verificar.ok(regras.includes("SKILL-012"));
  verificar.equal(erros, 0, "ambiguidade é aviso: o script pode ser do projeto consumidor");
});

// --- SKILL-005 --------------------------------------------------------------

teste("SKILL-005 rejeita JSON e YAML com sintaxe quebrada", async () => {
  const { problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n`,
      "manifest.json": '{ "version": "0.9.26", }\n',
      "agents/openai.yaml": 'interface:\n  display_name: "Mini\n',
    },
  });

  const acusadas = problemas.filter((item) => item.regra === "SKILL-005");
  verificar.equal(acusadas.length, 2, "um problema por arquivo estruturado inválido");
});

teste("SKILL-005 aceita JSON e YAML válidos", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n`,
      "manifest.json": '{ "version": "0.9.26" }\n',
      "agents/openai.yaml": 'interface:\n  display_name: "Mini"\n',
    },
  });

  verificar.equal(regras.includes("SKILL-005"), false);
});

// --- SKILL-006 --------------------------------------------------------------

teste("SKILL-006 rejeita portal de documentação dentro da skill", async () => {
  const { problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n`,
      "mkdocs.yml": "site_name: Mini\n",
      "docs/index.md": "# Mini\n",
    },
  });

  const acusadas = problemas.filter((item) => item.regra === "SKILL-006").map((item) => item.arquivo);
  verificar.deepEqual(acusadas.sort(), ["skills/mini/docs", "skills/mini/mkdocs.yml"]);
});

// --- Avisos de qualidade ----------------------------------------------------

teste("SKILL-010 mede o corpo em linhas, como o limite oficial", async () => {
  const { regras, erros, problemas } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\n${Array.from({ length: 501 }, (_, i) => `Passo ${i}.`).join("\n")}\n`,
    },
  });

  verificar.ok(regras.includes("SKILL-010"));
  // 501 passos mais a linha em branco que separa o frontmatter do corpo.
  verificar.match(problemas.find((item) => item.regra === "SKILL-010").detalhe, /502 linhas/);
  verificar.equal(erros, 0, "tamanho é qualidade, não corrupção: nunca bloqueia");
});

teste("SKILL-010 não acusa arquivo curto com parágrafos longos", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n${"conteúdo extenso. ".repeat(2000)}\n` },
  });

  verificar.equal(
    regras.includes("SKILL-010"),
    false,
    "parágrafo longo é estilo; o limite oficial protege o volume carregado, medido em linhas",
  );
});

teste("contarLinhasDoCorpo desconta o frontmatter", () => {
  verificar.equal(contarLinhasDoCorpo(`${FRONTMATTER_VALIDO}\n\n# Mini\nUm passo.\n`), 3);
});

teste("SKILL-011 avisa sobre reference que ninguém roteia", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nLeia [criar](references/criar-testes.md).\n`,
      "references/criar-testes.md": "# Criar testes\n",
      "references/esquecida.md": "# Ninguém abre este arquivo\n",
    },
  });

  verificar.ok(regras.includes("SKILL-011"));
});

teste("SKILL-011 reconhece o roteamento citado em crase", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nLeia integralmente \`references/criar-testes.md\`.\n`,
      "references/criar-testes.md": "# Criar testes\n",
    },
  });

  verificar.equal(regras.includes("SKILL-011"), false);
});

teste("SKILL-013 avisa quando faltam os metadados de interface", async () => {
  const { regras, erros } = await regrasAcusadas({
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  verificar.ok(regras.includes("SKILL-013"));
  verificar.equal(erros, 0, "openai.yaml continua recomendado, não obrigatório");
});

teste("SKILL-015 só cobra teste de skill que distribui script", async () => {
  const somenteMarkdown = await regrasAcusadas({
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  verificar.equal(
    somenteMarkdown.regras.includes("SKILL-015"),
    false,
    "skill só de markdown não tem comportamento próprio a exercitar",
  );

  const comScript = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\nRode \`node <skill>/scripts/x.mjs\`.\n`,
      "scripts/x.mjs": "console.log('ok');\n",
    },
  });

  verificar.ok(comScript.regras.includes("SKILL-015"));
  verificar.equal(comScript.erros, 0, "teste próprio continua recomendado, não obrigatório");
});

teste("SKILL-015 ignora arquivo .js que é asset copiado, não script da skill", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: {
      "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n`,
      "assets/projeto-base/cypress.config.js": "module.exports = {};\n",
    },
  });

  verificar.equal(
    regras.includes("SKILL-015"),
    false,
    "asset é template copiado para a saída, não código que a skill executa",
  );
});

// --- SKILL-014 e SKILL-016: documentação humana obrigatória ------------------

teste("SKILL-014 reprova a skill sem manual humano", async () => {
  const { problemas, erros } = await regrasAcusadas({
    pagina: false,
    nav: false,
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  const achado = problemas.find((item) => item.regra === "SKILL-014");
  verificar.ok(achado, "sem manual, a skill só é compreensível lendo o SKILL.md, que é escrito para a IA");
  verificar.equal(achado.severidade, "erro");
  verificar.equal(achado.titulo, "manual humano ausente");
  verificar.equal(achado.arquivo, "docs/skills/mini/index.md");
  verificar.ok(erros > 0, "documentação humana bloqueia a publicação");
});

teste("SKILL-014 reprova o manual que existe mas não é navegável", async () => {
  const { problemas } = await regrasAcusadas({
    nav: false,
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  const achado = problemas.find((item) => item.regra === "SKILL-014");
  verificar.ok(achado, "página fora do nav é página que ninguém alcança pelo portal");
  verificar.equal(achado.titulo, "manual fora do nav");
  verificar.equal(achado.arquivo, "mkdocs.yml");
});

teste("SKILL-016 reprova a skill sem card no catálogo visual", async () => {
  const { problemas, erros } = await regrasAcusadas({
    card: false,
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  const achado = problemas.find((item) => item.regra === "SKILL-016");
  verificar.ok(achado, "sem card, a skill fica invisível para quem não sabe que ela existe");
  verificar.equal(achado.severidade, "erro");
  verificar.equal(achado.arquivo, "docs/skills/index.md");
  verificar.match(achado.correcao, /\(mini\/index\.md\)/, "a correção mostra o link exato a inserir");
  verificar.ok(erros > 0);
});

teste("SKILL-014 e SKILL-016 aceitam a documentação completa", async () => {
  const { regras } = await regrasAcusadas({
    arquivos: { "SKILL.md": `${FRONTMATTER_VALIDO}\n\n# Mini\n` },
  });

  verificar.equal(regras.includes("SKILL-014"), false);
  verificar.equal(regras.includes("SKILL-016"), false);
});

// --- Funções auxiliares -----------------------------------------------------

teste("lerFrontmatter interpreta YAML de verdade", () => {
  verificar.deepEqual(lerFrontmatter("---\nname: mini\ndescription: Texto.\n---\n").frontmatter, {
    name: "mini",
    description: "Texto.",
  });
  verificar.match(lerFrontmatter("# sem frontmatter\n").erro, /ausente/);
  verificar.equal(lerFrontmatter("---\nname: mini\ndescription: >\n  Texto.\n---\n").frontmatter.description, "Texto.\n");
});

teste("extrairLinksMarkdown ignora endereço externo, âncora e placeholder", () => {
  const conteudo = [
    "[ok](references/a.md)",
    "[externo](https://exemplo.com)",
    "[âncora](#secao)",
    "[modelo](<skill>/x.md)",
  ].join("\n");

  verificar.deepEqual(extrairLinksMarkdown(conteudo), [
    { destino: "references/a.md", bruto: "references/a.md", linha: 1, texto: "[ok](references/a.md)" },
  ]);
});

teste("extrairComandosNode só captura caminho em posição de comando", () => {
  const conteudo = [
    "Rode `node <skill>/scripts/x.mjs --check`.",
    "O arquivo `helpers.js` guarda o setup.",
    "O relatório sai em `report.json`.",
  ].join("\n");

  verificar.deepEqual(extrairComandosNode(conteudo), [
    {
      bruto: "<skill>/scripts/x.mjs",
      linha: 1,
      texto: "Rode `node <skill>/scripts/x.mjs --check`.",
    },
  ]);
});

teste("normalizarComando resolve os dois prefixos e recusa o ambíguo", () => {
  verificar.deepEqual(normalizarComando("<skill>/scripts/x.mjs", "mini"), {
    skill: "mini",
    caminhoRelativo: "scripts/x.mjs",
  });
  verificar.deepEqual(normalizarComando(".agents/skills/graphify/tools/runner.mjs", "mini"), {
    skill: "graphify",
    caminhoRelativo: "tools/runner.mjs",
  });
  verificar.deepEqual(normalizarComando("scripts/x.mjs", "mini"), {
    skill: null,
    caminhoRelativo: null,
  });
});
