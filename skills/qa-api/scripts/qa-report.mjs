#!/usr/bin/env node

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  analyzeSuite,
  assertRealPathInside,
  redactSensitiveData,
  resolveInside,
  toPosix,
} from "./qa-core.mjs";

const SCRIPT_FILE = fileURLToPath(import.meta.url);
const TOOL_VERSION = "2.0.0";
const RETRYABLE_RENAME_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const DEFAULT_RENAME_RETRIES = 4;
const DEFAULT_RENAME_RETRY_DELAY_MS = 20;

export function usage() {
  return `Uso:
  node .agents/skills/qa-api/scripts/qa-report.mjs --api users
  node .agents/skills/qa-api/scripts/qa-report.mjs --dir cypress/e2e/apis/users
  node .agents/skills/qa-api/scripts/qa-report.mjs --api users --open

Opções:
  --api <nome>        Analisa cypress/e2e/apis/<nome>.
  --dir <pasta>       Analisa uma pasta específica de specs.
  --out <pasta>       Destino estritamente sob .agents/state/qa-api/reports/<subdir>.
  --root <pasta>      Raiz do projeto consumidor. Padrão: diretório atual.
  --catalog <arquivo> Catálogo alternativo para validação/testes.
  --open              Abre coverage.html após gerar o relatório.
  --help, -h          Exibe esta ajuda.

O relatório não altera os specs e não falha por alertas. Use qa-check como gate de CI.`;
}

export function parseArgs(argv) {
  const args = { open: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (["--help", "-h"].includes(arg)) args.help = true;
    else if (arg === "--open") args.open = true;
    else if (["--api", "--dir", "--out", "--root", "--catalog"].includes(arg)) {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) throw new Error(`Informe um valor para ${arg}.`);
      args[arg.slice(2)] = value;
      index += 1;
    } else throw new Error(`Opção desconhecida: ${arg}`);
  }
  if (args.api && args.dir) throw new Error("Use apenas uma das opções --api ou --dir.");
  return args;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderRows(rows, empty, columns) {
  if (rows.length === 0) return `<p class="empty">${escapeHtml(empty)}</p>`;
  return `<div class="table-wrap"><table><thead><tr>${columns
    .map((column) => `<th>${escapeHtml(column.label)}</th>`)
    .join("")}</tr></thead><tbody>${rows
    .map(
      (row) =>
        `<tr>${columns.map((column) => `<td>${column.render ? column.render(row) : escapeHtml(row[column.key])}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
}

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function assertNoSymlinkSegments(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  let current = path.resolve(root);
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) {
        throw new Error(`Pasta de saída atravessa symlink/junction não permitido: ${current}`);
      }
    } catch (error) {
      if (error?.code === "ENOENT") continue;
      throw error;
    }
  }
}

async function resolveReportOutput(projectRoot, requestedOutput, api) {
  const reportsRoot = path.resolve(projectRoot, ".agents", "state", "qa-api", "reports");
  const outputDir = resolveInside(
    projectRoot,
    requestedOutput ?? path.join(".agents", "state", "qa-api", "reports", api),
    "Pasta de saída",
  );
  const relative = path.relative(reportsRoot, outputDir);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Pasta de saída deve ser um subdiretório de .agents/state/qa-api/reports.");
  }
  await assertRealPathInside(projectRoot, outputDir, "Pasta de saída");
  await assertNoSymlinkSegments(projectRoot, outputDir);
  return { reportsRoot, outputDir };
}

async function writeDurable(filePath, content) {
  const handle = await fs.open(filePath, "wx");
  try {
    await handle.writeFile(content, "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function renameWithRetry(
  source,
  destination,
  {
    fileSystem = fs,
    maxRetries = DEFAULT_RENAME_RETRIES,
    retryDelayMs = DEFAULT_RENAME_RETRY_DELAY_MS,
    sleep = wait,
  } = {},
) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await fileSystem.rename(source, destination);
      return;
    } catch (error) {
      if (!RETRYABLE_RENAME_CODES.has(error?.code) || attempt >= maxRetries) throw error;
      await sleep(retryDelayMs * (attempt + 1));
    }
  }
}

export async function writeReportAtomically({
  reportsRoot,
  outputDir,
  json,
  html,
  hooks = {},
  renameOptions,
}) {
  const relative = path.relative(path.resolve(reportsRoot), path.resolve(outputDir));
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Destino atômico deve ser um subdiretório da raiz de relatórios.");
  }
  await fs.mkdir(reportsRoot, { recursive: true });
  await fs.mkdir(path.dirname(outputDir), { recursive: true });
  await assertNoSymlinkSegments(reportsRoot, outputDir);
  try {
    const destination = await fs.lstat(outputDir);
    if (!destination.isDirectory()) {
      throw new Error("Destino existente do qa-report deve ser um diretório dedicado.");
    }
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const stagingDir = await fs.mkdtemp(path.join(reportsRoot, ".qa-report-staging-"));
  const backupDir = path.join(reportsRoot, `.qa-report-backup-${randomUUID()}`);
  let hasBackup = false;
  try {
    await writeDurable(path.join(stagingDir, "coverage.json"), json);
    await writeDurable(path.join(stagingDir, "coverage.html"), html);
    await hooks.beforePublish?.();
    try {
      await renameWithRetry(outputDir, backupDir, renameOptions);
      hasBackup = true;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    try {
      await hooks.afterBackup?.();
      await renameWithRetry(stagingDir, outputDir, renameOptions);
    } catch (publishError) {
      if (hasBackup) {
        try {
          await hooks.beforeRollback?.({ backupDir, outputDir });
          await renameWithRetry(backupDir, outputDir, renameOptions);
          hasBackup = false;
        } catch (rollbackError) {
          throw new AggregateError(
            [publishError, rollbackError],
            `Falha ao publicar e restaurar o relatório anterior; cópia preservada em ${backupDir}.`,
          );
        }
      }
      throw publishError;
    }
    if (hasBackup) {
      await fs.rm(backupDir, { recursive: true, force: true });
      hasBackup = false;
    }
  } finally {
    await fs.rm(stagingDir, { recursive: true, force: true });
  }
}

function exec(command, args, cwd) {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, encoding: "utf8", windowsHide: true }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === "number" ? error.code : -1) : 0, stdout, stderr });
    });
  });
}

async function hasGitMetadata(start) {
  let current = path.resolve(start);
  while (true) {
    try {
      await fs.lstat(path.join(current, ".git"));
      return true;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    const parent = path.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

async function assertStateOutputIgnored(projectRoot, outputDir) {
  const stateRoot = path.resolve(projectRoot, ".agents", "state", "qa-api");
  if (!isInside(stateRoot, outputDir)) return;
  const repository = await exec("git", ["rev-parse", "--show-toplevel"], projectRoot);
  if (repository.code !== 0) {
    if (await hasGitMetadata(projectRoot)) {
      throw new Error("Projeto possui metadados Git, mas não foi possível validar o ignore do estado qa-api.");
    }
    return;
  }
  const repositoryRoot = await fs.realpath(path.resolve(repository.stdout.trim()));
  const projectRootReal = await fs.realpath(projectRoot);
  const stateRootRealCandidate = path.join(projectRootReal, ".agents", "state", "qa-api");
  const outputDirRealCandidate = path.join(projectRootReal, path.relative(projectRoot, outputDir));
  const statePath = toPosix(path.relative(repositoryRoot, stateRootRealCandidate));
  if (!statePath || statePath.startsWith("..") || path.isAbsolute(statePath)) {
    throw new Error("Estado do qa-report não pertence ao worktree Git detectado.");
  }
  const tracked = await exec("git", ["ls-files", "--", statePath], repositoryRoot);
  if (tracked.code !== 0) throw new Error("Não foi possível verificar arquivos rastreados no estado qa-api.");
  if (tracked.stdout.trim()) {
    throw new Error("Estado .agents/state/qa-api contém arquivos rastreados pelo Git; remova-os do índice antes de gerar.");
  }
  const candidates = [
    path.join(stateRootRealCandidate, ".qa-report-ignore-check"),
    path.join(outputDirRealCandidate, "coverage.json"),
    path.join(outputDirRealCandidate, "coverage.html"),
  ].map((candidate) => toPosix(path.relative(repositoryRoot, candidate)));
  for (const candidate of candidates) {
    const ignored = await exec("git", ["check-ignore", "--no-index", "-q", "--", candidate], repositoryRoot);
    if (ignored.code === 0) continue;
    if (ignored.code !== 1) {
      throw new Error(`Não foi possível validar o ignore Git do estado qa-api (git exit ${ignored.code}).`);
    }
    throw new Error(
      "Saída sob .agents/state/qa-api não está ignorada pelo Git. Adicione `.agents/state/qa-api/` ao .gitignore antes de gerar o relatório.",
    );
  }
}

function renderHtml(report) {
  const catalogRows = report.catalog.items.map((item) => ({ ...item, count: report.catalog.counts[item.constant] ?? 0 }));
  const testRows = report.tests.flatMap((test) => {
    const cases = test.logicalCases.length
      ? test.logicalCases.map((logicalCase) => ({
          ...test,
          title: logicalCase.title,
          line: logicalCase.line,
          catalogConstants: logicalCase.catalogTags.map((tag) => tag.replace(/^CatalogoTags\./, "")),
          ruleTags: logicalCase.ruleTags,
        }))
      : [test];
    return cases.map((item) => ({
      ...item,
      catalog: item.catalogConstants.map((constant) => `CatalogoTags.${constant}`).join(", ") || "—",
      rules: item.ruleTags.map((rule) => `@regra:${rule}`).join(", ") || "—",
    }));
  });
  const violationRows = report.violations;
  const warningRows = report.warnings;
  const endpointRows = report.coverage.endpointMatrix.map((item) => ({
    endpoint: item.endpoint,
    confidence: item.confidence,
    tests: item.tests.length,
    scenarios: Object.entries(item.scenarios)
      .filter(([, covered]) => covered)
      .map(([tag]) => tag)
      .join(", ") || "—",
  }));
  const coveredRuleIds = new Set(report.coverage.rulesCovered.map((rule) => rule.id));
  const ruleRows = report.contract.rules.map((rule) => ({
    id: rule.id,
    operation: rule.operation || "—",
    endpoint: rule.endpoint || "—",
    status: coveredRuleIds.has(rule.id) ? "coberta" : "sem teste",
  }));
  const coverageNoteRows = report.contract.coverageNotes.map((note) => ({
    tag: note.id,
    status: note.status,
    reason: note.reason || "—",
  }));
  const bugRows = report.coverage.bugs.map((item) => ({ title: item.title, file: item.file, line: item.caseLine ?? item.line }));
  const actionRows = report.aiNextActions.map((item) => ({
    priority: item.priority,
    type: item.type,
    message: item.message,
    evidence: item.evidence || "—",
  }));
  const tone = report.consumable ? "ok" : "error";
  const validationLabel = report.valid ? "válida" : "inválida";
  const consumableLabel = report.consumable ? "CONSUMÍVEL" : "NÃO CONSUMÍVEL";
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>QA API — ${escapeHtml(report.api)}</title>
  <style>
    :root { color-scheme: light dark; font-family: Inter, system-ui, sans-serif; }
    body { margin: 0; background: #f5f7fb; color: #172033; }
    main { max-width: 1180px; margin: 0 auto; padding: 32px 20px 56px; }
    h1, h2 { margin-top: 0; }
    h2 { font-size: 1.05rem; }
    .subtle, .empty { color: #667085; }
    .summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 12px; margin: 24px 0; }
    .card, section { background: white; border: 1px solid #e3e7ef; border-radius: 12px; padding: 18px; box-shadow: 0 2px 8px #1018280a; }
    section { margin-top: 16px; }
    .metric { font-size: 1.7rem; font-weight: 750; display: block; }
    .status { display: inline-block; padding: 6px 10px; border-radius: 999px; font-weight: 700; }
    .status.ok { color: #067647; background: #ecfdf3; }
    .status.error { color: #b42318; background: #fef3f2; }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: .91rem; }
    th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid #eaecf0; vertical-align: top; }
    th { color: #475467; font-size: .78rem; text-transform: uppercase; letter-spacing: .03em; }
    code { background: #f2f4f7; padding: 2px 5px; border-radius: 5px; }
    @media (prefers-color-scheme: dark) {
      body { background: #101318; color: #edf0f6; }
      .card, section { background: #171b22; border-color: #2a303b; }
      .subtle, .empty, th { color: #a9b2c3; }
      th, td { border-color: #2a303b; }
      code { background: #262c36; }
    }
  </style>
</head>
<body><main>
  <p class="subtle">Relatório QA API</p>
  <h1>${escapeHtml(report.api)}</h1>
  <span class="status ${tone}">${consumableLabel}</span>
  <p class="subtle">Validação estrutural: ${validationLabel}. Alertas high tornam o artefato não consumível.</p>
  <p class="subtle">Fonte: <code>${escapeHtml(report.sourceDir)}</code> · Gerado em ${escapeHtml(report.generatedAt)}</p>
  <div class="summary">
    ${[
      ["Specs", report.summary.specs],
      ["Declarações it", report.summary.testDeclarations ?? report.summary.tests],
      ["Casos registrados", report.summary.runtimeTests ?? report.summary.tests],
      ["Casos ativos", report.coverage.totals.activeRuntimeTests ?? 0],
      ["Casos data-driven", report.coverage.totals.logicalCases ?? 0],
      ["Contratos", report.summary.contracts],
      ["Violações", report.summary.violations],
      ["Alertas", report.summary.warnings],
      ["Consumível", report.consumable ? "Sim" : "Não"],
    ]
      .map(([label, value]) => `<div class="card"><span class="metric">${value}</span><span>${label}</span></div>`)
      .join("")}
  </div>
  <section><h2>Violações</h2>${renderRows(violationRows, "Nenhuma violação encontrada.", [
    { key: "code", label: "Código", render: (row) => `<code>${escapeHtml(row.code)}</code>` },
    { key: "message", label: "Problema" },
    { key: "file", label: "Local", render: (row) => `<code>${escapeHtml(row.file)}:${row.line}</code>` },
  ])}</section>
  <section><h2>Alertas de qualidade</h2>${renderRows(warningRows, "Nenhum alerta de qualidade.", [
    { key: "severity", label: "Severidade" },
    { key: "code", label: "Código", render: (row) => `<code>${escapeHtml(row.code)}</code>` },
    { key: "message", label: "Observação" },
    { key: "file", label: "Local", render: (row) => row.file ? `<code>${escapeHtml(row.file)}:${row.line}</code>` : "—" },
  ])}</section>
  <section><h2>Matriz endpoint × cenário</h2>${renderRows(endpointRows, "Nenhum endpoint mapeado.", [
    { key: "endpoint", label: "Endpoint", render: (row) => `<code>${escapeHtml(row.endpoint)}</code>` },
    { key: "confidence", label: "Confiança" },
    { key: "tests", label: "Testes" },
    { key: "scenarios", label: "Cenários cobertos" },
  ])}</section>
  <section><h2>Regras cobertas e ausentes</h2>${renderRows(ruleRows, "Nenhuma regra declarada.", [
    { key: "id", label: "Regra", render: (row) => `<code>${escapeHtml(row.id)}</code>` },
    { key: "operation", label: "Operação" },
    { key: "endpoint", label: "Endpoint" },
    { key: "status", label: "Cobertura" },
  ])}</section>
  <section><h2>Notas @cobertura</h2>${renderRows(coverageNoteRows, "Nenhuma nota de cobertura declarada.", [
    { key: "tag", label: "Categoria", render: (row) => `<code>${escapeHtml(row.tag)}</code>` },
    { key: "status", label: "Status" },
    { key: "reason", label: "Motivo" },
  ])}</section>
  <section><h2>Bugs e pendências</h2>${renderRows(bugRows, "Nenhum teste marcado com @bug.", [
    { key: "title", label: "Teste" },
    { key: "file", label: "Local", render: (row) => `<code>${escapeHtml(row.file)}:${row.line}</code>` },
  ])}</section>
  <section><h2>Próximas ações</h2>${renderRows(actionRows, "Nenhuma ação sugerida.", [
    { key: "priority", label: "Prioridade" },
    { key: "type", label: "Tipo" },
    { key: "message", label: "Ação" },
    { key: "evidence", label: "Evidência" },
  ])}</section>
  <section><h2>Testes detectados</h2>${renderRows(testRows, "Nenhum teste encontrado.", [
    { key: "title", label: "Teste" }, { key: "catalog", label: "Catálogo" }, { key: "rules", label: "Regra" },
    { key: "file", label: "Local", render: (row) => `<code>${escapeHtml(row.file)}:${row.line}</code>` },
  ])}</section>
  <section><h2>Cobertura do catálogo</h2>${renderRows(catalogRows, "Catálogo vazio.", [
    { key: "label", label: "Cenário" },
    { key: "tag", label: "Tag", render: (row) => `<code>${escapeHtml(row.tag)}</code>` },
    { key: "constant", label: "Constante", render: (row) => `<code>CatalogoTags.${escapeHtml(row.constant)}</code>` },
    { key: "count", label: "Testes" },
  ])}</section>
</main></body></html>`;
}

async function openFile(filePath) {
  const opener =
    process.platform === "win32"
      ? { command: "explorer.exe", args: [filePath] }
      : process.platform === "darwin"
        ? { command: "open", args: [filePath] }
        : { command: "xdg-open", args: [filePath] };
  await new Promise((resolve) => execFile(opener.command, opener.args, { windowsHide: true }, () => resolve()));
}

export async function run(argv = process.argv.slice(2), options = {}) {
  const args = parseArgs(argv);
  if (args.help) {
    (options.stdout ?? console.log)(usage());
    return { exitCode: 0, report: null };
  }
  if (!args.api && !args.dir) throw new Error("Informe --api <nome> ou --dir <pasta>.");
  const projectRoot = path.resolve(options.cwd ?? process.cwd(), args.root ?? ".");
  const api = args.api ?? path.basename(path.resolve(projectRoot, args.dir));
  const sourceDir = args.dir
    ? resolveInside(projectRoot, args.dir, "Pasta de specs")
    : resolveInside(projectRoot, path.join("cypress", "e2e", "apis", api), "Pasta de specs");
  const { reportsRoot, outputDir } = await resolveReportOutput(projectRoot, args.out, api);
  await assertStateOutputIgnored(projectRoot, outputDir);
  const analysis = await analyzeSuite({ projectRoot, sourceDir, catalogPath: args.catalog });
  const { tests: _coverageTests, ...coverageForReport } = analysis.coverage;
  const htmlPath = path.join(outputDir, "coverage.html");
  const jsonPath = path.join(outputDir, "coverage.json");
  const hasHighWarning = analysis.warnings.some((item) => item.severity === "high");
  const hasMinimumContract =
    Boolean(analysis.contract?.id) &&
    Array.isArray(analysis.contract?.endpoints) &&
    analysis.contract.endpoints.length > 0 &&
    (analysis.coverage?.totals?.activeTests ?? 0) > 0;
  const report = redactSensitiveData({
    ...analysis,
    api,
    consumable: analysis.valid && !hasHighWarning && hasMinimumContract,
    generatedAt: new Date().toISOString(),
    coverage: { ...coverageForReport, api, sourceDir: analysis.sourceDir },
    aiNextActions: analysis.coverage.aiNextActions,
    compatibility: {
      previousSchemaVersion: "1.0.0",
      aliases: { aiNextActions: "coverage.aiNextActions" },
    },
    outputs: {
      html: toPosix(path.relative(projectRoot, htmlPath)),
      json: toPosix(path.relative(projectRoot, jsonPath)),
    },
    tool: {
      name: "qa-report",
      version: TOOL_VERSION,
      file: "qa-api/scripts/qa-report.mjs",
    },
  });
  await writeReportAtomically({
    reportsRoot,
    outputDir,
    json: `${JSON.stringify(report, null, 2)}\n`,
    html: renderHtml(report),
    hooks: options.writeHooks,
    renameOptions: options.renameOptions,
  });
  const stdout = options.stdout ?? console.log;
  stdout("Relatório QA API gerado.");
  stdout(`Consumível: ${report.consumable ? "SIM" : "NÃO"}`);
  stdout(`HTML: ${report.outputs.html}`);
  stdout(`JSON: ${report.outputs.json}`);
  stdout(`Violações: ${report.summary.violations}`);
  stdout(`Alertas de qualidade: ${report.summary.warnings}`);
  if (args.open) await openFile(htmlPath);
  return { exitCode: 0, report };
}

// Nome estável para shims mantidos temporariamente em tools/.
export const main = run;

const isMain = process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_FILE;
if (isMain) {
  run().catch((error) => {
    console.error(`Erro ao gerar relatório QA API: ${error.message}`);
    process.exitCode = 2;
  });
}
