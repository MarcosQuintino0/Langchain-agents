import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const SKILL_DIR = path.join(REPOSITORY_ROOT, "skills", "graphify");
const MANIFEST_PATH = path.join(SKILL_DIR, "manifest.json");

// A skill guarda SKILL.md e README.md; o manual do site mora em docs/skills/graphify/.
// Os dois lugares carregam comando de instalação copiável, então os dois são vigiados.
const DIRETORIOS_VIGIADOS = [SKILL_DIR, path.join(REPOSITORY_ROOT, "docs", "skills", "graphify")];

// Qualquer comando de instalação escrito num .md — `graphifyy==0.9.8`,
// `graphifyy[mcp,sql]==0.9.26`, com ou sem aspas ao redor.
const INSTALACAO = /graphifyy(\[[^\]]*\])?\s*==\s*([0-9][^\s"'`]*)/g;

function lerManifesto() {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const extras = Object.keys(manifest.extras ?? {}).sort();
  return { versao: manifest.version, extras };
}

function markdownsDaSkill() {
  const encontrados = [];
  const visitar = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const entrada of fs.readdirSync(dir, { withFileTypes: true })) {
      const alvo = path.join(dir, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules") continue;
        visitar(alvo);
        continue;
      }
      if (entrada.name.endsWith(".md")) encontrados.push(alvo);
    }
  };
  for (const dir of DIRETORIOS_VIGIADOS) visitar(dir);
  return encontrados;
}

function ocorrencias(arquivo) {
  const conteudo = fs.readFileSync(arquivo, "utf8");
  const linhas = conteudo.split(/\r?\n/);
  const achados = [];
  linhas.forEach((linha, indice) => {
    for (const match of linha.matchAll(INSTALACAO)) {
      achados.push({
        linha: indice + 1,
        texto: match[0],
        extras: (match[1] ?? "").replace(/[[\]]/g, ""),
        versao: match[2],
      });
    }
  });
  return achados;
}

test("todo comando de instalação nos .md da skill graphify usa a versão do manifest", () => {
  const { versao } = lerManifesto();
  const divergentes = [];

  for (const arquivo of markdownsDaSkill()) {
    for (const achado of ocorrencias(arquivo)) {
      if (achado.versao === versao) continue;
      divergentes.push(`${path.relative(REPOSITORY_ROOT, arquivo)}:${achado.linha} → ${achado.texto}`);
    }
  }

  assert.deepEqual(
    divergentes,
    [],
    `Deriva de versão: o manifest trava ${versao}, mas há comando de instalação com outra versão.\n` +
      `O agente copia o comando concreto do markdown, não a instrução em prosa para ler o manifest — ` +
      `e o qa-reindex reprova com "Versão do Graphify incompatível", travando a descoberta.\n` +
      divergentes.map((item) => `  - ${item}`).join("\n"),
  );
});

test("todo comando de instalação nos .md da skill graphify declara os extras do manifest", () => {
  const { extras } = lerManifesto();
  if (extras.length === 0) return;

  const esperado = extras.join(",");
  const semExtras = [];

  for (const arquivo of markdownsDaSkill()) {
    for (const achado of ocorrencias(arquivo)) {
      const declarados = achado.extras
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean)
        .sort()
        .join(",");
      if (declarados === esperado) continue;
      semExtras.push(`${path.relative(REPOSITORY_ROOT, arquivo)}:${achado.linha} → ${achado.texto}`);
    }
  }

  assert.deepEqual(
    semExtras,
    [],
    `Comando de instalação sem os extras travados ([${esperado}]).\n` +
      `Instalar sem eles passa na checagem de versão — o --version é idêntico — e produz um grafo ` +
      `silenciosamente cego: sem "sql", migrações não viram nó, e é da migração que saem limite de ` +
      `coluna (CAT-04) e chave estrangeira (CAT-06/CAT-07).\n` +
      semExtras.map((item) => `  - ${item}`).join("\n"),
  );
});

test("o manifest expõe comandos de instalação prontos para copiar", () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  assert.ok(manifest.install, "manifest.json precisa de um bloco install");

  for (const gerenciador of ["uv", "pipx", "pip"]) {
    const comando = manifest.install[gerenciador];
    assert.equal(typeof comando, "string", `manifest.install.${gerenciador} deve existir`);
    assert.ok(
      comando.includes(`==${manifest.version}`),
      `manifest.install.${gerenciador} deve travar a versão ${manifest.version}: ${comando}`,
    );
    for (const extra of Object.keys(manifest.extras ?? {})) {
      assert.ok(
        comando.includes(extra),
        `manifest.install.${gerenciador} deve incluir o extra "${extra}": ${comando}`,
      );
    }
  }
});
