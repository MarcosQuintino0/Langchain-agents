#!/usr/bin/env node
/* global console, process */

import path from "node:path";
import { buildOperationCases } from "./lib/case-generator.mjs";
import {
  parseArgs,
  parseEnvHeaders,
  parseHeaderArgs,
  readJson,
  requestJson,
  resolveInside,
  writeJson,
} from "./lib/common.mjs";
import { analyzeCase } from "./lib/oracles.mjs";
import { inspectProfile } from "./lib/preflight.mjs";
import { loadProfile, resolveBaseUrl } from "./lib/profile-contract.mjs";
import {
  CleanupLedger,
  cleanupCreatedResource,
  executeCase,
  executeWorkflow,
  extractResource,
  reportRequest,
} from "./lib/runtime.mjs";
import { redactValue } from "./lib/redaction.mjs";
import { runConfiguredStateOracles } from "./lib/state-oracles.mjs";

function selectTarget(report, args) {
  if (args.finding) {
    const finding = report.findings.find((item) => item.id === args.finding);
    if (!finding) throw new Error(`Finding nao encontrado: ${args.finding}`);
    const testCase = report.cases.find((item) => item.id === finding.caseId);
    return {
      id: finding.id,
      source: "finding",
      finding,
      case: testCase,
      request: finding.request || testCase?.request,
    };
  }
  if (args.case) {
    const testCase = report.cases.find((item) => item.id === args.case);
    if (!testCase) throw new Error(`Case nao encontrado: ${args.case}`);
    return { id: testCase.id, source: "case", case: testCase, request: testCase.request };
  }
  throw new Error("Informe --finding ou --case.");
}

function workflowForTarget(profile, target) {
  const baseId = target.case?.workflowBaseId;
  if (baseId) return profile.workflows?.find((item) => item.id === baseId) || null;
  const recordedId = target.case?.workflowId || "";
  return (
    profile.workflows?.find(
      (item) => recordedId === item.id || recordedId.startsWith(`${item.id}--`),
    ) || null
  );
}

function regeneratedCase(operation, target, seed) {
  const mutation = target.case?.mutation || target.finding?.mutation;
  if (!mutation) return null;
  return (
    buildOperationCases(operation, seed).find(
      (item) => item.mutation?.kind === mutation.kind && item.mutation?.target === mutation.target,
    ) || null
  );
}

async function main() {
  const args = parseArgs(process.argv.slice(2), {
    booleans: ["help", "keepResource", "allowUnsafeEnvironment"],
    arrays: ["header"],
    positionals: ["report", "finding"],
  });
  if (args.help) {
    console.log("npm run qa:fuzz -- <api> replay F001");
    return;
  }
  if (!args.report) throw new Error("Informe --report <file>.");
  const projectRoot = process.cwd();
  const reportPath = resolveInside(projectRoot, args.report);
  const report = await readJson(reportPath);
  const target = selectTarget(report, args);
  const loaded = await loadProfile({
    projectRoot,
    api: report.api,
    profilePath: report.profile && !report.profile.startsWith("<") ? report.profile : args.profile,
  });
  const profile = loaded.profile;
  const operationId = target.finding?.operationId || target.case?.operationId;
  const operation = profile.operations.find((item) => item.id === operationId);
  if (!operation) throw new Error(`Operacao do replay nao encontrada no profile: ${operationId}.`);
  const headers = { ...parseEnvHeaders(), ...parseHeaderArgs(args.header || []) };
  const workflow = workflowForTarget(profile, target);
  const preflightMode = workflow
    ? report.mode === "full"
      ? "full"
      : report.mode === "stateful"
        ? "stateful"
        : "smoke"
    : "smoke";
  const preflight = await inspectProfile(profile, {
    projectRoot,
    mode: preflightMode,
    headers,
    network: true,
    allowUnsafeEnvironment: args.allowUnsafeEnvironment,
  });
  if (!preflight.valid)
    throw new Error(`Replay bloqueado: ${preflight.errors.map((item) => item.message).join("; ")}`);
  const baseUrl =
    resolveBaseUrl(profile, args.baseUrl || "") ||
    (report.baseUrl !== "<omitido>" ? report.baseUrl : "");
  if (!baseUrl) throw new Error("Configure --base-url ou QA_FUZZ_BASE_URL.");
  const requestHeaders = { ...(profile.defaults?.headers || {}), ...headers };
  const timeoutMs = Number(args.timeoutMs || 30000);
  let response;
  let findings;
  let effectiveRequest;
  let cleanup = null;
  const recreated = regeneratedCase(operation, target, `${report.seed || report.api}-replay`);
  if (recreated && target.case?.expectation) recreated.expectation = target.case.expectation;
  if (recreated && target.case?.expectedStatuses)
    recreated.expectedStatuses = target.case.expectedStatuses;

  if (workflow && target.case?.stepId) {
    if (!recreated)
      throw new Error("Nao foi possivel reconstruir a mutacao stateful a partir do profile atual.");
    const replayLedger = new CleanupLedger(
      path.join(path.dirname(reportPath), "replay-cleanup-ledger.json"),
      profile,
    );
    await replayLedger.persist();
    const replayCleanup = [];
    const result = await executeWorkflow({
      profile,
      workflow,
      baseUrl,
      baseHeaders: requestHeaders,
      timeoutMs,
      ledger: replayLedger,
      caseOverrides: { [target.case.stepId]: recreated },
      stopAfterStep: target.case.stepId,
      analyze: async (testCase, currentResponse) => {
        const directFindings = await analyzeCase(testCase, currentResponse, profile, projectRoot);
        const state = await runConfiguredStateOracles({
          profile,
          testCase,
          response: currentResponse,
          baseUrl,
          baseHeaders: requestHeaders,
          timeoutMs,
        });
        for (const candidate of state.cleanupCandidates || []) {
          const item = await cleanupCreatedResource({
            profile,
            createOperation: candidate.operation,
            resource: candidate.resource,
            baseUrl,
            baseHeaders: requestHeaders,
            timeoutMs,
          });
          replayCleanup.push(item);
        }
        return [...directFindings, ...state.findings];
      },
    });
    const replayedStep = result.cases.find((item) => item.stepId === target.case.stepId);
    if (!replayedStep || replayedStep.skipped)
      throw new Error(
        `Replay stateful bloqueado: ${replayedStep?.skipReason || "etapa nao executada"}.`,
      );
    response = replayedStep.response;
    findings = replayedStep.findings;
    effectiveRequest = {
      method: operation.method,
      ...reportRequest({
        requestPath: replayedStep.requestPath,
        headers: replayedStep.headers,
        body: replayedStep.testCase.body,
        profile,
      }),
    };
    cleanup = {
      workflowResources: result.resources.map((item) => item.cleanup),
      unexpectedPersistence: replayCleanup,
      ok:
        result.resources.every((item) => item.cleanup?.ok !== false) &&
        replayCleanup.every((item) => item.ok),
    };
  } else {
    const testCase = recreated || {
      id: target.case?.id || target.id,
      title: target.case?.title || target.finding?.caseTitle || target.id,
      expectation:
        target.case?.expectation ||
        (target.finding?.property === "negative_contract_acceptance" ? "reject" : "robust"),
      mutation: target.case?.mutation || target.finding?.mutation,
      operation,
      body: target.request.body,
      params: { path: {}, query: {}, headers: {}, cookies: {} },
    };
    const executed = recreated
      ? await executeCase({ profile, testCase, baseUrl, baseHeaders: requestHeaders, timeoutMs })
      : {
          response: await requestJson({
            baseUrl,
            method: target.request.method,
            requestPath: target.request.path,
            headers: requestHeaders,
            body: target.request.body,
            timeoutMs,
          }),
          requestPath: target.request.path,
          headers: requestHeaders,
        };
    response = executed.response;
    effectiveRequest = {
      method: operation.method,
      ...reportRequest({
        requestPath: executed.requestPath,
        headers: executed.headers,
        body: testCase.body,
        profile,
      }),
    };
    findings = await analyzeCase(testCase, response, profile, projectRoot);
    if (
      !args.keepResource &&
      operation.effects?.kind === "create" &&
      response.status >= 200 &&
      response.status < 300
    ) {
      cleanup = await cleanupCreatedResource({
        profile,
        createOperation: operation,
        resource: extractResource(operation, response),
        baseUrl,
        baseHeaders: requestHeaders,
        timeoutMs,
      });
    }
  }
  const reproduced = target.finding
    ? findings.some((item) => item.property === target.finding.property)
    : findings.length > 0;
  const patterns = profile.defaults?.redactionPatterns || [];
  const replay = {
    schemaVersion: "1.0.0",
    generatedAt: new Date().toISOString(),
    sourceReport: path.relative(projectRoot, reportPath).replace(/\\/g, "/"),
    target: { id: target.id, source: target.source },
    reproduced,
    request: redactValue(effectiveRequest, patterns),
    response: redactValue(
      {
        status: response.status,
        contentType: response.contentType,
        durationMs: response.durationMs,
        body: response.body,
      },
      patterns,
    ),
    findings,
    cleanup,
  };
  console.log(
    `Replay ${target.id}: HTTP ${response.status}; reproduced=${reproduced}; cleanup=${cleanup?.status ?? "n/a"}.`,
  );
  if (args.out) await writeJson(resolveInside(projectRoot, args.out), replay);
  if (cleanup && cleanup.ok === false) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Erro no replay: ${error.message}`);
  process.exitCode = 1;
});
