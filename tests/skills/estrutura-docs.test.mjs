import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..");
const SKILLS_DIR = path.join(REPOSITORY_ROOT, "skills");
const DOCS_SKILLS_DIR = path.join(REPOSITORY_ROOT, "docs", "skills");
const MKDOCS_PATH = path.join(REPOSITORY_ROOT, "mkdocs.yml");

// README.md é exceção deliberada: fica na skill porque é a capa que o GitLab
// renderiza ao abrir a pasta. Tudo que só existe para montar o site sai.
const PORTAL_PROIBIDO = ["docs", "mkdocs.yml", "site"];

function skills() {
  return fs
    .readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entrada) => entrada.isDirectory())
    .map((entrada) => entrada.name);
}

test("nenhuma skill mantém um portal de documentação próprio", () => {
  const encontrados = [];

  for (const nome of skills()) {
    for (const proibido of PORTAL_PROIBIDO) {
      const alvo = path.join(SKILLS_DIR, nome, proibido);
      if (fs.existsSync(alvo)) encontrados.push(`skills/${nome}/${proibido}`);
    }
  }

  assert.deepEqual(
    encontrados,
    [],
    "Documentação de site dentro da skill viaja na distribuição e vira uma segunda cópia no " +
      "consumidor — cópia que ninguém lê lá e que desatualiza sem alertar.\n" +
      "Mova as páginas para docs/skills/<nome>/ e registre no nav do mkdocs.yml da raiz.\n" +
      encontrados.map((item) => `  - ${item}`).join("\n"),
  );
});

test("toda skill do catálogo tem documentação em docs/skills/<nome>/", () => {
  const catalogo = JSON.parse(fs.readFileSync(path.join(REPOSITORY_ROOT, "catalog.json"), "utf8"));
  const semDocumentacao = [];

  for (const nome of Object.keys(catalogo.skills ?? {})) {
    const indice = path.join(DOCS_SKILLS_DIR, nome, "index.md");
    if (!fs.existsSync(indice)) semDocumentacao.push(`docs/skills/${nome}/index.md`);
  }

  assert.deepEqual(semDocumentacao, [], `Faltando página inicial:\n${semDocumentacao.join("\n")}`);
});

test("o mkdocs da raiz não depende mais do include por skill", () => {
  const mkdocs = fs.readFileSync(MKDOCS_PATH, "utf8");

  assert.ok(
    !mkdocs.includes("!include"),
    "O nav da raiz não deve usar '!include' de mkdocs.yml por skill: as páginas agora são " +
      "declaradas diretamente, e o include reintroduz o portal interno.",
  );

  for (const nome of skills()) {
    assert.ok(
      mkdocs.includes(`skills/${nome}/`),
      `mkdocs.yml da raiz precisa registrar as páginas de skills/${nome}/ no nav.`,
    );
  }
});
