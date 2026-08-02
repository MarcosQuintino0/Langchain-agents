import path from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { exists, readJson, resolveInside, toPosix } from "./common.mjs";

export const PROFILE_VERSION = "1.0.0";
export const PROFILE_KIND = "qa-api-fuzz-profile";
export const MODES = new Set(["smoke", "full", "deep", "stateful"]);
export const SAFE_AUTONOMOUS_ENVIRONMENTS = new Set(["local", "dev", "qa"]);

export const DEFAULT_LEAKAGE_PATTERNS = [
  "stackTrace",
  "NullPointerException",
  "SQLException",
  "SqlException",
  "TypeError",
  "ReferenceError",
  "OutOfMemory",
  "at\\s+[A-Za-z0-9_.]+\\(",
  "org\\.springframework",
  "Microsoft\\.AspNetCore",
  "System\\.[A-Za-z]+Exception",
];

export const DEFAULT_REDACTION_PATTERNS = [
  "authorization",
  "cookie",
  "token",
  "secret",
  "password",
  "passwd",
  "api[-_]?key",
  "client[-_]?secret",
];

export function canonicalProfileRelativePath(api) {
  return toPosix(path.join(".agents", "config", "qa-api-fuzz", "profiles", `${api}.profile.json`));
}

export function legacyProfileRelativePath(api) {
  return toPosix(path.join(".agents", "state", "qa-api-fuzz", "profiles", `${api}.profile.json`));
}

export function stateRelativePath(...segments) {
  return toPosix(path.join(".agents", "state", "qa-api-fuzz", ...segments));
}

export function inferEnvironment(baseUrl = "") {
  if (!baseUrl) return "unknown";
  try {
    const hostname = new URL(baseUrl).hostname;
    if (["localhost", "127.0.0.1", "::1"].includes(hostname)) return "local";
  } catch {
    return "unknown";
  }
  return "unknown";
}

export function isLocalBaseUrl(baseUrl = "") {
  return inferEnvironment(baseUrl) === "local";
}

export function makeEvidence({ type, ref, claim, confidence = "unknown", backendCommit }) {
  return {
    type,
    ref: toPosix(ref),
    claim,
    confidence,
    ...(backendCommit ? { backendCommit } : {}),
  };
}

function normalizeLegacyEvidence(items, confidence, claim) {
  return (items || [])
    .filter(Boolean)
    .map((item) =>
      typeof item === "string"
        ? makeEvidence({ type: "legacy", ref: item, claim, confidence: confidence || "observed" })
        : item,
    );
}

function findCleanupOperation(profile, cleanup) {
  if (!cleanup?.path) return null;
  return (profile.operations || []).find(
    (item) => item.method === (cleanup.method || "DELETE") && item.path === cleanup.path,
  );
}

function migrateOperation(operation, legacyProfile) {
  const confidence = operation.confidence || "observed";
  const cleanupOperation = findCleanupOperation(legacyProfile, operation.state?.cleanup);
  const cleanup = operation.state?.cleanup
    ? {
        ...(cleanupOperation
          ? { operationId: cleanupOperation.id }
          : {
              legacyRequest: {
                method: operation.state.cleanup.method || "DELETE",
                path: operation.state.cleanup.path,
              },
            }),
        bindings: { id: "$resource.id" },
      }
    : undefined;

  return {
    ...operation,
    confidence,
    evidence: normalizeLegacyEvidence(
      operation.evidence,
      confidence,
      `Operacao migrada: ${operation.method} ${operation.path}`,
    ),
    parameters: (operation.parameters || []).map((parameter) => ({
      ...parameter,
      confidence: parameter.confidence || parameter.schema?.["x-confidence"] || "inferred",
      evidence: normalizeLegacyEvidence(
        parameter.evidence || parameter.schema?.["x-evidence"],
        parameter.confidence || parameter.schema?.["x-confidence"] || "inferred",
        `Parametro migrado: ${parameter.in}.${parameter.name}`,
      ),
    })),
    auth: operation.auth
      ? {
          ...operation.auth,
          required: [true, false, "unknown"].includes(operation.auth.required)
            ? operation.auth.required
            : operation.auth.required === "confirmed"
              ? true
              : "unknown",
          header: operation.auth.header || "Authorization",
          valueFromEnv: operation.auth.valueFromEnv || "QA_FUZZ_AUTH_HEADER",
          evidence: normalizeLegacyEvidence(
            operation.auth.evidence,
            confidence,
            `Autenticacao de ${operation.id}`,
          ),
        }
      : {
          required: "unknown",
          header: "Authorization",
          valueFromEnv: "QA_FUZZ_AUTH_HEADER",
          evidence: [],
        },
    effects: {
      kind: operation.state?.createsResource
        ? "create"
        : ["GET", "HEAD", "OPTIONS"].includes(operation.method)
          ? "none"
          : "unknown",
      ...(operation.state?.createsResource
        ? {
            resource: {
              extract: {
                id: { from: "body", pointer: operation.state.idPointer || "/id" },
              },
            },
          }
        : {}),
      ...(cleanup ? { cleanup } : {}),
    },
  };
}

export function migrateProfile(profile, { forWrite = false } = {}) {
  if (profile.profileVersion === PROFILE_VERSION) return structuredClone(profile);
  if (profile.kind !== PROFILE_KIND)
    throw new Error("Arquivo nao parece ser um qa-api-fuzz-profile.");

  const legacyBaseUrl = profile.baseUrl || "";
  const sourcePath = profile.source?.path || "";
  const migrated = {
    profileVersion: PROFILE_VERSION,
    kind: PROFILE_KIND,
    api: profile.api,
    review: { status: "draft" },
    source: {
      type: "legacy",
      inputs: [
        {
          type: profile.source?.type || "legacy",
          ...(sourcePath ? { path: sourcePath } : {}),
          note: "Migrado automaticamente de Fuzz Profile 0.1.",
        },
      ],
    },
    target: {
      environment: inferEnvironment(legacyBaseUrl),
      baseUrlEnv: "QA_FUZZ_BASE_URL",
      allowedModes: ["smoke"],
      ...(!forWrite || isLocalBaseUrl(legacyBaseUrl)
        ? legacyBaseUrl
          ? { baseUrl: legacyBaseUrl }
          : {}
        : {}),
    },
    defaults: {
      contentType: profile.defaults?.contentType || "application/json",
      headers: profile.defaults?.headers || {},
      leakagePatterns: profile.defaults?.leakagePatterns || DEFAULT_LEAKAGE_PATTERNS,
      redactionPatterns: profile.defaults?.redactionPatterns || DEFAULT_REDACTION_PATTERNS,
    },
    operations: (profile.operations || []).map((operation) => migrateOperation(operation, profile)),
    workflows: profile.workflows || [],
    artifacts: profile.artifacts || {},
    migration: {
      fromVersion: profile.profileVersion || "0.1.0",
      migratedAt: new Date().toISOString(),
    },
  };
  return migrated;
}

let validatorPromise;

async function profileValidator(projectRoot) {
  if (!validatorPromise) {
    validatorPromise = (async () => {
      const schemaPath = path.join(
        projectRoot,
        ".agents",
        "skills",
        "qa-api-fuzz",
        "schemas",
        "fuzz-profile-v1.schema.json",
      );
      const schema = await readJson(schemaPath);
      const ajv = new Ajv({ allErrors: true, strict: false });
      addFormats(ajv);
      return ajv.compile(schema);
    })();
  }
  return validatorPromise;
}

export async function validateProfileSchema(profile, projectRoot) {
  const validate = await profileValidator(projectRoot);
  const valid = validate(profile);
  return {
    valid: Boolean(valid),
    errors: (validate.errors || []).map((error) => ({
      path: error.instancePath || "$",
      keyword: error.keyword,
      message: error.message,
      params: error.params,
    })),
  };
}

export async function resolveProfilePath({ projectRoot, api, profilePath, allowLegacy = true }) {
  if (profilePath) return resolveInside(projectRoot, profilePath);
  if (!api) throw new Error("Informe --api ou --profile.");
  const canonical = resolveInside(projectRoot, canonicalProfileRelativePath(api));
  if (await exists(canonical)) return canonical;
  const legacy = resolveInside(projectRoot, legacyProfileRelativePath(api));
  if (allowLegacy && (await exists(legacy))) return legacy;
  throw new Error(`Profile nao encontrado: ${canonicalProfileRelativePath(api)}.`);
}

export async function loadProfile({ projectRoot, api, profilePath, allowLegacy = true }) {
  const resolvedPath = await resolveProfilePath({ projectRoot, api, profilePath, allowLegacy });
  const raw = await readJson(resolvedPath);
  const migrated = raw.profileVersion !== PROFILE_VERSION;
  return {
    profile: migrated ? migrateProfile(raw) : raw,
    raw,
    migrated,
    path: resolvedPath,
    relativePath: toPosix(path.relative(projectRoot, resolvedPath)),
  };
}

export function resolveBaseUrl(profile, cliBaseUrl = "") {
  return (
    cliBaseUrl ||
    process.env[profile.target?.baseUrlEnv || "QA_FUZZ_BASE_URL"] ||
    profile.target?.baseUrl ||
    ""
  );
}
