import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertNoPathOverlap,
  assertStateStoragePolicy,
  materializeGraphOutput,
  portableBackendRoot,
  renameSyncWithRetry,
  safeOutputDir,
  sha256File,
  validateGraphJson,
  writeJsonAtomically,
} from "../../../skills/qa-api/scripts/qa-reindex.mjs";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPOSITORY_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const REINDEX_CLI = path.join(REPOSITORY_ROOT, "skills", "qa-api", "scripts", "qa-reindex.mjs");
const REINDEX_SHIM = path.join(REPOSITORY_ROOT, "skills", "qa-api", "tools", "qa-reindex.mjs");

async function writeFile(root, relativePath, content) {
  const target = path.join(root, relativePath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content, "utf8");
  return target;
}

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, `${args.join(" ")}\n${result.stdout}\n${result.stderr}`);
  return String(result.stdout || "").trim();
}

async function initializeGit(root, files) {
  await fs.mkdir(root, { recursive: true });
  for (const [name, content] of Object.entries(files)) await writeFile(root, name, content);
  git(root, ["init", "--quiet"]);
  git(root, ["config", "user.email", "qa-api@example.test"]);
  git(root, ["config", "user.name", "QA API Tests"]);
  git(root, ["add", "."]);
  git(root, ["commit", "--quiet", "-m", "fixture"]);
}

async function createFakeGraphify(binDir) {
  const implementation = `#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
const args = process.argv.slice(2);
if (args[0] === "--version") {
  console.log("graphify 0.9.8");
} else if (args[0] === "extract") {
  // Captura opcional dos argumentos recebidos: deixa o teste verificar o COMANDO REAL que o
  // reindex monta, em vez de procurar a flag no texto do fonte.
  if (process.env.QA_TEST_GRAPHIFY_ARGS_FILE) {
    fs.writeFileSync(process.env.QA_TEST_GRAPHIFY_ARGS_FILE, JSON.stringify(args), "utf8");
  }
  const outIndex = args.indexOf("--out");
  if (outIndex === -1 || !args[outIndex + 1]) {
    console.error("fake graphify requires --out");
    process.exit(8);
  }
  const out = path.join(path.resolve(args[outIndex + 1]), "graphify-out");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "graph.json"), JSON.stringify({ directed: true, multigraph: false, nodes: [{ id: "app.js" }], links: [] }, null, 2) + "\\n");
  fs.writeFileSync(path.join(out, "GRAPH_REPORT.md"), "# Graph\\n");
  if (process.env.QA_TEST_GRAPHIFY_FAIL_AFTER_OUTPUT === "1" || fs.existsSync(new URL("./fail-after-output", import.meta.url))) {
    console.error("forced failure after native output");
    process.exitCode = 9;
  }
} else if (args[0] === "cluster-only") {
  const out = path.resolve(process.cwd(), args[1], "graphify-out");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "graph.html"), "<!doctype html><title>Graph</title>\\n");
} else {
  console.error("unsupported fake graphify command", args.join(" "));
  process.exitCode = 2;
}
`;
  await fs.mkdir(binDir, { recursive: true });
  const modulePath = await writeFile(binDir, "graphify.mjs", implementation);
  const posixPath = await writeFile(binDir, "graphify", implementation);
  await fs.chmod(posixPath, 0o755);
  await writeFile(binDir, "graphify.cmd", `@echo off\r\n"${process.execPath}" "%~dp0graphify.mjs" %*\r\n`);
  return modulePath;
}

async function createFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-reindex-"));
  const project = path.join(root, "project");
  const backend = path.join(root, "backend");
  const notGit = path.join(root, "not-git");
  const bin = path.join(root, "bin");
  const fakeModule = await createFakeGraphify(bin);
  await initializeGit(project, {
    ".gitignore": ".agents/state/qa-api/\n",
    "skills/graphify/manifest.json": `${JSON.stringify({
      command: process.execPath,
      commandArgs: [fakeModule],
      version: "0.9.8",
    }, null, 2)}\n`,
  });
  await initializeGit(backend, { "app.js": "export const ok = true;\n" });
  await fs.mkdir(notGit, { recursive: true });
  return {
    root,
    project,
    backend,
    notGit,
    bin,
    env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH || ""}` },
  };
}

function cli(fixture, args, { shim = false, env = {} } = {}) {
  return spawnSync(process.execPath, [shim ? REINDEX_SHIM : REINDEX_CLI, ...args], {
    cwd: fixture.project,
    env: { ...fixture.env, ...env },
    encoding: "utf8",
    windowsHide: true,
  });
}

test("qa-reindex restringe saída ao estado canônico e recusa sobreposição", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-reindex-paths-"));
  try {
    const canonical = path.join(root, ".agents", "state", "qa-api", "graphify-out");
    assert.deepEqual(assertStateStoragePolicy(root), { git: false, ignored: null });
    assert.equal(safeOutputDir(root, ".agents/state/qa-api/graphify-out"), canonical);
    assert.equal(portableBackendRoot("C:\\empresa\\skill", "C:\\empresa\\backend", path.win32), "../backend");
    assert.throws(
      () => portableBackendRoot("C:\\empresa\\skill", "D:\\backend", path.win32),
      /outro volume|caminho relativo portátil/,
    );
    for (const unsafe of [
      ".",
      ".agents",
      ".agents/state/qa-api",
      ".agents/state/qa-api/reports/indice",
      ".agents/state/qa-api/outro-indice",
      "../outside",
    ])
      assert.throws(() => safeOutputDir(root, unsafe), /subpasta/);

    const source = path.join(root, "source");
    await fs.mkdir(path.join(source, "nested"), { recursive: true });
    assert.throws(() => assertNoPathOverlap(source, path.join(source, "nested")), /sobrepõem/);
    assert.throws(() => assertNoPathOverlap(path.join(source, "nested"), source), /sobrepõem/);

    const state = path.join(root, ".agents", "state", "qa-api");
    const destination = path.join(state, "graphify-out");
    await writeFile(root, ".agents/state/qa-api/graphify-out/graph.json", '{"nodes":[{"id":"old"}],"links":[]}\n');
    const invalidSource = path.join(root, "invalid-source");
    await writeFile(invalidSource, "graph.json", "{}\n");
    assert.throws(() => materializeGraphOutput(invalidSource, destination, state), /nodes/);
    assert.throws(
      () => materializeGraphOutput(source, path.join(state, "reports", "indice"), state),
      /exatamente.*graphify-out/,
    );
    assert.equal(JSON.parse(await fs.readFile(path.join(destination, "graph.json"), "utf8")).nodes[0].id, "old");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("lock atômico preserva backup quando a restauração falha", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "qa-reindex-lock-"));
  const state = path.join(root, ".agents", "state", "qa-api");
  const lockPath = await writeFile(root, ".agents/state/qa-api/backend-graph.lock.json", '{"old":true}\n');
  let renames = 0;
  const injected = {
    existsSync: (...args) => fsSync.existsSync(...args),
    writeFileSync: (...args) => fsSync.writeFileSync(...args),
    rmSync: (...args) => fsSync.rmSync(...args),
    renameSync: (source, target) => {
      renames += 1;
      if (renames >= 2) throw new Error(`rename bloqueado ${source} -> ${target}`);
      return fsSync.renameSync(source, target);
    },
  };
  try {
    assert.throws(
      () => writeJsonAtomically(lockPath, { next: true }, state, injected),
      /Backup preservado em/,
    );
    await assert.rejects(fs.access(lockPath));
    const backups = (await fs.readdir(state)).filter((name) => name.endsWith(".previous"));
    assert.equal(backups.length, 1);
    assert.equal(await fs.readFile(path.join(state, backups[0]), "utf8"), '{"old":true}\n');
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("renames atômicos repetem somente falhas transitórias e de forma limitada", () => {
  let transientAttempts = 0;
  const waits = [];
  renameSyncWithRetry("source", "destination", {
    fileSystem: {
      renameSync: () => {
        transientAttempts += 1;
        if (transientAttempts < 3) {
          throw Object.assign(new Error("arquivo temporariamente ocupado"), { code: "EPERM" });
        }
      },
    },
    retryDelaysMs: [20, 40, 60, 80],
    sleep: (milliseconds) => waits.push(milliseconds),
  });
  assert.equal(transientAttempts, 3);
  assert.deepEqual(waits, [20, 40]);

  let permanentAttempts = 0;
  assert.throws(
    () =>
      renameSyncWithRetry("source", "destination", {
        fileSystem: {
          renameSync: () => {
            permanentAttempts += 1;
            throw Object.assign(new Error("destino inválido"), { code: "ENOENT" });
          },
        },
        sleep: () => assert.fail("erro permanente não deve aguardar retry"),
      }),
    /destino inválido/,
  );
  assert.equal(permanentAttempts, 1);
});

test("qa-reindex gera lock portátil e --check falha fechado para corrupção, drift e Git sujo", async () => {
  const fixture = await createFixture();
  try {
    for (const unsafe of [
      ".",
      ".agents/state/qa-api",
      ".agents/state/qa-api/reports/indice",
      ".agents/state/qa-api/outro-indice",
      "../outside",
    ]) {
      const rejected = cli(fixture, ["--backend", "../backend", "--out", unsafe]);
      assert.equal(rejected.status, 1, `${unsafe}: ${rejected.stdout}\n${rejected.stderr}`);
      assert.match(rejected.stderr, /subpasta/);
    }
    const notGit = cli(fixture, ["--backend", "../not-git"]);
    assert.equal(notGit.status, 1);
    assert.match(notGit.stderr, /repositório Git/);

    await writeFile(fixture.bin, "fail-after-output", "1\n");
    const partialFailure = cli(fixture, ["--backend", "../backend"]);
    assert.equal(partialFailure.status, 1);
    assert.match(partialFailure.stderr, /Graphify falhou|forced failure/);
    await assert.rejects(fs.access(path.join(fixture.backend, "graphify-out")));
    assert.equal(git(fixture.backend, ["status", "--porcelain", "--untracked-files=all"]), "");
    const stateEntriesAfterFailure = await fs.readdir(path.join(fixture.project, ".agents", "state", "qa-api"));
    assert.equal(stateEntriesAfterFailure.some((name) => name.startsWith(".qa-reindex-extract-")), false);
    await fs.rm(path.join(fixture.bin, "fail-after-output"));

    const generated = cli(fixture, ["--backend", "../backend"]);
    assert.equal(generated.status, 0, `${generated.stdout}\n${generated.stderr}`);
    await assert.rejects(fs.access(path.join(fixture.backend, "graphify-out")));
    assert.equal(git(fixture.backend, ["status", "--porcelain", "--untracked-files=all"]), "");
    const lockPath = path.join(fixture.project, ".agents", "state", "qa-api", "backend-graph.lock.json");
    const graphPath = path.join(fixture.project, ".agents", "state", "qa-api", "graphify-out", "graph.json");
    const originalGraph = await fs.readFile(graphPath, "utf8");
    const originalLock = JSON.parse(await fs.readFile(lockPath, "utf8"));
    assert.equal(originalLock.schemaVersion, 1);
    assert.equal(Object.hasOwn(originalLock, "backendRootAbsolute"), false);
    assert.equal(path.isAbsolute(originalLock.backendRoot), false);
    assert.equal(path.isAbsolute(originalLock.graphJson), false);
    assert.deepEqual(originalLock.sourceGraphJson, { base: "stateRoot", path: "graphify-out/graph.json" });
    assert.equal(originalLock.graphSha256, sha256File(graphPath));
    validateGraphJson(graphPath);

    const checked = cli(fixture, ["--check"]);
    assert.equal(checked.status, 0, `${checked.stdout}\n${checked.stderr}`);
    assert.match(checked.stdout, /Grafo e lock OK/);

    const legacyLock = { ...originalLock, backendRootAbsolute: fixture.backend };
    delete legacyLock.backendRoot;
    await fs.writeFile(lockPath, `${JSON.stringify(legacyLock, null, 2)}\n`, "utf8");
    const migratedLegacy = cli(fixture, ["--check"]);
    assert.equal(migratedLegacy.status, 0, `${migratedLegacy.stdout}\n${migratedLegacy.stderr}`);
    assert.match(migratedLegacy.stderr, /lock legado contém caminho absoluto/);
    await fs.writeFile(lockPath, `${JSON.stringify(originalLock, null, 2)}\n`, "utf8");

    await fs.writeFile(graphPath, "{}\n", "utf8");
    const corruptGraph = cli(fixture, ["--check"]);
    assert.equal(corruptGraph.status, 1);
    assert.match(corruptGraph.stderr, /graph\.json inválido|nodes/);
    await fs.writeFile(graphPath, originalGraph, "utf8");

    await fs.writeFile(graphPath, '{"nodes":[{"id":"changed"}],"links":[]}\n', "utf8");
    const hashDrift = cli(fixture, ["--check"]);
    assert.equal(hashDrift.status, 1);
    assert.match(hashDrift.stderr, /Hash do graph\.json/);
    await fs.writeFile(graphPath, originalGraph, "utf8");

    await fs.writeFile(lockPath, `${JSON.stringify({ ...originalLock, schemaVersion: 999 }, null, 2)}\n`, "utf8");
    const badSchema = cli(fixture, ["--check"]);
    assert.equal(badSchema.status, 1);
    assert.match(badSchema.stderr, /schemaVersion/);

    await fs.writeFile(lockPath, `${JSON.stringify({ ...originalLock, graphifyVersion: "0.0.1" }, null, 2)}\n`, "utf8");
    const badVersion = cli(fixture, ["--check"]);
    assert.equal(badVersion.status, 1);
    assert.match(badVersion.stderr, /incompatível com Graphify/);

    await fs.writeFile(lockPath, `${JSON.stringify(originalLock, null, 2)}\n`, "utf8");
    await fs.writeFile(path.join(fixture.backend, "app.js"), "export const ok = 2;\n", "utf8");
    git(fixture.backend, ["add", "app.js"]);
    git(fixture.backend, ["commit", "--quiet", "-m", "change"]);
    const stale = cli(fixture, ["--check"]);
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /desatualizado/);

    const currentCommit = git(fixture.backend, ["rev-parse", "HEAD"]);
    await fs.writeFile(lockPath, `${JSON.stringify({ ...originalLock, backendCommit: currentCommit }, null, 2)}\n`, "utf8");
    await fs.writeFile(path.join(fixture.backend, "dirty.js"), "dirty\n", "utf8");
    const dirty = cli(fixture, ["--check"]);
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /não commitadas/);
    await fs.rm(path.join(fixture.backend, "dirty.js"));

    await fs.writeFile(
      lockPath,
      `${JSON.stringify({ ...originalLock, backendRoot: "../not-git", backendCommit: "a".repeat(40) }, null, 2)}\n`,
      "utf8",
    );
    const nonGitLock = cli(fixture, ["--check"]);
    assert.equal(nonGitLock.status, 1);
    assert.match(nonGitLock.stderr, /repositório Git/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-reindex usa --out isolado e preserva graphify-out preexistente ou rastreado", async () => {
  const fixture = await createFixture();
  try {
    await fs.appendFile(path.join(fixture.backend, ".git", "info", "exclude"), "graphify-out/\n", "utf8");
    const userFile = await writeFile(fixture.backend, "graphify-out/user.txt", "conteúdo do usuário\n");
    const preexisting = cli(fixture, ["--backend", "../backend"]);
    assert.equal(preexisting.status, 0, `${preexisting.stdout}\n${preexisting.stderr}`);
    assert.equal(await fs.readFile(userFile, "utf8"), "conteúdo do usuário\n");

    await fs.rm(path.join(fixture.backend, "graphify-out"), { recursive: true, force: true });
    await fs.writeFile(path.join(fixture.backend, ".git", "info", "exclude"), "", "utf8");
    const trackedFile = await writeFile(fixture.backend, "graphify-out/tracked.txt", "material rastreado\n");
    git(fixture.backend, ["add", "graphify-out/tracked.txt"]);
    git(fixture.backend, ["commit", "--quiet", "-m", "tracked graphify output"]);
    const tracked = cli(fixture, ["--backend", "../backend"]);
    assert.equal(tracked.status, 0, `${tracked.stdout}\n${tracked.stderr}`);
    assert.equal(await fs.readFile(trackedFile, "utf8"), "material rastreado\n");
    assert.equal(git(fixture.backend, ["status", "--porcelain", "--untracked-files=all"]), "");
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-reindex extrai com --code-only e mantém as exclusões como segunda camada", async () => {
  const fixture = await createFixture();
  const capturado = path.join(fixture.root, "graphify-args.json");
  try {
    const resultado = cli(fixture, ["--backend", "../backend"], {
      env: { QA_TEST_GRAPHIFY_ARGS_FILE: capturado },
    });
    assert.equal(resultado.status, 0, `${resultado.stdout}\n${resultado.stderr}`);

    const args = JSON.parse(await fs.readFile(capturado, "utf8"));

    // Sem --code-only, `extract` faz extracao semantica por LLM: sem chave de API o reindex
    // morre, e COM chave (o normal num agente) roda extracao paga sobre o backend inteiro,
    // em silencio. A flag e o que transforma "sem custo de tokens" em garantia.
    assert.ok(
      args.includes("--code-only"),
      `o reindex precisa passar --code-only ao extract. Recebido: ${args.join(" ")}`,
    );

    // A flag nao substitui as exclusoes: Dockerfile, .gitlab-ci.yml e TODAS_VIEWS
    // classificam como codigo no Graphify e continuam precisando de exclusao explicita.
    for (const padrao of ["Dockerfile", ".gitlab-ci.yml", "**/TODAS_VIEWS"]) {
      assert.ok(args.includes(padrao), `exclusao "${padrao}" sumiu dos argumentos do extract`);
    }

    // Ordem importa para o CLI: o subcomando e o alvo vem antes das flags.
    assert.equal(args[args.indexOf("extract") + 1], ".", "o alvo do extract deve seguir o subcomando");
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("qa-reindex bloqueia estado local não ignorado antes de escrever", async () => {
  const fixture = await createFixture();
  try {
    await fs.writeFile(path.join(fixture.project, ".gitignore"), "# estado deliberadamente não ignorado\n", "utf8");
    git(fixture.project, ["add", ".gitignore"]);
    git(fixture.project, ["commit", "--quiet", "-m", "remove state ignore"]);
    const rejected = cli(fixture, ["--backend", "../backend"]);
    assert.equal(rejected.status, 1);
    assert.match(rejected.stderr, /não está ignorado pelo Git|\.gitignore/);
    await assert.rejects(fs.access(path.join(fixture.project, ".agents", "state", "qa-api")));
    await assert.rejects(fs.access(path.join(fixture.backend, "graphify-out")));

    await fs.writeFile(path.join(fixture.project, ".gitignore"), ".agents/state/qa-api/\n", "utf8");
    const trackedState = await writeFile(fixture.project, ".agents/state/qa-api/tracked.txt", "não apagar\n");
    git(fixture.project, ["add", ".gitignore"]);
    git(fixture.project, ["add", "-f", ".agents/state/qa-api/tracked.txt"]);
    git(fixture.project, ["commit", "--quiet", "-m", "tracked local state"]);
    const trackedRejected = cli(fixture, ["--backend", "../backend"]);
    assert.equal(trackedRejected.status, 1);
    assert.match(trackedRejected.stderr, /não está ignorado pelo Git|\.gitignore/);
    assert.equal(await fs.readFile(trackedState, "utf8"), "não apagar\n");
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});

test("shim tools preserva ajuda e propaga erro com exit code", async () => {
  const fixture = await createFixture();
  try {
    const help = cli(fixture, ["--help"], { shim: true });
    assert.equal(help.status, 0, help.stderr);
    assert.match(help.stdout, /--check/);
    const missing = cli(fixture, ["--check"], { shim: true });
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /Lock não encontrado/);
  } finally {
    await fs.rm(fixture.root, { recursive: true, force: true });
  }
});
