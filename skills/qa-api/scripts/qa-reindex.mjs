#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const GRAPHIFY_NATIVE_OUT = "graphify-out";
const STATE_DIR = path.join(".agents", "state", "qa-api");
const DEFAULT_OUT = path.join(STATE_DIR, GRAPHIFY_NATIVE_OUT);
const LOCK_FILE = "backend-graph.lock.json";
const LOCK_SCHEMA_VERSION = 1;
const SCRIPT_FILE = fileURLToPath(import.meta.url);
const SCRIPT_DIR = path.dirname(SCRIPT_FILE);
const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const DEFAULT_RENAME_RETRY_DELAYS_MS = Object.freeze([20, 40, 60, 80]);
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function waitSync(milliseconds) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, milliseconds);
}

export function renameSyncWithRetry(
  source,
  destination,
  {
    fileSystem = fs,
    retryDelaysMs = DEFAULT_RENAME_RETRY_DELAYS_MS,
    sleep = waitSync,
  } = {},
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fileSystem.renameSync(source, destination);
      return;
    } catch (error) {
      if (!RETRYABLE_RENAME_CODES.has(error?.code) || attempt >= retryDelaysMs.length) throw error;
      sleep(retryDelaysMs[attempt]);
    }
  }
}

export function usage() {
  return `Uso:
  node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend
  node .agents/skills/qa-api/scripts/qa-reindex.mjs --backend ../backend --out .agents/state/qa-api/graphify-out
  node .agents/skills/qa-api/scripts/qa-reindex.mjs --check

Opções:
  --backend <pasta>  Backend Git limpo que será indexado. Obrigatório fora de --check.
  --out <pasta>      Destino canônico do índice. Único valor aceito: ${DEFAULT_OUT.replaceAll("\\", "/")}.
  --check            Valida executável, lock, grafo, hash, commit e árvore Git sem reindexar.
  --help, -h         Exibe esta ajuda.

O comando é não interativo e nunca instala dependências automaticamente.`;
}

export function parseArgs(argv) {
  const args = { backend: null, out: DEFAULT_OUT, check: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--help", "-h"].includes(arg)) args.help = true;
    else if (arg === "--check") args.check = true;
    else if (["--backend", "--out"].includes(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Informe um valor para ${arg}.`);
      args[arg.slice(2)] = value;
      index += 1;
    } else throw new Error(`Opção desconhecida: ${arg}`);
  }
  if (args.check && args.backend) throw new Error("--check não aceita --backend; ele usa o backend registrado no lock.");
  return args;
}

function toPosix(value) {
  return String(value).replaceAll("\\", "/");
}

function relativeToProject(projectRoot, target) {
  return toPosix(path.relative(projectRoot, target));
}

export function portableBackendRoot(projectRoot, backendRoot, pathApi = path) {
  const relative = pathApi.relative(pathApi.resolve(projectRoot), pathApi.resolve(backendRoot));
  if (pathApi.isAbsolute(relative)) {
    throw new Error(
      "Backend está em outro volume e não pode ser registrado por caminho relativo portátil; use um backend no mesmo volume do projeto.",
    );
  }
  return toPosix(relative || ".");
}

function resolveFromProject(projectRoot, target) {
  return path.isAbsolute(target) ? path.normalize(target) : path.resolve(projectRoot, target);
}

function isInside(parent, target, { strict = false } = {}) {
  const relative = path.relative(path.resolve(parent), path.resolve(target));
  if (strict && relative === "") return false;
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function nearestExistingPath(target) {
  let current = path.resolve(target);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`Nenhum ancestral existente para ${target}.`);
    current = parent;
  }
  return current;
}

function projectedRealPath(target) {
  const absolute = path.resolve(target);
  const existing = nearestExistingPath(absolute);
  const realExisting = fs.realpathSync.native(existing);
  return path.resolve(realExisting, path.relative(existing, absolute));
}

export function assertRealPathInside(root, target, label = "Caminho", { strict = false } = {}) {
  const realRoot = projectedRealPath(root);
  const realTarget = projectedRealPath(target);
  if (!isInside(realRoot, realTarget, { strict })) {
    throw new Error(`${label} atravessa symlink/junction ou sai do diretório permitido: ${target}.`);
  }
  return realTarget;
}

export function safeOutputDir(projectRoot, target = DEFAULT_OUT) {
  const root = path.resolve(projectRoot);
  const stateRoot = path.join(root, STATE_DIR);
  const canonicalOutput = path.join(stateRoot, GRAPHIFY_NATIVE_OUT);
  const outputDir = resolveFromProject(root, target || DEFAULT_OUT);
  if (path.resolve(outputDir) !== path.resolve(canonicalOutput)) {
    throw new Error(`Saída deve ser exatamente a subpasta canônica ${toPosix(DEFAULT_OUT)}: ${target}.`);
  }
  assertRealPathInside(root, outputDir, "Saída");
  assertRealPathInside(stateRoot, outputDir, "Saída", { strict: true });
  return outputDir;
}

function pathsOverlap(left, right) {
  return isInside(left, right) || isInside(right, left);
}

export function assertNoPathOverlap(source, target) {
  const sourceAbsolute = path.resolve(source);
  const targetAbsolute = path.resolve(target);
  if (pathsOverlap(sourceAbsolute, targetAbsolute)) {
    throw new Error(`Origem e destino de cópia se sobrepõem: ${sourceAbsolute} <-> ${targetAbsolute}.`);
  }
  const realSource = projectedRealPath(sourceAbsolute);
  const realTarget = projectedRealPath(targetAbsolute);
  if (pathsOverlap(realSource, realTarget)) {
    throw new Error(`Origem e destino de cópia se sobrepõem por symlink/junction: ${sourceAbsolute} <-> ${targetAbsolute}.`);
  }
}

function commandText(result) {
  return [String(result.stdout ?? "").trim(), String(result.stderr ?? "").trim()].filter(Boolean).join("\n");
}

export function extractVersion(output) {
  return String(output ?? "").match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/)?.[0] ?? null;
}

function runCommand(command, args, cwd) {
  return spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true });
}

function manifestCandidates(projectRoot) {
  return [
    path.resolve(projectRoot, ".agents", "skills", "graphify", "manifest.json"),
    path.resolve(projectRoot, "skills", "graphify", "manifest.json"),
    path.resolve(SCRIPT_DIR, "..", "..", "graphify", "manifest.json"),
  ];
}

function loadManifest(projectRoot) {
  const manifestPath = manifestCandidates(projectRoot).find((candidate) => fs.existsSync(candidate));
  if (!manifestPath) {
    throw new Error(
      "Skill Graphify não encontrada. Instale a skill irmã graphify em .agents/skills/graphify e rode novamente.",
    );
  }
  const manifest = readJson(manifestPath, "Manifest do Graphify");
  if (typeof manifest.command !== "string" || !manifest.command || typeof manifest.version !== "string" || !manifest.version) {
    throw new Error(`Manifest do Graphify incompleto em ${manifestPath}; command e version são obrigatórios.`);
  }
  if (manifest.commandArgs !== undefined && !Array.isArray(manifest.commandArgs)) {
    throw new Error(`Manifest do Graphify inválido em ${manifestPath}; commandArgs deve ser uma lista.`);
  }
  if ((manifest.commandArgs ?? []).some((item) => typeof item !== "string")) {
    throw new Error(`Manifest do Graphify inválido em ${manifestPath}; cada commandArg deve ser texto.`);
  }
  return { ...manifest, manifestPath };
}

function installInstructions(manifest) {
  return [manifest.install?.uv, manifest.install?.pipx, manifest.install?.pip].filter(Boolean).join("\nou\n");
}

function assertGraphifyVersion(manifest, cwd) {
  const result = runCommand(manifest.command, [...(manifest.commandArgs ?? []), "--version"], cwd);
  if (result.error || result.status !== 0) {
    const instructions = installInstructions(manifest);
    throw new Error(
      `Graphify não encontrado. Versão esperada: ${manifest.version}.` +
        (instructions ? `\nInstale explicitamente com:\n${instructions}` : ""),
    );
  }
  const raw = commandText(result);
  const actual = extractVersion(raw);
  if (actual !== manifest.version) {
    throw new Error(`Versão do Graphify incompatível. Esperada: ${manifest.version}; encontrada: ${actual ?? raw}.`);
  }
  return actual;
}

function readJson(filePath, label) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch (error) {
    throw new Error(`${label} inválido em ${filePath}: ${error.message}`);
  }
  return parsed;
}

export function validateGraphJson(filePath) {
  const graph = readJson(filePath, "graph.json");
  if (!graph || typeof graph !== "object" || Array.isArray(graph)) {
    throw new Error(`graph.json inválido em ${filePath}: a raiz deve ser um objeto.`);
  }
  if (!Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    throw new Error(`graph.json inválido em ${filePath}: nodes deve ser um array não vazio.`);
  }
  if (!graph.nodes.every((node) => node && typeof node === "object" && !Array.isArray(node))) {
    throw new Error(`graph.json inválido em ${filePath}: cada node deve ser um objeto.`);
  }
  const relations = graph.links ?? graph.edges;
  if (!Array.isArray(relations)) {
    throw new Error(`graph.json inválido em ${filePath}: links ou edges deve ser um array.`);
  }
  if (!relations.every((edge) => edge && typeof edge === "object" && !Array.isArray(edge))) {
    throw new Error(`graph.json inválido em ${filePath}: cada link/edge deve ser um objeto.`);
  }
  return graph;
}

export function sha256File(filePath) {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function copyTree(sourceDir, targetDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  for (const entry of fs.readdirSync(sourceDir, { withFileTypes: true })) {
    if ([".git", "node_modules"].includes(entry.name)) continue;
    const source = path.join(sourceDir, entry.name);
    const target = path.join(targetDir, entry.name);
    if (entry.isSymbolicLink()) throw new Error(`Cópia recusada: symlink encontrado em ${source}.`);
    if (entry.isDirectory()) copyTree(source, target);
    else if (entry.isFile()) fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
  }
}

function safeRemove(stateRoot, target) {
  if (!isInside(stateRoot, target, { strict: true })) throw new Error(`Remoção insegura recusada: ${target}.`);
  assertRealPathInside(stateRoot, target, "Remoção", { strict: true });
  fs.rmSync(target, { recursive: true, force: true });
}

export function materializeGraphOutput(sourceDir, outputDir, stateRoot) {
  const source = path.resolve(sourceDir);
  const output = path.resolve(outputDir);
  const state = path.resolve(stateRoot);
  const canonicalOutput = path.join(state, GRAPHIFY_NATIVE_OUT);
  if (output !== path.resolve(canonicalOutput)) {
    throw new Error(`Destino de índice deve ser exatamente ${toPosix(path.join(STATE_DIR, GRAPHIFY_NATIVE_OUT))}.`);
  }
  if (source === output) {
    validateGraphJson(path.join(output, "graph.json"));
    return output;
  }
  assertNoPathOverlap(source, output);
  if (!isInside(state, output, { strict: true })) throw new Error(`Destino fora do estado QA: ${output}.`);
  assertRealPathInside(state, output, "Destino", { strict: true });
  const parent = path.dirname(output);
  fs.mkdirSync(parent, { recursive: true });
  const stagingRoot = fs.mkdtempSync(path.join(parent, ".qa-reindex-staging-"));
  const payload = path.join(stagingRoot, "payload");
  const backup = path.join(stagingRoot, "previous");
  let movedPrevious = false;
  try {
    copyTree(source, payload);
    validateGraphJson(path.join(payload, "graph.json"));
    if (fs.existsSync(output)) {
      renameSyncWithRetry(output, backup);
      movedPrevious = true;
    }
    renameSyncWithRetry(payload, output);
    if (movedPrevious) safeRemove(state, backup);
    safeRemove(state, stagingRoot);
    return output;
  } catch (error) {
    if (movedPrevious && !fs.existsSync(output) && fs.existsSync(backup)) renameSyncWithRetry(backup, output);
    if (fs.existsSync(stagingRoot)) safeRemove(state, stagingRoot);
    throw error;
  }
}

function locateGraphJson(extractionRoot) {
  const candidate = path.join(extractionRoot, GRAPHIFY_NATIVE_OUT, "graph.json");
  return fs.existsSync(candidate) ? candidate : null;
}

function pathEntryExists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return false;
    throw error;
  }
}

function generateVisualGraph({ projectRoot, manifest, outputDir, graphJson }) {
  if (path.basename(outputDir) !== GRAPHIFY_NATIVE_OUT) {
    console.warn(`Mapa graph.html não gerado: --out deve terminar em ${GRAPHIFY_NATIVE_OUT}.`);
    return null;
  }
  const clusterBase = path.dirname(outputDir);
  const result = runCommand(
    manifest.command,
    [
      ...(manifest.commandArgs ?? []),
      "cluster-only",
      relativeToProject(projectRoot, clusterBase),
      "--graph",
      relativeToProject(projectRoot, graphJson),
      "--no-label",
    ],
    projectRoot,
  );
  const htmlPath = path.join(outputDir, "graph.html");
  if (result.error || result.status !== 0 || !fs.existsSync(htmlPath)) {
    console.warn("Mapa graph.html não foi gerado; graph.json continua válido para o agente.");
    const details = commandText(result);
    if (details) console.warn(details);
    return null;
  }
  return htmlPath;
}

function graphPathFromLock(projectRoot, lock) {
  if (typeof lock.graphJson !== "string" || !lock.graphJson.trim()) {
    throw new Error("Lock inválido: graphJson ausente.");
  }
  return resolveFromProject(projectRoot, lock.graphJson);
}

export function resolveBackendRootFromLock(projectRoot, lock) {
  const relativeValue = typeof lock.backendRoot === "string" && lock.backendRoot.trim() ? lock.backendRoot : null;
  const absoluteValue =
    typeof lock.backendRootAbsolute === "string" && lock.backendRootAbsolute.trim() ? lock.backendRootAbsolute : null;
  if (!relativeValue && !absoluteValue) throw new Error("Lock inválido: backendRoot ausente.");
  const fromRelative = relativeValue ? resolveFromProject(projectRoot, relativeValue) : null;
  if (absoluteValue && !path.isAbsolute(absoluteValue)) {
    throw new Error("Lock inválido: backendRootAbsolute deve ser absoluto.");
  }
  const fromAbsolute = absoluteValue ? path.normalize(absoluteValue) : null;
  if (fromRelative && fromAbsolute && projectedRealPath(fromRelative) !== projectedRealPath(fromAbsolute)) {
    throw new Error("Lock inválido: backendRoot e backendRootAbsolute apontam para locais diferentes.");
  }
  const backendRoot = fromRelative ?? fromAbsolute;
  if (path.parse(backendRoot).root === path.resolve(backendRoot)) {
    throw new Error("Lock inválido: backendRoot não pode ser a raiz do sistema de arquivos.");
  }
  return { backendRoot, legacyAbsolute: Boolean(absoluteValue || (relativeValue && path.isAbsolute(relativeValue))) };
}

function gitState(backendRoot) {
  const rootResult = runCommand("git", ["rev-parse", "--show-toplevel"], backendRoot);
  const commitResult = runCommand("git", ["rev-parse", "HEAD"], backendRoot);
  if (
    rootResult.error ||
    rootResult.status !== 0 ||
    commitResult.error ||
    commitResult.status !== 0
  ) {
    throw new Error("Backend deve ser um repositório Git com pelo menos um commit.");
  }
  const gitRoot = String(rootResult.stdout ?? "").trim();
  const statusResult = runCommand(
    "git",
    [
      "status",
      "--porcelain",
      "--untracked-files=all",
      "--",
      ".",
      ":(glob,exclude)**/.agents/state/qa-api/**",
    ],
    gitRoot,
  );
  if (statusResult.error || statusResult.status !== 0) {
    throw new Error(`Não foi possível verificar a árvore Git do backend.\n${commandText(statusResult)}`.trim());
  }
  const dirty = String(statusResult.stdout ?? "").trim();
  if (dirty) throw new Error(`Backend possui alterações não commitadas; limpe a árvore antes de reindexar/verificar.\n${dirty}`);
  return {
    root: gitRoot,
    commit: String(commitResult.stdout ?? "").trim(),
  };
}

function validateLock(lock, manifest) {
  if (!lock || typeof lock !== "object" || Array.isArray(lock)) throw new Error("Lock inválido: raiz deve ser objeto.");
  if (lock.schemaVersion !== LOCK_SCHEMA_VERSION) {
    throw new Error(`Lock incompatível: schemaVersion deve ser ${LOCK_SCHEMA_VERSION}. Rode qa-reindex.`);
  }
  if (lock.graphifyVersion !== manifest.version || lock.graphifyExpectedVersion !== manifest.version) {
    throw new Error(`Lock incompatível com Graphify ${manifest.version}. Rode qa-reindex.`);
  }
  if (!/^[0-9a-f]{64}$/i.test(String(lock.graphSha256 ?? ""))) {
    throw new Error("Lock inválido: graphSha256 ausente ou inválido. Rode qa-reindex.");
  }
  if (!/^[0-9a-f]{40,64}$/i.test(String(lock.backendCommit ?? ""))) {
    throw new Error("Lock inválido: backendCommit ausente ou inválido. Rode qa-reindex.");
  }
}

// Delegamos ao Git em vez de interpretar o .gitignore: negação, arquivo aninhado
// e configuração global são casos que uma leitura ingênua do arquivo erraria.
// Rastreado já conta como não ignorado — o Git continua versionando arquivo que
// entrou no índice antes da regra existir.
export function caminhoIgnoradoPeloGit(projectRoot, caminhoRelativo) {
  const alvo = toPosix(caminhoRelativo);
  const tracked = runCommand("git", ["ls-files", "--", alvo], projectRoot);
  if (tracked.error || tracked.status !== 0 || String(tracked.stdout ?? "").trim()) return false;
  // Sonda: check-ignore precisa de um caminho de arquivo, e a pasta pode ainda
  // não existir na primeira execução.
  const probe = `${alvo}/.qa-state-policy-probe`;
  const ignored = runCommand("git", ["check-ignore", "-q", "--no-index", "--", probe], projectRoot);
  return !ignored.error && ignored.status === 0;
}

export function stateIsIgnored(projectRoot) {
  return caminhoIgnoradoPeloGit(projectRoot, STATE_DIR);
}

function hasGitMarker(start) {
  let current = path.resolve(start);
  while (true) {
    if (pathEntryExists(path.join(current, ".git"))) return true;
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

export function assertStateStoragePolicy(projectRoot) {
  const result = runCommand("git", ["rev-parse", "--is-inside-work-tree"], projectRoot);
  const isGit = !result.error && result.status === 0 && String(result.stdout ?? "").trim() === "true";
  if (!isGit) {
    if (hasGitMarker(projectRoot)) {
      throw new Error("Não foi possível verificar a política Git do estado local; corrija o repositório antes de reindexar.");
    }
    return { git: false, ignored: null };
  }
  if (!stateIsIgnored(projectRoot)) {
    throw new Error(
      `${toPosix(STATE_DIR)}/ não está ignorado pelo Git. Adicione-o ao .gitignore antes de gerar estado local.`,
    );
  }
  return { git: true, ignored: true };
}

export function checkIndex(projectRoot) {
  const root = path.resolve(projectRoot);
  assertStateStoragePolicy(root);
  const manifest = loadManifest(root);
  const graphifyVersion = assertGraphifyVersion(manifest, root);
  const stateRoot = path.join(root, STATE_DIR);
  const lockPath = path.join(stateRoot, LOCK_FILE);
  if (!fs.existsSync(lockPath)) throw new Error(`Lock não encontrado: ${relativeToProject(root, lockPath)}. Rode qa-reindex.`);
  assertRealPathInside(root, lockPath, "Lock");
  const lock = readJson(lockPath, "Lock do grafo");
  validateLock(lock, manifest);
  const graphJson = graphPathFromLock(root, lock);
  if (!isInside(stateRoot, graphJson, { strict: true })) {
    throw new Error(`Lock inválido: graphJson deve ficar dentro de ${toPosix(STATE_DIR)}.`);
  }
  assertRealPathInside(stateRoot, graphJson, "Grafo", { strict: true });
  if (!fs.existsSync(graphJson) || !fs.statSync(graphJson).isFile()) {
    throw new Error(`Grafo não encontrado: ${relativeToProject(root, graphJson)}. Rode qa-reindex.`);
  }
  validateGraphJson(graphJson);
  const actualHash = sha256File(graphJson);
  if (actualHash !== lock.graphSha256) throw new Error("Hash do graph.json diverge do lock. Rode qa-reindex.");
  const { backendRoot, legacyAbsolute } = resolveBackendRootFromLock(root, lock);
  if (!fs.existsSync(backendRoot) || !fs.statSync(backendRoot).isDirectory()) {
    throw new Error("Backend registrado no lock não existe. Rode qa-reindex com --backend.");
  }
  const git = gitState(backendRoot);
  if (lock.backendCommit !== git.commit) {
    throw new Error("Grafo desatualizado em relação ao commit atual do backend. Rode qa-reindex.");
  }
  if (legacyAbsolute) console.warn("Aviso: lock legado contém caminho absoluto; rode qa-reindex para migrá-lo.");
  return {
    graphJson: relativeToProject(root, graphJson),
    lock: relativeToProject(root, lockPath),
    backendRoot: relativeToProject(root, backendRoot),
    backendCommit: git.commit,
    graphifyVersion,
  };
}

export function writeJsonAtomically(filePath, value, stateRoot, fileSystem = fs) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporary = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.tmp`);
  const previous = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${process.pid}.previous`);
  if (!isInside(stateRoot, temporary, { strict: true })) throw new Error(`Arquivo temporário fora do estado QA: ${temporary}.`);
  let movedPrevious = false;
  try {
    fileSystem.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    if (fileSystem.existsSync(filePath)) {
      renameSyncWithRetry(filePath, previous, { fileSystem });
      movedPrevious = true;
    }
    renameSyncWithRetry(temporary, filePath, { fileSystem });
    if (movedPrevious) {
      try {
        fileSystem.rmSync(previous, { force: true });
      } catch (cleanupError) {
        throw new Error(`Lock atualizado, mas o backup não pôde ser removido e foi preservado em ${previous}: ${cleanupError.message}`);
      }
    }
  } catch (error) {
    if (movedPrevious && !fileSystem.existsSync(filePath) && fileSystem.existsSync(previous)) {
      try {
        renameSyncWithRetry(previous, filePath, { fileSystem });
      } catch (restoreError) {
        throw new Error(
          `Falha ao atualizar o lock e ao restaurar o original. Backup preservado em ${previous}. ` +
            `Erro original: ${error.message}. Erro de restauração: ${restoreError.message}`,
        );
      }
    }
    throw error;
  } finally {
    if (fileSystem.existsSync(temporary)) fileSystem.rmSync(temporary, { force: true });
  }
}

export function reindex(projectRoot, args) {
  const root = path.resolve(projectRoot);
  if (!args.backend) throw new Error("Informe --backend <pasta> para evitar descoberta ambígua do código real.");
  assertStateStoragePolicy(root);
  const backendRoot = resolveFromProject(root, args.backend);
  if (!fs.existsSync(backendRoot) || !fs.statSync(backendRoot).isDirectory()) {
    throw new Error(`Backend não encontrado: ${args.backend}.`);
  }
  if (path.parse(backendRoot).root === path.resolve(backendRoot)) {
    throw new Error("Backend não pode ser a raiz do sistema de arquivos.");
  }
  const backendRelative = portableBackendRoot(root, backendRoot);
  const gitBefore = gitState(backendRoot);
  const outputDir = safeOutputDir(root, args.out);
  const stateRoot = path.join(root, STATE_DIR);
  const manifest = loadManifest(root);
  const graphifyVersion = assertGraphifyVersion(manifest, root);
  // Segunda camada de protecao. Nao cobre o mesmo que --code-only: Dockerfile,
  // .gitlab-ci.yml e TODAS_VIEWS classificam como CODIGO no Graphify, entao a flag nao os
  // remove e a exclusao explicita continua necessaria. Os formatos de documento aqui sao
  // redundantes com --code-only de proposito: lista de glob erra por digitacao em silencio
  // (o Graphify aceita flag e padrao desconhecidos sem reclamar), a flag afirmativa nao.
  const exclusions = [
    "**/*.md", "**/*.txt", "**/*.pdf", "**/*.docx", "**/*.xlsx", "**/*.gdoc", "**/*.gsheet", "**/*.gslides",
    ".gitlab-ci.yml", "README.md", ".gitlab/merge_request_templates/*.md", "Dockerfile", "**/TODAS_VIEWS",
  ];
  fs.mkdirSync(stateRoot, { recursive: true });
  assertRealPathInside(root, stateRoot, "Estado QA");
  const extractionRoot = fs.mkdtempSync(path.join(stateRoot, ".qa-reindex-extract-"));
  // --code-only e o que torna "sem custo de tokens" uma garantia em vez de acidente.
  // Sem ele, `extract` faz AST + extracao SEMANTICA POR LLM: um unico arquivo fora da lista
  // de exclusoes (.adoc, .rst, .html, .png, .svg, .ipynb) faz o run exigir chave de API —
  // e, quando a chave existe no ambiente, roda a extracao paga sobre o backend inteiro sem
  // avisar. A flag mantem SQL e demais linguagens: migracao classifica como codigo.
  const graphifyArgs = [
    ...(manifest.commandArgs ?? []),
    "extract",
    ".",
    "--code-only",
    "--out",
    extractionRoot,
    ...exclusions.flatMap((pattern) => ["--exclude", pattern]),
  ];
  let graphHtml = null;
  try {
    const result = runCommand(manifest.command, graphifyArgs, backendRoot);
    if (result.error || result.status !== 0) {
      throw new Error(`Graphify falhou com status ${result.status ?? "desconhecido"}.\n${commandText(result)}`.trim());
    }
    const sourceGraphJson = locateGraphJson(extractionRoot);
    if (!sourceGraphJson) throw new Error("Graphify concluiu, mas graph.json não foi encontrado em graphify-out/.");
    assertRealPathInside(stateRoot, sourceGraphJson, "Grafo de origem", { strict: true });
    validateGraphJson(sourceGraphJson);
    const gitAfterExtraction = gitState(backendRoot);
    if (gitAfterExtraction.commit !== gitBefore.commit) {
      throw new Error("O commit do backend mudou durante a extração; o estado canônico não foi substituído.");
    }
    materializeGraphOutput(path.dirname(sourceGraphJson), outputDir, stateRoot);
    const graphJson = path.join(outputDir, "graph.json");
    validateGraphJson(graphJson);
    graphHtml = generateVisualGraph({ projectRoot: root, manifest, outputDir, graphJson });
  } finally {
    if (pathEntryExists(extractionRoot)) safeRemove(stateRoot, extractionRoot);
  }
  const graphJson = path.join(outputDir, "graph.json");
  validateGraphJson(graphJson);
  const gitAfter = gitState(backendRoot);
  if (gitAfter.commit !== gitBefore.commit) throw new Error("O commit do backend mudou durante a indexação; rode novamente.");
  const lockDir = path.join(root, STATE_DIR);
  fs.mkdirSync(lockDir, { recursive: true });
  assertRealPathInside(root, lockDir, "Estado QA");
  const lockPath = path.join(lockDir, LOCK_FILE);
  const lock = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    generatedAt: new Date().toISOString(),
    backendRoot: backendRelative,
    backendCommit: gitAfter.commit,
    graphifyVersion,
    graphifyExpectedVersion: manifest.version,
    graphJson: relativeToProject(root, graphJson),
    graphSha256: sha256File(graphJson),
    graphReport: fs.existsSync(path.join(outputDir, "GRAPH_REPORT.md"))
      ? relativeToProject(root, path.join(outputDir, "GRAPH_REPORT.md"))
      : null,
    graphHtml: graphHtml ? relativeToProject(root, graphHtml) : null,
    sourceGraphJson: { base: "stateRoot", path: toPosix(path.relative(stateRoot, graphJson)) },
    tool: "qa-api/scripts/qa-reindex.mjs",
  };
  writeJsonAtomically(lockPath, lock, stateRoot);
  return { graphJson: lock.graphJson, graphHtml: lock.graphHtml, lock: relativeToProject(root, lockPath) };
}

export async function run(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv);
  const stdout = options.stdout ?? console.log;
  if (args.help) {
    stdout(usage());
    return 0;
  }
  const projectRoot = path.resolve(options.cwd ?? process.cwd());
  if (args.check) {
    const result = checkIndex(projectRoot);
    stdout("Grafo e lock OK.");
    stdout(`Grafo: ${result.graphJson}`);
  } else {
    const result = reindex(projectRoot, args);
    stdout("Reindex QA API concluído.");
    stdout(`Grafo: ${result.graphJson}`);
    if (result.graphHtml) stdout(`Mapa visual: ${result.graphHtml}`);
    stdout(`Lock: ${result.lock}`);
  }
  return 0;
}

// Nome estável para shims mantidos temporariamente em tools/.
export const main = run;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_FILE;
if (isMain) {
  run().catch((error) => {
    console.error(`Erro no qa-reindex: ${error.message}`);
    process.exitCode = 1;
  });
}
