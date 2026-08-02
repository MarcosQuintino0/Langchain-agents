#!/usr/bin/env node
/* global console, process */

import fs from "node:fs/promises";
import path from "node:path";
import YAML from "yaml";
import { buildOperationCases } from "./lib/case-generator.mjs";
import {
  parseArgs,
  parseEnvHeaders,
  parseHeaderArgs,
  resolveInside,
  toPosix,
  writeJson,
  writeText,
} from "./lib/common.mjs";
import { resolveEngine } from "./lib/engine-adapter.mjs";
import { analyzeCase, deduplicateFindings } from "./lib/oracles.mjs";
import { inspectProfile } from "./lib/preflight.mjs";
import { loadProfile, resolveBaseUrl, stateRelativePath } from "./lib/profile-contract.mjs";
import { normalizeOpenApiDocument } from "./lib/profile-utils.mjs";
import {
  classifyFinding,
  htmlReport,
  plainLanguageForFinding,
  reportResponse,
} from "./lib/reporting.mjs";
import { redactValue } from "./lib/redaction.mjs";
import {
  CleanupLedger,
  cleanupCreatedResource,
  declaredMutationApplied,
  executeCase,
  executeWorkflow,
  extractResource,
  ledgerPath,
  reportRequest,
} from "./lib/runtime.mjs";
import { runConfiguredStateOracles } from "./lib/state-oracles.mjs";

const MODE_LIMITS = { smoke: 30, full: 250, deep: 250, stateful: 120 };

function usage() {
  return `
Uso:
  npm run qa:fuzz -- users
  npm run qa:fuzz -- users full
  npm run qa:fuzz -- users plan
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz.mjs --api users --mode deep --fail-on critical
  node .agents/skills/qa-api-fuzz/scripts/qa-fuzz.mjs --api users --dry-run --max-cases 10

Opcoes:
  --api <nome>                Profile canonico versionado.
  --profile <arquivo>         Profile alternativo.
  --openapi <arquivo>         OpenAPI JSON/YAML em memoria.
  --base-url <url>            Sobrescreve QA_FUZZ_BASE_URL.
  --mode <smoke|full|deep|stateful>
  --full                        Alias para --mode full.
  --engine <local>             Ponto de extensao para adapters futuros.
  --max-cases <numero>
  --seed <valor>
  --header "Nome: valor"      Pode repetir.
  --timeout-ms <numero>
  --dry-run
  --verbose
  --allow-unsafe-environment  Autorizacao explicita para target unknown/shared/production.
  --fail-on <critical|high|cleanup|profile> Pode repetir.
  --fail-on-critical          Compatibilidade com 0.1.
  --help
`.trim();
}

async function loadInput(args, projectRoot) {
  if (!args.openapi && !args.swagger)
    return loadProfile({ projectRoot, api: args.api, profilePath: args.profile });
  const input = resolveInside(projectRoot, args.openapi || args.swagger);
  const text = await fs.readFile(input, "utf8");
  const document = /\.json$/i.test(input) ? JSON.parse(text) : YAML.parse(text);
  return {
    profile: normalizeOpenApiDocument(document, {
      api: args.api || path.basename(input).replace(/\.[^.]+$/, ""),
      baseUrl: args.baseUrl || "",
      environment: args.environment || "unknown",
      sourcePath: toPosix(path.relative(projectRoot, input)),
    }),
    migrated: false,
    path: input,
    relativePath: toPosix(path.relative(projectRoot, input)),
  };
}

function severityRank(value) {
  return { low: 1, medium: 2, high: 3, critical: 4 }[value] || 0;
}

function shouldFail(report, policies) {
  if (policies.has("profile") && report.preflight.errors) return true;
  if (policies.has("cleanup") && report.summary.cleanupFailures) return true;
  if (policies.has("critical") && report.findings.some((item) => severityRank(item.severity) >= 4))
    return true;
  if (policies.has("high") && report.findings.some((item) => severityRank(item.severity) >= 3))
    return true;
  return false;
}

function markdownReport(report) {
  const lines = [
    `# QA API Fuzz - ${report.api}`,
    "",
    `Generated: ${report.generatedAt}`,
    `Profile: ${report.profile}`,
    `Mode: ${report.mode}`,
    `Environment: ${report.environment}`,
    `Seed: ${report.seed}`,
    `Cases: ${report.summary.cases}`,
    `Operations: ${report.coverage.executedOperations}/${report.coverage.discoveredOperations}`,
    `Findings: ${report.summary.findings}`,
    `Critical: ${report.summary.criticalFindings}`,
    `Cleanup failures: ${report.summary.cleanupFailures}`,
    "",
    "## Findings",
    "",
  ];
  if (!report.findings.length)
    lines.push("Nenhum finding encontrado pelos checks configurados.", "");
  for (const item of report.findings) {
    lines.push(`### ${item.id}`, "");
    lines.push(`- Severity: ${item.severity}`);
    lines.push(`- Property: ${item.property}`);
    lines.push(`- Classification: ${item.classificationLabel || item.classification}`);
    lines.push(`- Occurrences: ${item.occurrences || 1}`);
    lines.push(`- Case: ${item.caseTitle || item.caseId || "workflow"}`);
    lines.push(`- Message: ${item.message}`);
    if (item.request) lines.push(`- Replay: npm run qa:fuzz -- ${report.api} replay ${item.id}`);
    lines.push("");
  }
  lines.push("## Operation coverage", "");
  for (const operation of report.coverage.operations) {
    lines.push(
      `- ${operation.status}: ${operation.method} ${operation.path} (${operation.cases} case(s))`,
    );
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function findingRecord(item, testCase, request, response, profile) {
  const responseRecord = reportResponse(response, profile);
  const patterns = profile.defaults?.redactionPatterns || [];
  const record = {
    ...item,
    caseId: testCase?.id,
    caseTitle: testCase?.title,
    caseReason: testCase?.reason,
    expectedStatuses: testCase?.expectedStatuses,
    mutation: redactValue(testCase?.mutation, patterns),
    operationId: item.operationId || testCase?.operation?.id,
    request,
    response: responseRecord,
    evidence: testCase?.operation?.evidence || [],
    ...classifyFinding(item, testCase, response),
    promotion: {
      suggested: item.severity === "critical" || item.property?.includes("contract"),
      target: "qa-api Cypress suite",
      note: "Promova somente apos replay e oraculo confirmado.",
    },
  };
  return { ...record, plainLanguage: plainLanguageForFinding(record) };
}

async function analyzeWithState({
  profile,
  testCase,
  response,
  projectRoot,
  baseUrl,
  headers,
  timeoutMs,
  ledger,
  requestPath,
}) {
  const findings = await analyzeCase(testCase, response, profile, projectRoot);
  const stateResult = await runConfiguredStateOracles({
    profile,
    testCase,
    response,
    baseUrl,
    baseHeaders: headers,
    timeoutMs,
  });
  const cleanupResults = [];
  for (const candidate of stateResult.cleanupCandidates || []) {
    if (
      candidate.operation.effects?.kind !== "create" ||
      !candidate.operation.effects?.cleanup ||
      !ledger
    )
      continue;
    const entry = await ledger.register(candidate.operation, candidate.resource, {
      method: candidate.operation.method,
      path: requestPath || "<rejected-request>",
      discoveredBy: candidate.discoveredBy,
    });
    const cleanup = await cleanupCreatedResource({
      profile,
      createOperation: candidate.operation,
      resource: candidate.resource,
      baseUrl,
      baseHeaders: headers,
      timeoutMs,
    });
    await ledger.complete(entry, cleanup);
    cleanupResults.push(cleanup);
    if (!cleanup.ok) {
      stateResult.findings.push({
        severity: "critical",
        property: "cleanup_failed",
        message: "Cleanup de persistencia inesperada falhou.",
      });
    }
  }
  return {
    findings: [...findings, ...stateResult.findings],
    probes: stateResult.probes,
    cleanupResults,
  };
}

async function executeStateless({
  profile,
  cases,
  baseUrl,
  headers,
  timeoutMs,
  projectRoot,
  ledger,
  verbose,
}) {
  const executed = [];
  const findings = [];
  for (const [index, testCase] of cases.entries()) {
    if (verbose) console.log(`[${index + 1}/${cases.length}] ${testCase.title}`);
    if (!declaredMutationApplied(testCase)) {
      const item = {
        severity: "low",
        property: "mutation_not_applied",
        message: "Caso nao executado; a mutacao declarada nao esta presente na request efetiva.",
      };
      executed.push({
        id: testCase.id,
        title: testCase.title,
        operationId: testCase.operation.id,
        expectation: testCase.expectation,
        mutation: testCase.mutation,
        reason: testCase.reason,
        status: "skipped",
        skipped: true,
        skipReason: "mutation-not-applied",
        request: null,
        response: undefined,
      });
      findings.push(findingRecord(item, testCase, null, undefined, profile));
      continue;
    }
    const result = await executeCase({
      profile,
      testCase,
      baseUrl,
      baseHeaders: headers,
      timeoutMs,
    });
    const request = {
      method: testCase.operation.method,
      ...reportRequest({
        requestPath: result.requestPath,
        headers: result.headers,
        body: testCase.body,
        profile,
      }),
    };
    const sensitiveRequest = {
      method: testCase.operation.method,
      path: result.requestPath,
      headers: result.headers,
      body: testCase.body,
    };
    const analyzed = await analyzeWithState({
      profile,
      testCase,
      response: result.response,
      projectRoot,
      baseUrl,
      headers,
      timeoutMs,
      ledger,
      requestPath: result.requestPath,
    });
    const caseFindings = analyzed.findings;
    let cleanup = null;
    let ledgerEntry = null;
    if (
      testCase.operation.effects?.kind === "create" &&
      result.response.status >= 200 &&
      result.response.status < 300
    ) {
      const resource = extractResource(testCase.operation, result.response);
      ledgerEntry = await ledger.register(testCase.operation, resource, {
        method: testCase.operation.method,
        path: result.requestPath,
      });
      try {
        cleanup = await cleanupCreatedResource({
          profile,
          createOperation: testCase.operation,
          resource,
          baseUrl,
          baseHeaders: headers,
          timeoutMs,
        });
        if (!cleanup.ok) {
          caseFindings.push({
            severity: "critical",
            property: "cleanup_failed",
            message: `Cleanup falhou para ${testCase.operation.id}.`,
          });
        }
      } finally {
        await ledger.complete(ledgerEntry, cleanup || { ok: false, reason: "cleanup-interrupted" });
      }
    }
    executed.push({
      id: testCase.id,
      title: testCase.title,
      operationId: testCase.operation.id,
      expectation: testCase.expectation,
      expectedStatuses: testCase.expectedStatuses,
      mutation: testCase.mutation,
      reason: testCase.reason,
      status: caseFindings.length ? "finding" : "ok",
      request,
      sensitiveRequest,
      response: {
        ...reportResponse(result.response, profile),
      },
      cleanup,
      probes: analyzed.probes,
      unexpectedPersistenceCleanup: analyzed.cleanupResults,
    });
    for (const item of caseFindings)
      findings.push(findingRecord(item, testCase, request, result.response, profile));
    if (verbose)
      console.log(
        `=> HTTP ${result.response.status}${cleanup ? `; cleanup=${cleanup.status}` : ""}`,
      );
  }
  return { executed, findings };
}

async function executeWorkflowCampaign({
  profile,
  baseUrl,
  headers,
  timeoutMs,
  projectRoot,
  ledger,
  verbose,
  seed,
  maxCases,
  mode = "stateful",
  includeVariants = true,
}) {
  const executed = [];
  const findings = [];
  const runs = buildWorkflowRuns(profile, seed, maxCases, { mode, includeVariants });
  for (const run of runs) {
    if (executed.length >= maxCases && run.variant !== "baseline") break;
    if (verbose) console.log(`Workflow: ${run.workflow.id}; variant=${run.variant}`);
    const result = await executeWorkflow({
      profile,
      workflow: run.workflow,
      baseUrl,
      baseHeaders: headers,
      timeoutMs,
      ledger,
      analyze: async (testCase, response) =>
        (
          await analyzeWithState({
            profile,
            testCase,
            response,
            projectRoot,
            baseUrl,
            headers,
            timeoutMs,
            ledger,
          })
        ).findings,
      caseOverrides: run.caseOverrides,
    });
    for (const item of result.cases) {
      const request = item.skipped
        ? null
        : {
            method: item.testCase.operation.method,
            ...reportRequest({
              requestPath: item.requestPath,
              headers: item.headers,
              body: item.testCase.body,
              profile,
            }),
          };
      const sensitiveRequest = item.skipped
        ? null
        : {
            method: item.testCase.operation.method,
            path: item.requestPath,
            headers: item.headers,
            body: item.testCase.body,
          };
      executed.push({
        id: item.testCase.id,
        title: item.testCase.title,
        workflowId: item.workflowId,
        workflowBaseId: run.workflowBaseId || run.workflow.id,
        stepId: item.stepId,
        operationId: item.testCase.operation.id,
        expectation: item.testCase.expectation,
        expectedStatuses: item.testCase.expectedStatuses,
        mutation: item.testCase.mutation,
        status: item.skipped ? "skipped" : item.findings.length ? "finding" : "ok",
        skipped: Boolean(item.skipped),
        skipReason: item.skipReason || null,
        request,
        sensitiveRequest,
        response: item.response ? { ...reportResponse(item.response, profile) } : undefined,
        cleanup:
          result.resources.find((resource) => resource.stepId === item.stepId)?.cleanup || null,
      });
      for (const finding of item.findings)
        findings.push(findingRecord(finding, item.testCase, request, item.response, profile));
    }
    for (const finding of result.findings.filter((item) => item.property === "cleanup_failed")) {
      findings.push(findingRecord(finding, null, null, null, profile));
    }
  }
  return { executed, findings };
}

function workflowsForMode(profile, mode) {
  return (profile.workflows || []).filter(
    (workflow) => ["stateful", "full"].includes(mode) || (workflow.modes || []).includes(mode),
  );
}

function mutationVariantId(testCase) {
  return String(testCase.id || testCase.mutation?.kind || "mutation")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function buildWorkflowRuns(
  profile,
  seed,
  maxCases,
  { mode = "stateful", includeVariants = true } = {},
) {
  const workflows = workflowsForMode(profile, mode);
  const baselineRuns = workflows.map((workflow) => ({
    workflow,
    workflowBaseId: workflow.id,
    variant: "baseline",
    caseOverrides: {},
  }));
  if (!includeVariants) return baselineRuns;
  const variantQueues = [];
  for (const workflow of workflows) {
    for (const step of workflow.steps || []) {
      if (step.fuzz === false) continue;
      const operation = profile.operations.find((item) => item.id === step.operationId);
      variantQueues.push(
        buildOperationCases(operation, `${seed}-${workflow.id}-${step.id}`)
          .slice(1)
          .map((testCase) => {
            const variantId = mutationVariantId(testCase);
            return {
              workflow: {
                ...workflow,
                id: `${workflow.id}--${step.id}--${variantId}`,
              },
              workflowBaseId: workflow.id,
              variant: `${step.id}:${variantId}`,
              caseOverrides: { [step.id]: testCase },
            };
          }),
      );
    }
  }
  const variants = [];
  while (variantQueues.some((queue) => queue.length)) {
    for (const queue of variantQueues) {
      if (queue.length) variants.push(queue.shift());
    }
  }
  const averageSteps = Math.max(
    1,
    Math.ceil(
      workflows.reduce((sum, item) => sum + (item.steps?.length || 0), 0) /
        Math.max(1, workflows.length),
    ),
  );
  const maxRuns = Math.max(baselineRuns.length, Math.ceil(maxCases / averageSteps));
  return [...baselineRuns, ...variants].slice(0, maxRuns);
}

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "dryRun", "full", "verbose", "failOnCritical", "allowUnsafeEnvironment"],
    arrays: ["header", "failOn"],
    positionals: ["api"],
  });
  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.api && !args.profile && !args.openapi && !args.swagger)
    throw new Error("Informe --api, --profile ou --openapi.");
  const projectRoot = process.cwd();
  const loaded = await loadInput(args, projectRoot);
  const profile = loaded.profile;
  const mode = args.full ? "full" : args.mode || "smoke";
  const seed = args.seed || `${profile.api}-${mode}`;
  const maxCases = Number(args.maxCases || MODE_LIMITS[mode] || MODE_LIMITS.smoke);
  const timeoutMs = Number(args.timeoutMs || 30000);
  const engine = resolveEngine(args.engine || "local");
  const headers = {
    ...(profile.defaults?.headers || {}),
    ...parseEnvHeaders(),
    ...parseHeaderArgs(args.header || []),
  };
  const baseUrl = resolveBaseUrl(profile, args.baseUrl || "");
  const preflight = await inspectProfile(profile, {
    projectRoot,
    mode,
    headers,
    network: !args.dryRun,
    allowUnsafeEnvironment: args.allowUnsafeEnvironment,
  });
  if (!args.dryRun && !baseUrl)
    preflight.findings.push({
      severity: "error",
      code: "missing-base-url",
      message: "Configure --base-url ou QA_FUZZ_BASE_URL.",
    });
  preflight.errors = preflight.findings.filter((item) => item.severity === "error");
  preflight.warnings = preflight.findings.filter((item) => item.severity === "warning");
  preflight.valid = preflight.errors.length === 0;
  if (!preflight.valid) {
    const details = preflight.errors.map((item) => `${item.code}: ${item.message}`).join("; ");
    throw new Error(`Preflight reprovado. ${details}`);
  }
  if (loaded.migrated)
    console.warn(
      "Aviso: profile 0.1 migrado em memoria; a IA pode executar qa-fuzz-migrate.mjs para versionar 1.0.",
    );

  const smokeWorkflows = mode === "smoke" ? workflowsForMode(profile, "smoke") : [];
  const fullWorkflows = mode === "full" ? workflowsForMode(profile, "full") : [];
  const smokeWorkflowCases = smokeWorkflows.reduce(
    (sum, workflow) => sum + (workflow.steps?.length || 0) + (workflow.finally?.length || 0),
    0,
  );
  const fullBaselineCases = fullWorkflows.reduce(
    (sum, workflow) => sum + (workflow.steps?.length || 0) + (workflow.finally?.length || 0),
    0,
  );
  const fullWorkflowBudget = fullWorkflows.length
    ? Math.max(fullBaselineCases, Math.floor(maxCases / 2))
    : 0;
  const directLimit =
    mode === "smoke"
      ? Math.max(0, maxCases - smokeWorkflowCases)
      : mode === "full"
        ? Math.max(0, maxCases - fullWorkflowBudget)
        : maxCases;
  const generated = engine.buildCases(profile, { seed, maxCases: directLimit });
  const effectiveFullWorkflowBudget =
    mode === "full"
      ? Math.max(fullWorkflowBudget, maxCases - generated.cases.length)
      : fullWorkflowBudget;
  if (args.dryRun) {
    console.log(`QA fuzz dry-run: ${profile.api}`);
    console.log(`Profile: ${loaded.relativePath}`);
    console.log(`Seed: ${seed}`);
    if (mode === "stateful") {
      const runs = buildWorkflowRuns(profile, seed, maxCases, { mode, includeVariants: true });
      console.log(`Workflow runs: ${runs.length}`);
      for (const [index, run] of runs.entries()) {
        console.log(`[${index + 1}/${runs.length}] ${run.workflow.id} [${run.variant}]`);
      }
      return;
    }
    console.log(
      `Cases: ${generated.cases.length} (requested=${generated.requestedLimit}, effective=${generated.effectiveLimit})`,
    );
    for (const [index, item] of generated.cases.entries()) {
      console.log(`[${index + 1}/${generated.cases.length}] ${item.title} [${item.mutation.kind}]`);
    }
    if (mode === "full") {
      const runs = buildWorkflowRuns(profile, seed, effectiveFullWorkflowBudget, {
        mode,
        includeVariants: true,
      });
      console.log(`Workflow runs: ${runs.length}`);
      for (const [index, run] of runs.entries()) {
        console.log(`[${index + 1}/${runs.length}] ${run.workflow.id} [${run.variant}]`);
      }
    }
    if (smokeWorkflows.length) {
      console.log(`Smoke workflows: ${smokeWorkflows.length}; steps: ${smokeWorkflowCases}`);
      for (const workflow of smokeWorkflows)
        console.log(
          `- ${workflow.id}: ${(workflow.steps || []).map((step) => step.id).join(" -> ")}`,
        );
    }
    return;
  }

  const outputDir = resolveInside(projectRoot, stateRelativePath("reports", profile.api));
  const ledger = new CleanupLedger(ledgerPath(projectRoot, profile.api), profile);
  await ledger.persist();
  let execution;
  if (mode === "stateful") {
    execution = await executeWorkflowCampaign({
      profile,
      baseUrl,
      headers,
      timeoutMs,
      projectRoot,
      ledger,
      verbose: args.verbose,
      seed,
      maxCases,
      mode,
      includeVariants: true,
    });
  } else {
    execution = await executeStateless({
      profile,
      cases: generated.cases,
      baseUrl,
      headers,
      timeoutMs,
      projectRoot,
      ledger,
      verbose: args.verbose,
    });
    const campaignWorkflows = mode === "full" ? fullWorkflows : smokeWorkflows;
    if (campaignWorkflows.length) {
      const workflowExecution = await executeWorkflowCampaign({
        profile,
        baseUrl,
        headers,
        timeoutMs,
        projectRoot,
        ledger,
        verbose: args.verbose,
        seed,
        maxCases: mode === "full" ? effectiveFullWorkflowBudget : smokeWorkflowCases,
        mode: mode === "full" ? "full" : "smoke",
        includeVariants: mode === "full",
      });
      execution = {
        executed: [...execution.executed, ...workflowExecution.executed],
        findings: [...execution.findings, ...workflowExecution.findings],
      };
    }
  }

  let findings = deduplicateFindings(execution.findings).map((item, index) => ({
    id: `F${String(index + 1).padStart(3, "0")}`,
    ...item,
  }));
  const operationCounts = new Map();
  for (const item of execution.executed) {
    if (item.skipped) continue;
    operationCounts.set(item.operationId, (operationCounts.get(item.operationId) || 0) + 1);
  }
  const jsonPath = path.join(outputDir, "fuzz-report.json");
  const mdPath = path.join(outputDir, "fuzz-report.md");
  const htmlPath = path.join(outputDir, "fuzz-report.html");
  const jsonRelative = toPosix(path.relative(projectRoot, jsonPath));
  findings = findings.map((item) => ({
    ...item,
    replayCommand: item.request ? `npm run qa:fuzz -- ${profile.api} replay ${item.id}` : undefined,
  }));
  const sensitiveRequests = Object.fromEntries(
    execution.executed
      .filter((item) => item.sensitiveRequest)
      .map((item) => [item.id, item.sensitiveRequest]),
  );
  const reportCases = execution.executed.map(({ sensitiveRequest: _sensitiveRequest, ...item }) =>
    item,
  );
  const report = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    api: profile.api,
    profile: loaded.relativePath,
    profileVersion: profile.profileVersion,
    engine: { name: engine.name, version: engine.version },
    reviewStatus: profile.review?.status,
    mode,
    seed,
    environment: profile.target?.environment,
    baseUrl: "<omitido>",
    preflight: {
      errors: preflight.errors.length,
      warnings: preflight.warnings.length,
      findings: preflight.findings,
    },
    summary: {
      cases: execution.executed.length,
      findings: findings.length,
      criticalFindings: findings.filter((item) => item.severity === "critical").length,
      cleanupFailures: findings.filter((item) => item.property === "cleanup_failed").length,
      probableBugs: findings.filter((item) => item.classification === "probable-bug").length,
      suspects: findings.filter((item) => item.classification === "suspect").length,
      profileGaps: findings.filter((item) => item.classification === "profile-gap").length,
    },
    coverage: {
      discoveredOperations: profile.operations.length,
      executedOperations: operationCounts.size,
      operations: profile.operations.map((operation) => ({
        operationId: operation.id,
        method: operation.method,
        path: operation.path,
        status: operationCounts.has(operation.id) ? "executed" : "skipped",
        cases: operationCounts.get(operation.id) || 0,
        reason: operationCounts.has(operation.id)
          ? ""
          : mode === "stateful"
            ? "not-referenced-by-workflow"
            : "no-case-generated",
      })),
    },
    findings,
    cases: reportCases,
    cleanupLedger: toPosix(path.relative(projectRoot, ledger.filePath)),
    outputs: {
      json: jsonRelative,
      markdown: toPosix(path.relative(projectRoot, mdPath)),
      html: toPosix(path.relative(projectRoot, htmlPath)),
    },
  };
  await writeJson(jsonPath, report);
  await writeText(mdPath, markdownReport(report));
  await writeText(htmlPath, htmlReport(report, { baseUrl, sensitiveRequests }));
  console.log(`QA fuzz concluido para ${profile.api}.`);
  console.log(
    `Casos: ${report.summary.cases}; achados: ${report.summary.findings}; cleanup failures: ${report.summary.cleanupFailures}.`,
  );
  console.log(`Relatorio HTML: ${report.outputs.html}`);
  console.log(`Relatorio JSON: ${report.outputs.json}`);

  const policies = new Set(args.failOn || []);
  if (args.failOnCritical) policies.add("critical");
  if (shouldFail(report, policies)) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Erro no QA fuzz: ${error.message}`);
  process.exitCode = 1;
});
