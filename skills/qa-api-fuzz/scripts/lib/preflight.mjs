import { MODES, SAFE_AUTONOMOUS_ENVIRONMENTS, validateProfileSchema } from "./profile-contract.mjs";
import { validateAgainstSchema, valueForSchema } from "./schema-engine.mjs";

function issue(severity, code, message, target = "") {
  return { severity, code, message, target };
}

export async function inspectProfile(
  profile,
  {
    projectRoot,
    mode = "smoke",
    headers = {},
    network = false,
    allowUnsafeEnvironment = false,
  } = {},
) {
  const findings = [];
  const workflowUsage = new Map();
  for (const workflow of profile.workflows || []) {
    for (const step of [...(workflow.steps || []), ...(workflow.finally || [])]) {
      const entries = workflowUsage.get(step.operationId) || [];
      entries.push({ workflow, step, bindingTargets: Object.keys(step.bindings || {}) });
      workflowUsage.set(step.operationId, entries);
    }
  }
  const schemaResult = await validateProfileSchema(profile, projectRoot);
  for (const error of schemaResult.errors) {
    findings.push(
      issue(
        "error",
        `profile-schema-${error.keyword}`,
        error.message || "Profile invalido.",
        error.path,
      ),
    );
  }
  if (!MODES.has(mode)) findings.push(issue("error", "invalid-mode", `Modo invalido: ${mode}.`));

  const operationIds = new Set();
  for (const operation of profile.operations || []) {
    const target = operation.id || `${operation.method || "?"} ${operation.path || "?"}`;
    if (operationIds.has(operation.id))
      findings.push(issue("error", "duplicate-operation-id", "Operation id duplicado.", target));
    operationIds.add(operation.id);
    if (!operation.evidence?.length)
      findings.push(issue("warning", "operation-no-evidence", "Operacao sem evidencia.", target));
    if (operation.confidence === "unknown")
      findings.push(
        issue("warning", "operation-unknown", "Operacao ainda nao confirmada.", target),
      );

    const placeholders = [...String(operation.path || "").matchAll(/\{([A-Za-z0-9_-]+)\}/g)].map(
      (match) => match[1],
    );
    const pathParameters = new Map(
      (operation.parameters || [])
        .filter((item) => item.in === "path")
        .map((item) => [item.name, item]),
    );
    for (const placeholder of placeholders) {
      if (!pathParameters.has(placeholder))
        findings.push(
          issue(
            "error",
            "path-param-missing",
            `Parametro de path ausente: ${placeholder}.`,
            target,
          ),
        );
    }
    for (const parameter of pathParameters.values()) {
      if (!placeholders.includes(parameter.name))
        findings.push(
          issue(
            "error",
            "path-param-unused",
            `Parametro nao existe no path: ${parameter.name}.`,
            target,
          ),
        );
      if (
        parameter.example === undefined &&
        !parameter.examples?.length &&
        parameter.schema?.default === undefined &&
        !(workflowUsage.get(operation.id) || []).some((entry) =>
          entry.bindingTargets.includes(`params.path.${parameter.name}`),
        )
      ) {
        findings.push(
          issue(
            "warning",
            "path-param-no-example",
            `Parametro de path sem massa confirmada: ${parameter.name}.`,
            target,
          ),
        );
      }
    }

    if (operation.request?.schema) {
      const baseline = valueForSchema(operation.request.schema);
      const validation = validateAgainstSchema(operation.request.schema, baseline);
      if (!validation.valid)
        findings.push(
          issue(
            "error",
            "invalid-generated-baseline",
            "O baseline gerado nao passa no schema local.",
            target,
          ),
        );
    } else if (["POST", "PUT", "PATCH"].includes(operation.method)) {
      findings.push(
        issue(
          "warning",
          "write-no-request-schema",
          "Operacao de escrita sem schema de request.",
          target,
        ),
      );
    }

    const responses = operation.responses || {};
    for (const status of Object.keys(responses)) {
      if (!/^(default|[1-5](?:\d\d|XX))$/.test(status)) {
        findings.push(
          issue(
            "error",
            "invalid-response-key",
            `Contrato de resposta deve usar status exato, familia X ou default: ${status}.`,
            target,
          ),
        );
      }
    }
    if (
      (responses.default?.schema || responses.default?.schemaRef) &&
      !Object.keys(responses).some((status) => /^(2\d\d|2XX)$/.test(status)) &&
      !Object.keys(responses).some((status) => /^(4\d\d|4XX)$/.test(status))
    ) {
      findings.push(
        issue(
          "warning",
          "ambiguous-default-response-schema",
          "O mesmo schema default pode ser aplicado indevidamente a sucesso e erro.",
          target,
        ),
      );
    }

    const writeMethod = ["POST", "PUT", "PATCH", "DELETE"].includes(operation.method);
    if (writeMethod && operation.effects?.kind === "unknown") {
      findings.push(
        issue(
          network ? "error" : "warning",
          "write-effect-unknown",
          "Operação de escrita com efeito desconhecido não pode executar com segurança.",
          target,
        ),
      );
    }
    const lifecycleEffect = ["update", "delete", "restore"].includes(operation.effects?.kind);
    const workflowOnly = operation.execution?.strategy === "workflow-only";
    const explicitlySafe = operation.execution?.statelessSafe === true;
    if (lifecycleEffect && !workflowOnly && !explicitlySafe) {
      findings.push(
        issue(
          network ? "error" : "warning",
          "unsafe-direct-mutation",
          "Update/delete/restore exige workflow seguro ou statelessSafe explicitamente confirmado.",
          target,
        ),
      );
    }
    if (workflowOnly) {
      const usages = workflowUsage.get(operation.id) || [];
      if (!usages.length) {
        findings.push(
          issue(
            "error",
            "workflow-only-operation-unreferenced",
            "Operação workflow-only não é referenciada por nenhum workflow.",
            target,
          ),
        );
      } else if (
        network &&
        !["stateful", "full"].includes(mode) &&
        !usages.some((entry) => (entry.workflow.modes || []).includes(mode))
      ) {
        findings.push(
          issue(
            "error",
            "workflow-only-operation-not-covered",
            `Nenhum workflow seguro cobre a operação no modo ${mode}.`,
            target,
          ),
        );
      }
    }

    if (operation.effects?.kind === "create") {
      if (
        !operation.effects.resource?.extract ||
        !Object.keys(operation.effects.resource.extract).length
      ) {
        findings.push(
          issue(
            "error",
            "create-no-resource-extract",
            "Operacao cria recurso sem extracao de identificador.",
            target,
          ),
        );
      }
      const cleanup = operation.effects.cleanup;
      if (!cleanup) {
        findings.push(
          issue("error", "create-no-cleanup", "Operacao cria recurso sem cleanup.", target),
        );
      } else if (
        cleanup.operationId &&
        !operationIds.has(cleanup.operationId) &&
        !(profile.operations || []).some((item) => item.id === cleanup.operationId)
      ) {
        findings.push(
          issue(
            "error",
            "cleanup-operation-missing",
            `Cleanup referencia operacao inexistente: ${cleanup.operationId}.`,
            target,
          ),
        );
      }
    }

    const rejectionProbe = operation.oracles?.rejectionPersistence;
    if (
      rejectionProbe?.operationId &&
      !(profile.operations || []).some((item) => item.id === rejectionProbe.operationId)
    ) {
      findings.push(
        issue(
          "error",
          "persistence-probe-operation-missing",
          `Probe referencia operacao inexistente: ${rejectionProbe.operationId}.`,
          target,
        ),
      );
    }
    const massProbe = operation.oracles?.massAssignment;
    if (
      massProbe?.readOperationId &&
      !(profile.operations || []).some((item) => item.id === massProbe.readOperationId)
    ) {
      findings.push(
        issue(
          "error",
          "mass-assignment-probe-operation-missing",
          `Mass assignment referencia leitura inexistente: ${massProbe.readOperationId}.`,
          target,
        ),
      );
    }
    if (massProbe && !(massProbe.protectedFields || []).length) {
      findings.push(
        issue(
          "warning",
          "mass-assignment-no-protected-fields",
          "Oracle de mass assignment sem protectedFields.",
          target,
        ),
      );
    }

    if (operation.auth?.required === true) {
      const headerName = operation.auth.header || "Authorization";
      const envName = operation.auth.valueFromEnv || "QA_FUZZ_AUTH_HEADER";
      const present =
        Object.keys(headers).some((key) => key.toLowerCase() === headerName.toLowerCase()) ||
        Boolean(process.env[envName]);
      if (!present)
        findings.push(
          issue(
            network ? "error" : "warning",
            "auth-value-missing",
            `Credencial ausente em ${envName}.`,
            target,
          ),
        );
    }
  }

  if (["full", "deep", "stateful"].includes(mode) && profile.review?.status !== "approved") {
    findings.push(issue("error", "profile-not-approved", `${mode} exige review.status=approved.`));
  }
  const allowedModes = profile.target?.allowedModes || [];
  const legacyFullAllowed =
    mode === "full" && (allowedModes.includes("deep") || allowedModes.includes("stateful"));
  if (!allowedModes.includes(mode) && !legacyFullAllowed) {
    findings.push(issue("error", "mode-not-allowed", `O target nao permite o modo ${mode}.`));
  }
  if (mode === "stateful" && !(profile.workflows || []).length) {
    findings.push(
      issue("error", "stateful-no-workflows", "Modo stateful exige pelo menos um workflow."),
    );
  }
  for (const workflow of profile.workflows || []) {
    for (const step of [...(workflow.steps || []), ...(workflow.finally || [])]) {
      if (!(profile.operations || []).some((item) => item.id === step.operationId)) {
        findings.push(
          issue(
            "error",
            "workflow-operation-missing",
            `Workflow referencia operacao inexistente: ${step.operationId}.`,
            workflow.id,
          ),
        );
      }
      if (
        step.continueAfterExpectedRejection === true &&
        !["reject", "reject-auth"].includes(step.expectation)
      ) {
        findings.push(
          issue(
            "error",
            "workflow-continue-without-rejection",
            "continueAfterExpectedRejection exige expectation reject ou reject-auth.",
            `${workflow.id}.${step.id}`,
          ),
        );
      }
    }
  }

  if (
    network &&
    !allowUnsafeEnvironment &&
    !SAFE_AUTONOMOUS_ENVIRONMENTS.has(profile.target?.environment)
  ) {
    findings.push(
      issue(
        "error",
        "unsafe-environment",
        `Execucao autonoma bloqueada para ambiente ${profile.target?.environment || "unknown"}.`,
      ),
    );
  }

  return {
    findings,
    errors: findings.filter((item) => item.severity === "error"),
    warnings: findings.filter((item) => item.severity === "warning"),
    valid: findings.every((item) => item.severity !== "error"),
  };
}
