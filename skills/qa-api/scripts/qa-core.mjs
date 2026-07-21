import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_EXTENSIONS = [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"];
const SPEC_FILE = /(?:\.cy|\.spec|\.test)\.(?:js|jsx|ts|tsx|mjs|cjs)$/i;
const API_SUPPORT_FILE = /(?:^|\/)\_support\/api\.(?:js|jsx|ts|tsx|mjs|cjs)$/i;
const KEBAB_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CONTRACT_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]);
const COVERAGE_STATUSES = new Set(["aplicavel", "nao-aplicavel", "nao-confirmado"]);
const TEMPLATE_PLACEHOLDER = /__CONFIRMAR_[A-Z0-9_]+__/g;
const TEMPLATE_PLACEHOLDER_EXACT = /^__CONFIRMAR_[A-Z0-9_]+__$/;
const REDACTED_SECRET = "[REDACTED]";
const SECRET_KEY_SOURCE =
  "authorization|proxy[-_]?authorization|x[-_]?api[-_]?key|api[-_]?key|apikey|chave[-_]?api|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|bearer[-_]?token|jwt|token|password|passwd|pwd|senha|client[-_]?secret|private[-_]?key|secret|segredo|credencial";
const ENV_IDENTIFIER = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
const ENV_REFERENCE_NAME = /^[A-Z][A-Z0-9_]*$/;
const ENV_SECRET_NAME = /(?:^|_)(?:AUTHORIZATION|API_KEY|ACCESS_TOKEN|REFRESH_TOKEN|ID_TOKEN|AUTH_TOKEN|BEARER_TOKEN|JWT|TOKEN|PASSWORD|PASSWD|PWD|SENHA|CLIENT_SECRET|PRIVATE_KEY|SECRET|SEGREDO|CREDENCIAL)$/;
const JWT_LITERAL = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
const PRIVATE_KEY_BLOCK = /-----BEGIN ((?:RSA |EC |OPENSSH )?PRIVATE KEY)-----[\s\S]+?-----END \1-----/gi;

function isInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function logicalFileId(projectRoot, target, fallback = "external") {
  const absolute = path.resolve(target);
  const skillRoot = path.resolve(SCRIPT_DIR, "..");
  if (isInside(skillRoot, absolute)) {
    const relative = toPosix(path.relative(skillRoot, absolute));
    return `qa-api/${relative || "."}`;
  }
  if (isInside(projectRoot, absolute)) return toPosix(path.relative(projectRoot, absolute)) || ".";
  return fallback;
}

function normalizedSecretKey(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isSensitiveKey(value) {
  return new Set([
    "authorization",
    "proxyauthorization",
    "xapikey",
    "apikey",
    "chaveapi",
    "accesstoken",
    "refreshtoken",
    "idtoken",
    "authtoken",
    "bearertoken",
    "jwt",
    "token",
    "password",
    "passwd",
    "pwd",
    "senha",
    "clientsecret",
    "privatekey",
    "secret",
    "segredo",
    "credencial",
  ]).has(normalizedSecretKey(value));
}

function decodedLiteral(value) {
  return String(value)
    .replace(/\\([\\'"`])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t");
}

function isEnvironmentAccessor(value) {
  const candidate = String(value).trim();
  return (
    /^(?:process\.env|import\.meta\.env|Bun\.env)\.[A-Z][A-Z0-9_]*$/.test(candidate) ||
    /^(?:Cypress\.env|Deno\.env\.get)\(\s*["'][A-Z][A-Z0-9_]*["']\s*\)$/.test(candidate)
  );
}

function isSafeSecretReference(value) {
  const candidate = String(value).trim();
  if (!candidate || TEMPLATE_PLACEHOLDER_EXACT.test(candidate)) return true;
  const withoutScheme = candidate.replace(/^(?:Bearer|Basic)\s+/i, "").trim();
  if (TEMPLATE_PLACEHOLDER_EXACT.test(withoutScheme) || /^__[A-Z][A-Z0-9_]*__$/.test(withoutScheme)) return true;
  if (ENV_IDENTIFIER.test(withoutScheme) && ENV_SECRET_NAME.test(withoutScheme)) return true;
  if (/^\$[A-Z][A-Z0-9_]*$/.test(withoutScheme) || /^%[A-Z][A-Z0-9_]*%$/.test(withoutScheme)) return true;
  if (/^\{\{\s*[A-Z][A-Z0-9_]*\s*\}\}$/.test(withoutScheme)) return true;
  if (/^<[A-Z][A-Z0-9_]*>$/.test(withoutScheme)) return true;
  if (isEnvironmentAccessor(withoutScheme)) return true;
  const interpolation = /^\$\{([\s\S]+)\}$/.exec(withoutScheme);
  return Boolean(interpolation && (ENV_REFERENCE_NAME.test(interpolation[1].trim()) || isEnvironmentAccessor(interpolation[1])));
}

function isSafePrivateKeyTemplate(value) {
  const match = /^-----BEGIN ((?:RSA |EC |OPENSSH )?PRIVATE KEY)-----([\s\S]+)-----END \1-----$/i.exec(
    String(value).trim(),
  );
  return Boolean(match && isSafeSecretReference(decodedLiteral(match[2]).trim()));
}

function secretVariants(rawValue) {
  const decoded = decodedLiteral(rawValue).trim();
  if (
    !decoded ||
    /^(?:Bearer|Basic)$/i.test(decoded) ||
    isSafeSecretReference(decoded) ||
    isSafePrivateKeyTemplate(decoded)
  ) return [];
  const variants = new Set([rawValue, decoded]);
  const credential = /^(?:Bearer|Basic)\s+(.+)$/i.exec(decoded)?.[1]?.trim();
  if (credential) variants.add(credential);
  return [...variants].filter(Boolean);
}

function findHardcodedSecrets(spec) {
  const findings = [];
  const register = (match, key, rawValue, offset = 0) => {
    const values = secretVariants(rawValue);
    if (values.length === 0) return;
    findings.push({
      file: spec.file,
      line: lineAt(spec.content, offset + match.index),
      key: normalizedSecretKey(key),
      values,
    });
  };

  const assignment = new RegExp(
    `(?<![A-Za-z0-9_$-])(?:["'\`]\\s*)?(${SECRET_KEY_SOURCE})(?:\\s*["'\`])?(?![A-Za-z0-9_$-])\\s*(?::|=)\\s*(["'\`])((?:\\\\.|(?!\\2)[\\s\\S])*?)\\2`,
    "gi",
  );
  for (const match of spec.content.matchAll(assignment)) register(match, match[1], match[3]);

  const positional = new RegExp(
    `\\(\\s*(["'\`])(${SECRET_KEY_SOURCE})\\1\\s*,\\s*(["'\`])((?:\\\\.|(?!\\3)[\\s\\S])*?)\\3`,
    "gi",
  );
  for (const match of spec.content.matchAll(positional)) register(match, match[2], match[4]);

  const authorizationText = /\bauthorization\s*(?:=|:)\s*(?:Bearer|Basic)\s+([^\s,;}]+)/gi;
  for (const match of spec.content.matchAll(authorizationText)) register(match, "authorization", match[1]);
  const urlCredential = new RegExp(`[?&](${SECRET_KEY_SOURCE})=([^&\\s"'\`]+)`, "gi");
  for (const match of spec.content.matchAll(urlCredential)) register(match, match[1], match[2]);

  for (const match of spec.content.matchAll(JWT_LITERAL)) register(match, "jwt", match[0]);
  for (const match of spec.content.matchAll(PRIVATE_KEY_BLOCK)) register(match, "private-key", match[0]);

  for (const literal of scanStringLiterals(spec.content)) {
    const contextual = new RegExp(`\\b(${SECRET_KEY_SOURCE})\\s*(?:=|:)\\s*([^\\s,;}]+)`, "gi");
    for (const match of literal.value.matchAll(contextual)) {
      register({ index: literal.index + 1 + match.index }, match[1], match[2]);
    }
  }

  for (const commentMatch of spec.content.matchAll(/\/\*\*[\s\S]*?\*\//g)) {
    const comment = commentMatch[0];
    const unquoted = new RegExp(`\\b(${SECRET_KEY_SOURCE})\\s*(?:=|:)\\s*([^\\s,"'\`;}\\]]+)`, "gi");
    for (const match of comment.matchAll(unquoted)) {
      const lineStart = comment.lastIndexOf("\n", match.index) + 1;
      const lineEnd = comment.indexOf("\n", match.index);
      const line = comment.slice(lineStart, lineEnd === -1 ? comment.length : lineEnd);
      const sensitivityFlag = normalizedSecretKey(match[1]) === "secret" && /^(?:true|false)$/i.test(match[2]);
      if (sensitivityFlag && /@campo\b/i.test(line)) continue;
      register(match, match[1], match[2], commentMatch.index);
    }

    const sensitiveField = /@campo[ \t]+([A-Za-z_$][\w$.-]*)\b([^\r\n]*)/gi;
    for (const fieldMatch of comment.matchAll(sensitiveField)) {
      const details = fieldMatch[2] ?? "";
      if (!isSensitiveKey(fieldMatch[1]) && !/\bsecret\s*=\s*true\b/i.test(details)) continue;
      const example = /\b(?:example|default|value|valor|sample|fixture)\s*=\s*(?:(["'`])((?:\\.|(?!\1).)*)\1|([^\s,;}]+))/gi;
      for (const valueMatch of details.matchAll(example)) {
        register(
          { index: fieldMatch.index + fieldMatch[0].indexOf(details) + valueMatch.index },
          fieldMatch[1],
          valueMatch[2] ?? valueMatch[3],
          commentMatch.index,
        );
      }
    }

    const permissionValue = new RegExp(
      `@permissao[ \\t]+(${SECRET_KEY_SOURCE})[ \\t]+(?:Bearer[ \\t]+|Basic[ \\t]+)?([^\\s,;}]+)`,
      "gi",
    );
    for (const match of comment.matchAll(permissionValue)) register(match, match[1], match[2], commentMatch.index);
  }
  return [
    ...new Map(
      findings.map((item) => [`${item.file}:${item.line}:${item.key}:${item.values.join("\u0000")}`, item]),
    ).values(),
  ];
}

function isGloballyReplaceableSecret(value) {
  const candidate = String(value ?? "");
  return candidate.length >= 6 && !/^(?:true|false|null|undefined)$/i.test(candidate);
}

function safeRedactionMarker(secretValues) {
  const secrets = secretValues.filter(isGloballyReplaceableSecret);
  return [REDACTED_SECRET, "<MASKED>", "***", "•••", ""].find(
    (candidate) => secrets.every((secret) => !candidate.includes(secret)),
  );
}

function redactString(value, secretValues, marker) {
  let redacted = String(value);
  const exactSecret = secretValues.find((secret) => redacted.trim() === String(secret));
  if (exactSecret !== undefined) {
    const leading = redacted.match(/^\s*/)?.[0] ?? "";
    const trailing = redacted.match(/\s*$/)?.[0] ?? "";
    return `${leading}${marker}${trailing}`;
  }
  const replaceableSecrets = secretValues.filter(isGloballyReplaceableSecret);
  for (const secret of [...new Set(replaceableSecrets)].sort((left, right) => right.length - left.length)) {
    redacted = redacted.replaceAll(secret, marker);
  }
  const shortDelimitedSecrets = secretValues.filter((secret) => {
    const candidate = String(secret ?? "");
    return candidate.length >= 3 && candidate.length <= 5 && !/^(?:true|false|null|undefined)$/i.test(candidate);
  });
  for (const secret of [...new Set(shortDelimitedSecrets)].sort((left, right) => right.length - left.length)) {
    redacted = redacted.replace(
      new RegExp(`(?<![A-Za-z0-9_])${regexEscape(secret)}(?![A-Za-z0-9_])`, "g"),
      marker,
    );
  }
  redacted = redacted.replace(JWT_LITERAL, marker).replace(PRIVATE_KEY_BLOCK, marker);
  const inlineSecret = new RegExp(
    `((?:${SECRET_KEY_SOURCE})\\s*(?::|=)\\s*)(["'\`]?)((?:Bearer|Basic)\\s+)?([^\\s,"'\`;}]+)`,
    "gi",
  );
  redacted = redacted.replace(inlineSecret, (match, prefix, quote, scheme = "", credential) => {
    if (/^secret\s*(?::|=)/i.test(prefix.trim()) && /^(?:true|false)$/i.test(credential)) return match;
    return isSafeSecretReference(`${scheme}${credential}`) ? match : `${prefix}${quote}${scheme}${marker}`;
  });
  return redacted;
}

function redactClassifiedFieldText(value, marker) {
  const withClassifiedValues = String(value).replace(
    /(\b(?:example|default|value|valor|sample|fixture)\s*=\s*)(?:(["'`])((?:\\.|(?!\2).)*)\2|([^\s,;}]+))/gi,
    (match, prefix, quote = "") => `${prefix}${quote}${marker}${quote}`,
  );
  const prefixedSecret = new RegExp(
    `^(\\s*(?:${SECRET_KEY_SOURCE})(?:\\s*(?:=|:)\\s*|[ \\t]+)(?:(?:Bearer|Basic)[ \\t]+)?)([^\\s,;}]+)(\\s*)$`,
    "i",
  );
  return withClassifiedValues.replace(prefixedSecret, (match, prefix, credential, suffix) =>
    isSafeSecretReference(credential) ? match : `${prefix}${marker}${suffix}`,
  );
}

export function redactSensitiveData(value, secretValues = []) {
  const marker = safeRedactionMarker(secretValues);
  const classifiedValueKey = /^(?:example|default|value|valor|sample|fixture)$/i;
  const visit = (item, classifiedField = false) => {
    if (typeof item === "string") {
      const redacted = redactString(item, secretValues, marker);
      return classifiedField ? redactClassifiedFieldText(redacted, marker) : redacted;
    }
    if (Array.isArray(item)) return item.map((nested) => visit(nested, classifiedField));
    if (!item || typeof item !== "object") return item;
    const sensitiveDescriptor =
      typeof item.name === "string" &&
      (isSensitiveKey(item.name) || item.secret === true || item.attributes?.secret === true);
    return Object.fromEntries(
      Object.entries(item).map(([key, nested]) => {
        const insideSensitiveDescriptor = classifiedField || sensitiveDescriptor;
        const sensitivityFlag =
          normalizedSecretKey(key) === "secret" &&
          (typeof nested === "boolean" || /^(?:true|false)$/i.test(String(nested)));
        return [
          key,
          insideSensitiveDescriptor && classifiedValueKey.test(key) && nested !== null && nested !== undefined
            ? marker
            : isSensitiveKey(key) && nested !== null && nested !== undefined && nested !== "" && !sensitivityFlag
            ? marker
            : visit(nested, insideSensitiveDescriptor),
        ];
      }),
    );
  };
  return visit(value);
}

export function toPosix(value) {
  return value.split(path.sep).join("/");
}

export function lineAt(text, index) {
  return text.slice(0, index).split(/\r?\n/).length;
}

export function resolveInside(root, target, label = "caminho") {
  const resolved = path.resolve(root, target);
  const relative = path.relative(root, resolved);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error(`${label} fora do projeto não permitido: ${target}`);
  }
  return resolved;
}

async function nearestExistingPath(target) {
  let current = path.resolve(target);
  while (true) {
    try {
      await fs.lstat(current);
      return current;
    } catch {
      const parent = path.dirname(current);
      if (parent === current) throw new Error(`Nenhum ancestral existente para ${target}.`);
      current = parent;
    }
  }
}

export async function assertRealPathInside(root, target, label = "caminho") {
  const rootReal = await fs.realpath(root);
  const existing = await nearestExistingPath(target);
  const existingReal = await fs.realpath(existing);
  if (!isInsideProject(rootReal, existingReal)) {
    throw new Error(`${label} atravessa symlink/junction para fora do projeto: ${target}`);
  }
  return path.resolve(target);
}

async function isFile(filePath) {
  try {
    return (await fs.stat(filePath)).isFile();
  } catch {
    return false;
  }
}

function cypressRootFor(sourceDir, projectRoot) {
  let current = path.resolve(sourceDir);
  const boundary = path.resolve(projectRoot);
  while (current === boundary || !path.relative(boundary, current).startsWith("..")) {
    if (path.basename(current).toLowerCase() === "cypress") return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

async function relevantSchemaFiles(projectRoot, sourceDir) {
  const cypressRoot = cypressRootFor(sourceDir, projectRoot);
  if (!cypressRoot) return [];
  const api = path.basename(sourceDir);
  const schemaRoot = path.join(cypressRoot, "fixtures", "schemas");
  const candidates = [
    `${api}.schema.json`,
    `${api}-lista.schema.json`,
    "erro.schema.json",
    "erro-validacao.schema.json",
  ].map((name) => path.join(schemaRoot, name));
  const selected = [];
  for (const candidate of candidates) {
    if (await isFile(candidate)) selected.push(candidate);
  }
  return selected;
}

export async function isDirectory(dirPath) {
  try {
    return (await fs.stat(dirPath)).isDirectory();
  } catch {
    return false;
  }
}

export async function collectFiles(dirPath) {
  const entries = await fs.readdir(dirPath, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (["node_modules", ".git"].includes(entry.name)) continue;
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFiles(fullPath)));
    if (entry.isFile()) files.push(fullPath);
  }
  return files;
}

function catalogCandidates(projectRoot, explicitPath) {
  if (explicitPath) return [path.resolve(projectRoot, explicitPath)];
  return [
    path.resolve(SCRIPT_DIR, "..", "assets", "catalogo-testes.json"),
    path.resolve(projectRoot, ".agents", "skills", "qa-api", "assets", "catalogo-testes.json"),
    path.resolve(projectRoot, "skills", "qa-api", "assets", "catalogo-testes.json"),
  ];
}

function normalizeCatalogItem(item, index) {
  if (!item || typeof item !== "object" || Array.isArray(item)) {
    throw new Error(`Item ${index + 1} do catálogo deve ser um objeto.`);
  }
  const label = String(item.label ?? "").trim();
  const tag = String(item.tag ?? "").trim();
  const rawConstant = String(item.constant ?? "").trim();
  const constant = rawConstant.replace(/^CatalogoTags\./, "");
  if (!label || !/^@[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag) || !/^[A-Z][A-Z0-9_]*$/.test(constant)) {
    throw new Error(
      `Item ${index + 1} do catálogo inválido; use { label, tag: "@kebab-case", constant: "NOME_CONSTANTE" }.`,
    );
  }
  return { label, tag, constant };
}

export async function loadCatalog({ projectRoot, catalogPath }) {
  const selected = await (async () => {
    for (const candidate of catalogCandidates(projectRoot, catalogPath)) {
      if (await isFile(candidate)) return candidate;
    }
    return null;
  })();
  if (!selected) {
    throw new Error(
      "Catálogo não encontrado. Crie assets/catalogo-testes.json com " +
        '`{ "version": 1, "items": [{ "label": "...", "tag": "@...", "constant": "NOME" }] }`.',
    );
  }

  let document;
  try {
    document = JSON.parse(await fs.readFile(selected, "utf8"));
  } catch (error) {
    throw new Error(`Catálogo JSON inválido em ${selected}: ${error.message}`);
  }
  const legacyArray = Array.isArray(document);
  const items = legacyArray ? document : document?.items;
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error('Catálogo deve conter `{ "version": 1, "items": [...] }`.');
  }
  if (!legacyArray && document.version !== 1) {
    throw new Error(`Versão de catálogo não suportada: ${String(document.version)}. Esperada: 1.`);
  }
  const normalized = items.map(normalizeCatalogItem);
  const constants = new Set();
  const tags = new Set();
  for (const item of normalized) {
    if (constants.has(item.constant)) throw new Error(`Constante duplicada no catálogo: ${item.constant}.`);
    if (tags.has(item.tag)) throw new Error(`Tag duplicada no catálogo: ${item.tag}.`);
    constants.add(item.constant);
    tags.add(item.tag);
  }
  return {
    version: legacyArray ? 0 : 1,
    legacyArray,
    path: selected,
    items: normalized,
    constants,
    tags,
  };
}

function skipQuoted(text, start, quote) {
  let cursor = start + 1;
  while (cursor < text.length) {
    if (text[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (text[cursor] === quote) return cursor + 1;
    cursor += 1;
  }
  return text.length;
}

function skipComment(text, start) {
  if (text[start + 1] === "/") {
    const end = text.indexOf("\n", start + 2);
    return end === -1 ? text.length : end;
  }
  if (text[start + 1] === "*") {
    const end = text.indexOf("*/", start + 2);
    return end === -1 ? text.length : end + 2;
  }
  return start + 1;
}

function isRegexLiteralStart(text, start) {
  if (text[start] !== "/" || ["/", "*"].includes(text[start + 1])) return false;
  let cursor = start - 1;
  while (cursor >= 0 && /\s/.test(text[cursor])) cursor -= 1;
  if (cursor < 0) return true;
  if (/[([{,:;=!?&|+\-*%^~<>]/.test(text[cursor])) return true;
  const prefix = text.slice(Math.max(0, cursor - 20), cursor + 1);
  return /\b(?:return|case|throw|delete|void|typeof|instanceof|in|of|yield|await)$/.test(prefix);
}

function skipRegexLiteral(text, start) {
  let cursor = start + 1;
  let inCharacterClass = false;
  while (cursor < text.length) {
    if (text[cursor] === "\\") {
      cursor += 2;
      continue;
    }
    if (text[cursor] === "[") inCharacterClass = true;
    else if (text[cursor] === "]") inCharacterClass = false;
    else if (text[cursor] === "/" && !inCharacterClass) {
      cursor += 1;
      while (/[A-Za-z]/.test(text[cursor] ?? "")) cursor += 1;
      return cursor;
    }
    if (["\n", "\r"].includes(text[cursor])) return cursor;
    cursor += 1;
  }
  return text.length;
}

export function maskCommentsAndStrings(text) {
  const output = [...text];
  let cursor = 0;
  while (cursor < text.length) {
    const char = text[cursor];
    const next = text[cursor + 1];
    let end = cursor + 1;
    if (["'", '"', "`"].includes(char)) end = skipQuoted(text, cursor, char);
    else if (char === "/" && ["/", "*"].includes(next)) end = skipComment(text, cursor);
    else if (char === "/" && isRegexLiteralStart(text, cursor)) end = skipRegexLiteral(text, cursor);
    else {
      cursor += 1;
      continue;
    }
    for (let index = cursor; index < end; index += 1) {
      if (output[index] !== "\n" && output[index] !== "\r") output[index] = " ";
    }
    cursor = end;
  }
  return output.join("");
}

function findMatching(text, openIndex, openChar = "(", closeChar = ")") {
  let depth = 0;
  let cursor = openIndex;
  while (cursor < text.length) {
    const char = text[cursor];
    if (["'", '"', "`"].includes(char)) {
      cursor = skipQuoted(text, cursor, char);
      continue;
    }
    if (char === "/" && ["/", "*"].includes(text[cursor + 1])) {
      cursor = skipComment(text, cursor);
      continue;
    }
    if (char === "/" && isRegexLiteralStart(text, cursor)) {
      cursor = skipRegexLiteral(text, cursor);
      continue;
    }
    if (char === openChar) depth += 1;
    if (char === closeChar) {
      depth -= 1;
      if (depth === 0) return cursor;
    }
    cursor += 1;
  }
  return -1;
}

function splitTopLevelArguments(text, offset) {
  const parts = [];
  let start = 0;
  let cursor = 0;
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  while (cursor < text.length) {
    const char = text[cursor];
    if (["'", '"', "`"].includes(char)) {
      cursor = skipQuoted(text, cursor, char);
      continue;
    }
    if (char === "/" && ["/", "*"].includes(text[cursor + 1])) {
      cursor = skipComment(text, cursor);
      continue;
    }
    if (char === "/" && isRegexLiteralStart(text, cursor)) {
      cursor = skipRegexLiteral(text, cursor);
      continue;
    }
    if (pairs[char]) stack.push(pairs[char]);
    else if (stack.at(-1) === char) stack.pop();
    else if (char === "," && stack.length === 0) {
      const raw = text.slice(start, cursor);
      const leadingWhitespace = raw.search(/\S/);
      parts.push({
        text: raw.trim(),
        index: offset + start + (leadingWhitespace === -1 ? 0 : leadingWhitespace),
      });
      start = cursor + 1;
    }
    cursor += 1;
  }
  const raw = text.slice(start);
  const leadingWhitespace = raw.search(/\S/);
  parts.push({
    text: raw.trim(),
    index: offset + start + (leadingWhitespace === -1 ? 0 : leadingWhitespace),
  });
  return parts;
}

function firstLiteral(text) {
  for (let cursor = 0; cursor < text.length; cursor += 1) {
    if (!["'", '"', "`"].includes(text[cursor])) continue;
    const end = skipQuoted(text, cursor, text[cursor]);
    return text.slice(cursor + 1, end - 1).replace(/\\([\\'"`])/g, "$1").trim();
  }
  return "(teste sem título literal)";
}

function tagsExpression(config) {
  const masked = maskCommentsAndStrings(config);
  const match = /\btags\s*:/.exec(masked);
  if (!match) return "";
  let start = match.index + match[0].length;
  while (/\s/.test(config[start] ?? "")) start += 1;
  if (config[start] === "[") {
    const end = findMatching(config, start, "[", "]");
    return end === -1 ? config.slice(start) : config.slice(start, end + 1);
  }
  if (["'", '"', "`"].includes(config[start])) {
    return config.slice(start, skipQuoted(config, start, config[start]));
  }
  let end = start;
  let depth = 0;
  while (end < config.length) {
    if (["(", "[", "{"].includes(config[end])) depth += 1;
    if ([")", "]", "}"].includes(config[end])) {
      if (depth === 0) break;
      depth -= 1;
    }
    if (config[end] === "," && depth === 0) break;
    end += 1;
  }
  return config.slice(start, end).trim();
}

function findMatchingBackward(text, closeIndex, openChar = "[", closeChar = "]") {
  let depth = 0;
  for (let cursor = closeIndex; cursor >= 0; cursor -= 1) {
    if (text[cursor] === closeChar) depth += 1;
    if (text[cursor] === openChar) {
      depth -= 1;
      if (depth === 0) return cursor;
    }
  }
  return -1;
}

function callbackBinding(content, openParen, closeParen) {
  const callback = maskCommentsOnly(content.slice(openParen + 1, closeParen));
  let cursor = 0;
  while (/\s/.test(callback[cursor] ?? "")) cursor += 1;
  if (/^async\b/.test(callback.slice(cursor))) {
    cursor += "async".length;
    while (/\s/.test(callback[cursor] ?? "")) cursor += 1;
  }

  let parameters = "";
  if (callback[cursor] === "(") {
    const parametersEnd = findMatching(callback, cursor);
    if (parametersEnd === -1) return null;
    parameters = callback.slice(cursor + 1, parametersEnd).trim();
    cursor = parametersEnd + 1;
  } else {
    const identifier = /^[A-Za-z_$][\w$]*/.exec(callback.slice(cursor));
    if (!identifier) return null;
    parameters = identifier[0];
    cursor += identifier[0].length;
  }
  while (/\s/.test(callback[cursor] ?? "")) cursor += 1;
  if (callback.slice(cursor, cursor + 2) !== "=>") return null;
  const bodyStart = openParen + 1 + cursor + 2;
  if (!parameters) return { kind: "none", bodyStart };

  if (parameters.startsWith("{")) {
    const destructuredEnd = findMatching(parameters, 0, "{", "}");
    if (destructuredEnd !== parameters.length - 1) return null;
    const destructured = parameters.slice(1, -1);
    const localToProperty = new Map();
    const propertyDefaults = new Map();
    const parts = splitTopLevelArguments(destructured, 0)
      .map((item) => item.text.trim())
      .filter(Boolean);
    for (const part of parts) {
      const match = /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?(?:\s*=\s*([\s\S]+))?$/.exec(part);
      if (!match) return null;
      const property = match[1];
      localToProperty.set(match[2] ?? property, property);
      if (match[3]) propertyDefaults.set(property, staticLiteral(match[3]) ?? { kind: "dynamic" });
    }
    return { kind: "destructured", localToProperty, propertyDefaults, bodyStart };
  }
  return /^[A-Za-z_$][\w$]*$/.test(parameters)
    ? { kind: "identifier", name: parameters, bodyStart }
    : null;
}

function regexEscape(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function localConstArrayContext(content, masked, receiverEnd, forEachIndex, binding) {
  let receiverStart = receiverEnd;
  while (receiverStart >= 0 && /[A-Za-z0-9_$]/.test(masked[receiverStart])) receiverStart -= 1;
  receiverStart += 1;
  const receiver = masked.slice(receiverStart, receiverEnd + 1);
  if (!/^[A-Za-z_$][\w$]*$/.test(receiver) || masked[receiverStart - 1] === ".") return null;

  const escaped = regexEscape(receiver);
  const identifierPattern = `(?<![A-Za-z0-9_$])${escaped}(?![A-Za-z0-9_$])`;
  const declarationPattern = new RegExp(`\\bconst\\s+${escaped}(?![A-Za-z0-9_$])\\s*=\\s*\\[`, "g");
  const declarations = [...masked.matchAll(declarationPattern)];
  const uses = [...masked.matchAll(new RegExp(identifierPattern, "g"))];
  if (declarations.length !== 1 || uses.length !== 2) return null;

  const declaration = declarations[0];
  const openIndex = masked.indexOf("[", declaration.index);
  const closeIndex = openIndex === -1 ? -1 : findMatching(content, openIndex, "[", "]");
  if (closeIndex === -1 || closeIndex >= receiverStart || declaration.index >= forEachIndex) return null;
  const betweenDeclarationAndUse = maskCommentsOnly(content.slice(closeIndex + 1, receiverStart));
  const explicitlyTerminated = /^\s*;\s*$/.test(betweenDeclarationAndUse);
  const terminatedByAsi = /^[ \t]*(?:\r?\n)[\s]*$/.test(betweenDeclarationAndUse);
  if (!explicitlyTerminated && !terminatedByAsi) return null;
  return {
    arrayText: content.slice(openIndex + 1, closeIndex),
    arrayOffset: openIndex + 1,
    receiverStart,
    binding,
    evidence: "data-driven-local-const-array",
  };
}

function dataDrivenContext(content, masked, testIndex) {
  const unsupportedIterator = unsupportedIteratorContext(content, masked, testIndex);
  if (unsupportedIterator) return unsupportedIterator;

  const candidates = [];
  for (const match of masked.matchAll(/\.\s*forEach\s*\(/g)) {
    const openParen = masked.indexOf("(", match.index);
    const closeParen = openParen === -1 ? -1 : findMatching(content, openParen);
    if (closeParen === -1 || testIndex < openParen || testIndex > closeParen) continue;
    candidates.push({ matchIndex: match.index, openParen });
  }
  if (candidates.length > 1) {
    return {
      status: "nested-data-driven-unresolved",
      evidence: "data-driven-nested-unresolved",
    };
  }
  if (candidates.length === 0) return null;
  const candidate = candidates[0];
  const callbackClose = findMatching(content, candidate.openParen);
  const binding = callbackBinding(content, candidate.openParen, callbackClose);
  if (!binding) {
    return {
      status: "data-driven-unresolved",
      evidence: "data-driven-callback-unresolved",
    };
  }
  if (!directCallbackTest(masked, binding.bodyStart, testIndex)) {
    return {
      status: "data-driven-unresolved",
      evidence: "data-driven-callback-prelude-unresolved",
      binding,
    };
  }

  let receiverEnd = candidate.matchIndex - 1;
  while (receiverEnd >= 0 && /\s/.test(masked[receiverEnd])) receiverEnd -= 1;
  if (masked[receiverEnd] !== "]") {
    const localConst = localConstArrayContext(content, masked, receiverEnd, candidate.matchIndex, binding);
    if (localConst) {
      if (!standaloneDataDrivenInvocation(content, masked, localConst.receiverStart, candidate.matchIndex)) {
        return {
          status: "data-driven-unresolved",
          evidence: "data-driven-conditional-invocation",
          binding,
        };
      }
      return localConst;
    }
    return {
      status: "data-driven-unresolved",
      evidence: "data-driven-nonliteral-unresolved",
      binding,
    };
  }
  const openIndex = findMatchingBackward(masked, receiverEnd, "[", "]");
  if (openIndex === -1) {
    return {
      status: "data-driven-unresolved",
      evidence: "data-driven-callback-unresolved",
      binding,
    };
  }
  if (!standaloneDataDrivenInvocation(content, masked, openIndex, candidate.matchIndex)) {
    return {
      status: "data-driven-unresolved",
      evidence: "data-driven-conditional-invocation",
      binding,
    };
  }
  return {
    arrayText: content.slice(openIndex + 1, receiverEnd),
    arrayOffset: openIndex + 1,
    binding,
    evidence: "data-driven-inline-array",
  };
}

function directCallbackTest(masked, bodyStart, testIndex) {
  let prefix = masked.slice(bodyStart, testIndex).trim();
  if (prefix.startsWith("{")) prefix = prefix.slice(1).trim();
  return prefix.length === 0;
}

function standaloneDataDrivenInvocation(content, masked, receiverStart, forEachIndex) {
  let previous = receiverStart - 1;
  while (/\s/.test(masked[previous] ?? "")) previous -= 1;
  if (previous >= 0 && ![";", "{", "}"].includes(masked[previous])) return false;
  return (
    !insideConditionalControl(content, masked, forEachIndex) &&
    directRegistrationScope(content, masked, receiverStart)
  );
}

function suiteBodyRanges(content, masked) {
  const ranges = [];
  const pattern = /\b(?:(?:describe|context)(?:\s*\.\s*(?:skip|only))?|xdescribe|fdescribe)\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const openParen = masked.indexOf("(", match.index);
    const closeParen = openParen === -1 ? -1 : findMatching(content, openParen);
    if (closeParen === -1) continue;
    const args = splitTopLevelArguments(content.slice(openParen + 1, closeParen), openParen + 1);
    const callback = args.at(-1);
    if (!callback) continue;
    const callbackMasked = maskCommentsAndStrings(callback.text);
    const arrow = callbackMasked.indexOf("=>");
    const functionKeyword = /\bfunction\b/.exec(callbackMasked)?.index ?? -1;
    const searchFrom = arrow === -1 ? functionKeyword : arrow + 2;
    if (searchFrom === -1) continue;
    const localBodyStart = callbackMasked.indexOf("{", searchFrom);
    if (localBodyStart === -1) continue;
    const bodyStart = callback.index + localBodyStart;
    const bodyEnd = findMatching(content, bodyStart, "{", "}");
    if (bodyEnd !== -1) ranges.push({ callStart: match.index, start: bodyStart, end: bodyEnd });
  }
  return ranges;
}

function braceDepth(masked, start, end) {
  let depth = 0;
  for (let cursor = start; cursor < end; cursor += 1) {
    if (masked[cursor] === "{") depth += 1;
    if (masked[cursor] === "}") depth -= 1;
  }
  return depth;
}

function directRegistrationScope(content, masked, receiverStart) {
  const suites = suiteBodyRanges(content, masked);
  const containingSuite = suites
    .filter((range) => receiverStart > range.start && receiverStart < range.end)
    .sort((left, right) => right.start - left.start)[0];
  if (containingSuite) {
    return (
      braceDepth(masked, containingSuite.start + 1, receiverStart) === 0 &&
      directlyRegisteredSuite(masked, suites, containingSuite)
    );
  }
  return braceDepth(masked, 0, receiverStart) === 0;
}

function directlyRegisteredSuite(masked, suites, suite) {
  let previous = suite.callStart - 1;
  while (/\s/.test(masked[previous] ?? "")) previous -= 1;
  if (previous >= 0 && ![";", "{", "}"].includes(masked[previous])) return false;

  const parent = suites
    .filter((candidate) =>
      candidate !== suite && suite.callStart > candidate.start && suite.callStart < candidate.end)
    .sort((left, right) => right.start - left.start)[0];
  if (parent) {
    return (
      braceDepth(masked, parent.start + 1, suite.callStart) === 0 &&
      directlyRegisteredSuite(masked, suites, parent)
    );
  }
  return braceDepth(masked, 0, suite.callStart) === 0;
}

function insideConditionalControl(content, masked, targetIndex) {
  const parameterized = /\b(?:if|switch|catch|with)\s*\(/g;
  for (const match of masked.matchAll(parameterized)) {
    const openParen = masked.indexOf("(", match.index);
    const closeParen = openParen === -1 ? -1 : findMatching(content, openParen);
    if (closeParen === -1) continue;
    let bodyStart = closeParen + 1;
    while (/\s/.test(masked[bodyStart] ?? "")) bodyStart += 1;
    const bodyEnd = loopBodyEnd(content, masked, bodyStart);
    if (bodyEnd !== -1 && targetIndex >= bodyStart && targetIndex <= bodyEnd) return true;
  }

  const blockOnly = /\b(?:else|try|finally)\b/g;
  for (const match of masked.matchAll(blockOnly)) {
    let bodyStart = match.index + match[0].length;
    while (/\s/.test(masked[bodyStart] ?? "")) bodyStart += 1;
    const bodyEnd = loopBodyEnd(content, masked, bodyStart);
    if (bodyEnd !== -1 && targetIndex >= bodyStart && targetIndex <= bodyEnd) return true;
  }
  return false;
}

function unsupportedIteratorContext(content, masked, testIndex) {
  const visible = maskCommentsOnly(content);
  const alternativeIteratorPattern = new RegExp(
    String.raw`(?:\.\s*forEach\s*(?:\?\.\s*|\.\s*(?:call|apply)\s*)|\[\s*["'](?:forEach|map|flatMap|filter|reduce|reduceRight|some|every|find|findIndex|each|times)["']\s*\]\s*(?:\?\.\s*)?)\(`,
    "g",
  );
  for (const match of visible.matchAll(alternativeIteratorPattern)) {
    const openParen = match.index + match[0].lastIndexOf("(");
    const closeParen = findMatching(content, openParen);
    if (closeParen !== -1 && testIndex > openParen && testIndex < closeParen) {
      return {
        status: "data-driven-unresolved",
        evidence: "data-driven-unsupported-iterator",
      };
    }
  }

  const iteratorPattern = /\.\s*(?:map|flatMap|filter|reduce|reduceRight|some|every|find|findIndex|each|times)\s*\(/g;
  for (const match of masked.matchAll(iteratorPattern)) {
    const openParen = masked.indexOf("(", match.index);
    const closeParen = openParen === -1 ? -1 : findMatching(content, openParen);
    if (closeParen !== -1 && testIndex > openParen && testIndex < closeParen) {
      return {
        status: "data-driven-unresolved",
        evidence: "data-driven-unsupported-iterator",
      };
    }
  }

  const loopPattern = /\b(?:for|while)\s*\(/g;
  for (const match of masked.matchAll(loopPattern)) {
    const openParen = masked.indexOf("(", match.index);
    const closeParen = openParen === -1 ? -1 : findMatching(content, openParen);
    if (closeParen === -1) continue;
    let bodyStart = closeParen + 1;
    while (/\s/.test(masked[bodyStart] ?? "")) bodyStart += 1;
    const bodyEnd = loopBodyEnd(content, masked, bodyStart);
    if (bodyEnd !== -1 && testIndex >= bodyStart && testIndex <= bodyEnd) {
      return {
        status: "data-driven-unresolved",
        evidence: "data-driven-unsupported-loop",
      };
    }
  }

  const doPattern = /\bdo\b/g;
  for (const match of masked.matchAll(doPattern)) {
    let bodyStart = match.index + match[0].length;
    while (/\s/.test(masked[bodyStart] ?? "")) bodyStart += 1;
    const bodyEnd = loopBodyEnd(content, masked, bodyStart);
    if (bodyEnd !== -1 && testIndex >= bodyStart && testIndex <= bodyEnd) {
      return {
        status: "data-driven-unresolved",
        evidence: "data-driven-unsupported-loop",
      };
    }
  }
  return null;
}

function loopBodyEnd(content, masked, bodyStart) {
  if (masked[bodyStart] === "{") return findMatching(content, bodyStart, "{", "}");
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  for (let cursor = bodyStart; cursor < masked.length; cursor += 1) {
    const char = masked[cursor];
    if (pairs[char]) stack.push(pairs[char]);
    else if (stack.at(-1) === char) stack.pop();
    else if (stack.length === 0 && char === ";") return cursor;
    else if (stack.length === 0 && char === "}") return cursor - 1;
  }
  return -1;
}

function topLevelColon(text) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  for (let cursor = 0; cursor < text.length; cursor += 1) {
    const char = text[cursor];
    if (["'", '"', "`"].includes(char)) {
      cursor = skipQuoted(text, cursor, char) - 1;
      continue;
    }
    if (char === "/" && ["/", "*"].includes(text[cursor + 1])) {
      cursor = skipComment(text, cursor) - 1;
      continue;
    }
    if (pairs[char]) stack.push(pairs[char]);
    else if (stack.at(-1) === char) stack.pop();
    else if (char === ":" && stack.length === 0) return cursor;
  }
  return -1;
}

function staticLiteral(expression) {
  const value = expression.trim();
  if (!value) return null;
  if (["'", '"', "`"].includes(value[0])) {
    const end = skipQuoted(value, 0, value[0]);
    if (end !== value.length || (value[0] === "`" && value.includes("${"))) return null;
    return { kind: "scalar", value: decodedLiteral(value.slice(1, -1)) };
  }
  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(value)) return { kind: "scalar", value: Number(value) };
  if (/^(?:true|false)$/.test(value)) return { kind: "scalar", value: value === "true" };
  if (value === "null") return { kind: "scalar", value: null };
  const catalog = /^CatalogoTags\s*\.\s*([A-Z][A-Z0-9_]*)$/.exec(value);
  if (catalog) return { kind: "catalog", value: catalog[1] };
  return null;
}

function tagElements(tagsConfig) {
  const expression = maskCommentsOnly(tagsConfig).trim();
  if (!expression) return [];
  if (!expression.startsWith("[")) return [expression];
  const close = findMatching(expression, 0, "[", "]");
  if (close !== expression.length - 1) return [expression];
  return splitTopLevelArguments(expression.slice(1, -1), 1)
    .map((item) => item.text.trim())
    .filter(Boolean);
}

function staticCatalogTag(expression) {
  return /^CatalogoTags\s*\.\s*([A-Z][A-Z0-9_]*)$/.exec(expression.trim())?.[1] ?? "";
}

function staticTagLiteral(expression) {
  const parsed = staticLiteral(expression);
  return parsed?.kind === "scalar" && typeof parsed.value === "string" && parsed.value.startsWith("@")
    ? parsed.value
    : "";
}

function exactDynamicRuleExpression(expression) {
  return /^`@regra:\$\{\s*([^{}]+?)\s*\}`$/.exec(expression.trim())?.[1] ?? "";
}

function objectLiteralValues(objectText, objectOffset) {
  const normalized = maskCommentsOnly(objectText);
  const trimmed = normalized.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return null;
  const values = new Map();
  const innerStart = normalized.indexOf("{") + 1;
  const inner = normalized.slice(innerStart, normalized.lastIndexOf("}"));
  for (const property of splitTopLevelArguments(inner, objectOffset + innerStart)) {
    if (!property.text) continue;
    const colon = topLevelColon(property.text);
    if (colon === -1) return null;
    const rawKey = property.text.slice(0, colon).trim();
    const key = rawKey.replace(/^(['"])([\s\S]*)\1$/, "$2");
    if (!/^[A-Za-z_$][\w$]*$/.test(key) || values.has(key)) return null;
    const parsed = staticLiteral(property.text.slice(colon + 1));
    values.set(key, parsed ?? { kind: "dynamic" });
  }
  return values;
}

function literalDataCases(context, content) {
  if (!context || context.status) return null;
  const items = splitTopLevelArguments(context.arrayText, context.arrayOffset).filter((item) => item.text);
  if (items.length === 0) return [];
  const cases = items.map((item, index) => ({
    id: `case-${String(index + 1).padStart(2, "0")}`,
    line: lineAt(content, item.index),
    values: objectLiteralValues(item.text, item.index),
  }));
  return cases.every((item) => item.values) ? cases : null;
}

function bindingProperty(expression, binding) {
  const candidate = expression.trim();
  const bare = /^([A-Za-z_$][\w$]*)$/.exec(candidate);
  if (bare && binding?.kind === "destructured") return binding.localToProperty.get(bare[1]) ?? "";
  const member = /^([A-Za-z_$][\w$]*)\s*\.\s*([A-Za-z_$][\w$]*)$/.exec(candidate);
  if (member && binding?.kind === "identifier" && member[1] === binding.name) return member[2];
  return "";
}

function conditionalSpreadTag(expression, binding) {
  const match = /^\.\.\.\(\s*([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)?)\s*\?\s*\[\s*(["'`])(@[^\s"'`,}\]]+)\2\s*\]\s*:\s*\[\s*\]\s*\)$/.exec(
    expression.trim(),
  );
  if (!match) return null;
  const property = bindingProperty(match[1], binding);
  return property ? { property, tag: match[3] } : null;
}

function resolvedConditionalTags(descriptors, values, binding) {
  const tags = [];
  for (const descriptor of descriptors) {
    const parsed = values.has(descriptor.property)
      ? values.get(descriptor.property)
      : binding?.propertyDefaults?.get(descriptor.property) ?? { kind: "scalar", value: false };
    if (parsed?.kind !== "scalar" || typeof parsed.value !== "boolean") return null;
    if (parsed.value) tags.push(descriptor.tag);
  }
  return tags;
}

function dynamicCatalogBindings(elements, binding, hasStaticCatalog) {
  let expressions = elements.filter(
    (item) =>
      !staticCatalogTag(item) &&
      !staticTagLiteral(item) &&
      !item.includes("@regra:") &&
      !conditionalSpreadTag(item, binding),
  );
  if (hasStaticCatalog) {
    expressions = expressions.filter((item) => Boolean(bindingProperty(item, binding)));
  }
  const properties = expressions.map((item) => bindingProperty(item, binding));
  return {
    dynamic: expressions.length > 0,
    properties: properties.filter(Boolean),
    resolvable: properties.every(Boolean),
  };
}

function expandDataDrivenTitle(title, values, binding) {
  return title.replace(/\$\{\s*([^{}]+?)\s*\}/g, (original, expression) => {
    const property = bindingProperty(expression, binding);
    const parsed = values.get(property || expression.trim());
    if (parsed?.kind === "scalar") return String(parsed.value);
    const conditional = conditionalTitleDescriptor(expression, binding);
    if (!conditional) return original;
    const condition = values.has(conditional.property)
      ? values.get(conditional.property)
      : binding?.propertyDefaults?.get(conditional.property);
    return condition?.kind === "scalar" && typeof condition.value === "boolean"
      ? condition.value
        ? conditional.whenTrue
        : conditional.whenFalse
      : original;
  });
}

function topLevelConditionalParts(expression) {
  const stack = [];
  const pairs = { "(": ")", "[": "]", "{": "}" };
  let question = -1;
  for (let cursor = 0; cursor < expression.length; cursor += 1) {
    const char = expression[cursor];
    if (["'", '"', "`"].includes(char)) {
      cursor = skipQuoted(expression, cursor, char) - 1;
      continue;
    }
    if (pairs[char]) stack.push(pairs[char]);
    else if (stack.at(-1) === char) stack.pop();
    else if (stack.length === 0 && char === "?" && question === -1) question = cursor;
    else if (stack.length === 0 && char === ":" && question !== -1) {
      return {
        condition: expression.slice(0, question),
        whenTrue: expression.slice(question + 1, cursor),
        whenFalse: expression.slice(cursor + 1),
      };
    }
  }
  return null;
}

function conditionalTitleDescriptor(expression, binding) {
  const parts = topLevelConditionalParts(expression);
  if (!parts) return null;
  const property = bindingProperty(parts.condition, binding);
  const whenTrue = staticLiteral(parts.whenTrue);
  const whenFalse = staticLiteral(parts.whenFalse);
  if (
    !property ||
    whenTrue?.kind !== "scalar" ||
    typeof whenTrue.value !== "string" ||
    whenFalse?.kind !== "scalar" ||
    typeof whenFalse.value !== "string"
  ) return null;
  return { property, whenTrue: whenTrue.value, whenFalse: whenFalse.value };
}

function pureDataDrivenTitle(expression, binding) {
  const value = maskCommentsOnly(expression).trim();
  if (!["'", '"', "`"].includes(value[0])) return false;
  if (skipQuoted(value, 0, value[0]) !== value.length) return false;
  if (value[0] !== "`") return true;

  const inner = value.slice(1, -1);
  let invalid = false;
  const withoutInterpolations = inner.replace(/\$\{([^{}]+)\}/g, (original, candidate) => {
    if (!bindingProperty(candidate, binding) && !conditionalTitleDescriptor(candidate, binding)) invalid = true;
    return "";
  });
  return !invalid && !withoutInterpolations.includes("${");
}

function pureStaticConfigValue(expression) {
  const value = maskCommentsOnly(expression).trim();
  if (!value) return false;
  if (staticLiteral(value)) return true;

  if (value.startsWith("[") && findMatching(value, 0, "[", "]") === value.length - 1) {
    return splitTopLevelArguments(value.slice(1, -1), 1)
      .filter((item) => item.text)
      .every((item) => pureStaticConfigValue(item.text));
  }

  if (value.startsWith("{") && findMatching(value, 0, "{", "}") === value.length - 1) {
    return splitTopLevelArguments(value.slice(1, -1), 1)
      .filter((item) => item.text)
      .every((property) => {
        const colon = topLevelColon(property.text);
        if (colon === -1) return false;
        const rawKey = property.text.slice(0, colon).trim();
        const key = rawKey.replace(/^(['"])([\s\S]*)\1$/, "$2");
        return /^[A-Za-z_$][\w$]*$/.test(key) && pureStaticConfigValue(property.text.slice(colon + 1));
      });
  }
  return false;
}

function pureDataDrivenConfig(config, tagsConfig) {
  const value = maskCommentsOnly(config).trim();
  if (!value.startsWith("{") || findMatching(value, 0, "{", "}") !== value.length - 1) return false;
  let tagProperties = 0;
  for (const property of splitTopLevelArguments(value.slice(1, -1), 1).filter((item) => item.text)) {
    const colon = topLevelColon(property.text);
    if (colon === -1) return false;
    const rawKey = property.text.slice(0, colon).trim();
    const key = rawKey.replace(/^(['"])([\s\S]*)\1$/, "$2");
    if (!/^[A-Za-z_$][\w$]*$/.test(key)) return false;
    const propertyValue = property.text.slice(colon + 1).trim();
    if (key === "tags") {
      tagProperties += 1;
      if (propertyValue !== maskCommentsOnly(tagsConfig).trim()) return false;
    } else if (!pureStaticConfigValue(propertyValue)) {
      return false;
    }
  }
  return tagProperties === 1;
}

function pureDataDrivenRegistration(title, config, tagsConfig, binding) {
  return pureDataDrivenTitle(title, binding) && pureDataDrivenConfig(config, tagsConfig);
}

function suiteCallRanges(content, masked) {
  const ranges = [];
  const pattern = /\b(?:(describe|context)\s*\.\s*(skip|only)|(xdescribe|fdescribe))\s*\(/g;
  for (const match of masked.matchAll(pattern)) {
    const openIndex = match.index + match[0].lastIndexOf("(");
    const closeIndex = findMatching(content, openIndex);
    if (closeIndex === -1) continue;
    const shorthand = match[3] ?? "";
    ranges.push({
      start: match.index,
      end: closeIndex,
      mode: match[2] === "skip" || shorthand === "xdescribe" ? "skip" : "only",
    });
  }
  return ranges;
}

function extractTests(content, relativeFile) {
  const masked = maskCommentsAndStrings(content);
  const suiteRanges = suiteCallRanges(content, masked);
  const pattern = /\b(?:(it)\s*(?:\.\s*(skip|only))?|(xit|fit))\s*\(/g;
  const tests = [];
  for (const match of masked.matchAll(pattern)) {
    const openIndex = match.index + match[0].lastIndexOf("(");
    const closeIndex = findMatching(content, openIndex);
    if (closeIndex === -1) continue;
    const args = splitTopLevelArguments(content.slice(openIndex + 1, closeIndex), openIndex + 1);
    const config = args.length >= 3 ? args[1].text : "";
    const tagsConfig = tagsExpression(config);
    const elements = tagElements(tagsConfig);
    const staticCatalogConstants = elements.map(staticCatalogTag).filter(Boolean);
    const staticTags = elements.map(staticTagLiteral).filter(Boolean);
    const staticRuleTags = staticTags
      .filter((tag) => tag.startsWith("@regra:"))
      .map((tag) => tag.slice("@regra:".length));
    const context = dataDrivenContext(content, masked, match.index);
    if (
      context &&
      !context.status &&
      !pureDataDrivenRegistration(args[0]?.text ?? "", config, tagsConfig, context.binding)
    ) {
      context.status = "data-driven-unresolved";
      context.evidence = "data-driven-registration-expression-unresolved";
    }
    const conditionalTagDescriptors = elements
      .map((element) => conditionalSpreadTag(element, context?.binding))
      .filter(Boolean);
    const unresolvedAuxiliaryElements = elements.filter(
      (element) =>
        !staticCatalogTag(element) &&
        !staticTagLiteral(element) &&
        !exactDynamicRuleExpression(element) &&
        !element.includes("@regra:") &&
        !bindingProperty(element, context?.binding) &&
        !conditionalSpreadTag(element, context?.binding),
    );
    const ruleExpressions = elements.map(exactDynamicRuleExpression).filter(Boolean);
    const unprovenRuleElements = elements.filter(
      (element) =>
        element.includes("@regra:") &&
        !staticTagLiteral(element).startsWith("@regra:") &&
        !exactDynamicRuleExpression(element),
    );
    const ruleBinding =
      ruleExpressions.length === 1 && unprovenRuleElements.length === 0
        ? bindingProperty(ruleExpressions[0], context?.binding)
        : "";
    const catalogResolution = dynamicCatalogBindings(
      elements,
      context?.binding,
      staticCatalogConstants.length > 0,
    );
    const catalogBindings = catalogResolution.properties;
    const unresolvedRule = ruleExpressions.length > 0 || unprovenRuleElements.length > 0;
    const unresolvedCatalog = catalogResolution.dynamic;
    const declaredRuleTagCount = staticRuleTags.length + ruleExpressions.length + unprovenRuleElements.length;
    const shorthand = match[3] ?? "";
    const declaredMode =
      match[2] === "only" || shorthand === "fit"
        ? "only"
        : match[2] === "skip" || shorthand === "xit"
          ? "skip"
          : "active";
    const containingSuiteModes = suiteRanges
      .filter((range) => match.index > range.start && match.index < range.end)
      .map((range) => range.mode);
    const insideSkippedSuite = containingSuiteModes.includes("skip");
    const insideFocusedSuite = containingSuiteModes.includes("only");
    const base = {
      title: firstLiteral(args[0]?.text ?? ""),
      file: relativeFile,
      line: lineAt(content, match.index),
      mode: insideSkippedSuite ? "skip" : insideFocusedSuite && declaredMode === "active" ? "only" : declaredMode,
      skipSource: insideSkippedSuite ? "suite" : declaredMode === "skip" ? "test" : "",
      declarationId: `${relativeFile}:${lineAt(content, match.index)}:${match.index}`,
      catalogConstants: [...new Set(staticCatalogConstants)],
      ruleTags: [...new Set(staticRuleTags)],
      declaredRuleTagCount,
      tags: staticTags,
      hasBug: staticTags.includes("@bug"),
      hasSecurity: staticTags.includes("@seguranca"),
      dynamicRule: unresolvedRule,
      dynamicCatalog: unresolvedCatalog,
      dynamicAuxiliaryTags: unresolvedAuxiliaryElements.length > 0,
      logicalCases: [],
      source: unresolvedRule || unresolvedCatalog ? "dynamic-unresolved" : "direct",
    };

    const cases = literalDataCases(context, content);
    if (context?.status) {
      base.runtimeCaseStatus = context.status;
      base.source = context.evidence;
    }
    if (context && !context.status && cases === null) {
      base.runtimeCaseStatus = "data-driven-unresolved";
      base.source = "data-driven-inline-unresolved";
    }
    const emptyInlineDataSet = Array.isArray(cases) && cases.length === 0;
    if (emptyInlineDataSet) {
      base.runtimeCaseStatus = "empty-inline-array";
      base.source = "data-driven-empty-inline-array";
    }
    const canResolveRule =
      !unresolvedRule ||
      (ruleExpressions.length === 1 &&
        unprovenRuleElements.length === 0 &&
        ruleBinding &&
        Array.isArray(cases) &&
        cases.every((item) => item.values.get(ruleBinding)?.kind === "scalar"));
    const canResolveCatalog =
      !unresolvedCatalog ||
      (catalogResolution.resolvable &&
        Array.isArray(cases) &&
        cases.every((item) => catalogBindings.every((binding) => item.values.get(binding)?.kind === "catalog")));
    const canResolveConditionalTags =
      conditionalTagDescriptors.length === 0 ||
      (Array.isArray(cases) &&
        cases.every((item) => resolvedConditionalTags(conditionalTagDescriptors, item.values, context?.binding) !== null));
    const canResolveAuxiliaryTags = unresolvedAuxiliaryElements.length === 0;
    if (
      Array.isArray(cases) &&
      cases.length > 0 &&
      (!canResolveRule || !canResolveCatalog || !canResolveConditionalTags || !canResolveAuxiliaryTags)
    ) {
      base.runtimeCaseStatus = "data-driven-unresolved";
      base.source = "data-driven-metadata-unresolved";
    }

    if (
      Array.isArray(cases) &&
      cases.length > 0 &&
      canResolveRule &&
      canResolveCatalog &&
      canResolveConditionalTags &&
      canResolveAuxiliaryTags
    ) {
      const logicalCases = [];
      for (const item of cases) {
        const catalogConstants = [
          ...staticCatalogConstants,
          ...catalogBindings.map((binding) => item.values.get(binding).value),
        ];
        const ruleTags = [
          ...staticRuleTags,
          ...(unresolvedRule ? [String(item.values.get(ruleBinding).value)] : []),
        ];
        const title = expandDataDrivenTitle(base.title, item.values, context?.binding);
        const field = item.values.get("campo");
        const conditionalTags = resolvedConditionalTags(
          conditionalTagDescriptors,
          item.values,
          context?.binding,
        );
        const logicalCase = {
          id: item.id,
          title,
          field: field?.kind === "scalar" ? String(field.value) : "",
          line: item.line,
          tags: [
            ...staticTags,
            ...conditionalTags,
            ...catalogConstants.map((constant) => `CatalogoTags.${constant}`),
            ...ruleTags.map((rule) => `@regra:${rule}`),
          ],
          catalogTags: catalogConstants.map((constant) => `CatalogoTags.${constant}`),
          ruleTags,
          evidence: context.evidence,
        };
        logicalCases.push(logicalCase);
      }
      tests.push({
        ...base,
        dynamicRule: false,
        dynamicCatalog: false,
        logicalCases,
        source: context.evidence,
      });
    } else {
      tests.push(base);
    }
  }
  return tests;
}

function expandLogicalTests(tests) {
  return tests.flatMap((test) => {
    if (test.runtimeCaseStatus === "empty-inline-array" || test.runtimeCaseStatus?.includes("unresolved")) return [];
    if (test.logicalCases.length === 0) return [test];
    return test.logicalCases.map((logicalCase) => ({
      ...test,
      title: logicalCase.title,
      caseLine: logicalCase.line,
      catalogConstants: logicalCase.catalogTags
        .map((tag) => /^CatalogoTags\.([A-Z][A-Z0-9_]*)$/.exec(tag)?.[1] ?? "")
        .filter(Boolean),
      ruleTags: logicalCase.ruleTags,
      tags: logicalCase.tags,
      hasBug: logicalCase.tags.includes("@bug"),
      hasSecurity: logicalCase.tags.includes("@seguranca"),
      logicalCases: [logicalCase],
      runtimeCaseId: logicalCase.id,
      source: logicalCase.evidence,
    }));
  });
}

function parseKeyValues(text) {
  const values = {};
  for (const match of text.matchAll(/([A-Za-z0-9_-]+)=("[^"]*"|'[^']*'|[^\s]+)/g)) {
    values[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
  }
  return values;
}

function coerce(value) {
  if (/^-?\d+$/.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  return value;
}

function structuredDetails(details) {
  const rawAttributes = parseKeyValues(details);
  const attributes = {
    ...rawAttributes,
    ...(Object.hasOwn(rawAttributes, "secret") ? { secret: coerce(rawAttributes.secret) } : {}),
  };
  return {
    ...Object.fromEntries(Object.entries(rawAttributes).map(([key, value]) => [key, coerce(value)])),
    attributes,
  };
}

function parseCoverageNote(raw) {
  const match = /^(\S+)\s+(\S+)(?:\s+(?:--|—|-)\s*(.*))?$/.exec(raw.trim());
  const rawId = match?.[1] ?? "";
  return {
    id: rawId && !rawId.startsWith("@") ? `@${rawId}` : rawId,
    status: match?.[2] ?? "nao-informado",
    reason: (match?.[3] ?? "").trim(),
    raw,
  };
}

function structuredPermission(description) {
  const match = new RegExp(
    `^(${SECRET_KEY_SOURCE})(?:\\s*(?:=|:)\\s*|[ \\t]+)((?:(?:Bearer|Basic)[ \\t]+)?[^\\s,;}]+)\\s*$`,
    "i",
  ).exec(description.trim());
  return match ? { name: match[1], value: match[2] } : {};
}

function extractContracts(specs) {
  const contracts = [];
  for (const spec of specs) {
    for (const match of spec.content.matchAll(/\/\*\*([\s\S]*?)\*\//g)) {
      if (!/@(?:contrato|api)\b/.test(match[1])) continue;
      const id = /(?:^|\n)[ \t]*\*?[ \t]*@contrato[ \t]+(\S+)/m.exec(match[1])?.[1] ?? "";
      const endpoints = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@api[ \t]+([^\r\n]+)/gm)]
        .flatMap((item) => item[1].split("|").map((value) => value.trim()))
        .filter(Boolean);
      const summary = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@resumo[ \t]+([^\r\n]+)/gm)]
        .map((item) => item[1].trim())
        .join(" ");
      const fields = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@campo[ \t]+([^\s]+)(?:[ \t]+([^\r\n]*))?/gm)].map(
        (item) => {
          const details = (item[2] ?? "").trim();
          return { name: item[1], details, raw: `${item[1]} ${details}`.trim(), ...structuredDetails(details) };
        },
      );
      const rules = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@regra[ \t]+([^\s]+)(?:[ \t]+([^\r\n]*))?/gm)].map(
        (item) => {
          const details = (item[2] ?? "").trim();
          return {
            id: item[1],
            description: details,
            raw: `${item[1]} ${details}`.trim(),
            line: lineAt(spec.content, match.index),
            ...structuredDetails(details),
          };
        },
      );
      const permissions = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@permissao[ \t]+([^\r\n]+)/gm)].map(
        (item) => {
          const description = item[1].trim();
          return { description, raw: description, ...structuredPermission(description) };
        },
      );
      const coverageNotes = [...match[1].matchAll(/(?:^|\n)[ \t]*\*?[ \t]*@cobertura[ \t]+([^\r\n]+)/gm)].map(
        (item) => parseCoverageNote(item[1]),
      );
      contracts.push({
        file: spec.file,
        sourceFile: spec.file,
        line: lineAt(spec.content, match.index),
        id,
        summary,
        endpoints,
        fields,
        rules,
        permissions,
        coverageNotes,
      });
    }
  }
  return contracts;
}

function violation(code, message, file = "", line = 1, details = {}) {
  return { code, severity: "error", message, file, line, ...details };
}

function focusedViolations(spec) {
  const masked = maskCommentsAndStrings(spec.content);
  const propertyCalls = [...masked.matchAll(/\b(it|describe|context)\s*\.\s*only\s*\(/g)].map((match) => ({
    match,
    name: `${match[1]}.only`,
  }));
  const shorthandCalls = [...masked.matchAll(/\b(fit|fdescribe)\s*\(/g)].map((match) => ({
    match,
    name: match[1],
  }));
  return [...propertyCalls, ...shorthandCalls].map(({ match, name }) =>
    violation(
      "FOCUSED_TEST",
      `Remova ${name} antes de concluir a suíte.`,
      spec.file,
      lineAt(spec.content, match.index),
    ),
  );
}

function skippedSuiteViolations(spec) {
  const masked = maskCommentsAndStrings(spec.content);
  return [...masked.matchAll(/\b(?:(describe|context)\s*\.\s*skip|(xdescribe))\s*\(/g)].map((match) => {
    const name = match[2] || `${match[1]}.skip`;
    return violation(
      "SKIPPED_SUITE",
      `Suíte inteira desativada por ${name}; reative-a ou remova-a antes de publicar o relatório.`,
      spec.file,
      lineAt(spec.content, match.index),
    );
  });
}

function directRequestViolations(spec) {
  const masked = maskCommentsAndStrings(spec.content);
  return [...masked.matchAll(/\bcy\s*\.\s*request\s*\(/g)].map((match) =>
    violation(
      "DIRECT_CY_REQUEST",
      "Spec usa cy.request diretamente; encaminhe a chamada pelo cliente de API.",
      spec.file,
      lineAt(spec.content, match.index),
    ),
  );
}

function maskCommentsOnly(text) {
  const output = [...text];
  let cursor = 0;
  while (cursor < text.length) {
    if (["'", '"', "`"].includes(text[cursor])) {
      cursor = skipQuoted(text, cursor, text[cursor]);
      continue;
    }
    if (text[cursor] === "/" && ["/", "*"].includes(text[cursor + 1])) {
      const end = skipComment(text, cursor);
      for (let index = cursor; index < end; index += 1) {
        if (output[index] !== "\n" && output[index] !== "\r") output[index] = " ";
      }
      cursor = end;
      continue;
    }
    if (text[cursor] === "/" && isRegexLiteralStart(text, cursor)) {
      cursor = skipRegexLiteral(text, cursor);
      continue;
    }
    cursor += 1;
  }
  return output.join("");
}

function catalogBindingPresent(content) {
  const visible = maskCommentsOnly(content);
  return (
    /\bimport\s+CatalogoTags(?:\s*,|\s+from\b)/.test(visible) ||
    /\bimport\s*\{[^}]*\bCatalogoTags\b[^}]*\}\s*from\s*['"][^'"]+['"]/.test(visible) ||
    /\b(?:const|let|var|class|function)\s+CatalogoTags\b/.test(visible) ||
    /\b(?:const|let|var)\s*\{[^}]*\bCatalogoTags\b[^}]*\}\s*=\s*require\s*\(/.test(visible)
  );
}

function relativeImports(content) {
  return [
    ...content.matchAll(/(?:^|\n)\s*(?:import|export)\s+(?:[^'"\n;]+?\s+from\s*)?['"](\.[^'"]+)['"]/g),
    ...content.matchAll(/\brequire\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g),
    ...content.matchAll(/\bimport\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g),
  ].sort((left, right) => left.index - right.index);
}

function relativeImportCandidates(absoluteFile, requested) {
  const base = path.resolve(path.dirname(absoluteFile), requested);
  const hasKnownExtension = [...SOURCE_EXTENSIONS, ".json"].includes(path.extname(base).toLowerCase());
  return hasKnownExtension
    ? [base]
    : [
        base,
        ...SOURCE_EXTENSIONS.map((extension) => `${base}${extension}`),
        ...SOURCE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
      ];
}

async function resolveRelativeImport(absoluteFile, requested) {
  for (const candidate of relativeImportCandidates(absoluteFile, requested)) {
    if (await isFile(candidate)) return candidate;
  }
  return null;
}

function isInsideProject(projectRoot, target) {
  const relative = path.relative(projectRoot, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

async function collectImportedFiles(seedFiles, projectRoot) {
  const queue = [...seedFiles].sort((left, right) => left.localeCompare(right));
  const visited = new Set();
  while (queue.length > 0) {
    const current = queue.shift();
    if (visited.has(current) || !isInsideProject(projectRoot, current)) continue;
    try {
      await assertRealPathInside(projectRoot, current, "Import");
    } catch {
      continue;
    }
    visited.add(current);
    if (!SOURCE_EXTENSIONS.includes(path.extname(current).toLowerCase())) continue;
    const content = await fs.readFile(current, "utf8");
    for (const match of relativeImports(content)) {
      const resolved = await resolveRelativeImport(current, match[1]);
      if (!resolved || visited.has(resolved) || !isInsideProject(projectRoot, resolved)) continue;
      queue.push(resolved);
    }
    queue.sort((left, right) => left.localeCompare(right));
  }
  return [...visited];
}

async function relativeImportViolations(spec, absoluteFile, projectRoot) {
  const issues = [];
  for (const match of relativeImports(spec.content)) {
    const requested = match[1];
    const found = await resolveRelativeImport(absoluteFile, requested);
    if (found) {
      try {
        await assertRealPathInside(projectRoot, found, "Import");
      } catch {
        issues.push(
          violation(
            "IMPORT_OUTSIDE_PROJECT",
            `Import relativo atravessa symlink/junction para fora do projeto: ${requested}.`,
            spec.file,
            lineAt(spec.content, match.index),
          ),
        );
      }
    } else {
      issues.push(
        violation(
          "IMPORT_TARGET_MISSING",
          `Import relativo não encontrado: ${requested}.`,
          spec.file,
          lineAt(spec.content, match.index),
        ),
      );
    }
  }
  return issues;
}

function scanStringLiterals(content) {
  const literals = [];
  let cursor = 0;
  while (cursor < content.length) {
    const char = content[cursor];
    if (char === "/" && ["/", "*"].includes(content[cursor + 1])) {
      cursor = skipComment(content, cursor);
      continue;
    }
    if (!["'", '"', "`"].includes(char)) {
      cursor += 1;
      continue;
    }
    const end = skipQuoted(content, cursor, char);
    literals.push({ index: cursor, value: content.slice(cursor + 1, end - 1) });
    cursor = end;
  }
  return literals;
}

function apiSupportViolations(file) {
  const issues = [];
  const masked = maskCommentsAndStrings(file.content);
  for (const match of masked.matchAll(/\b(?:const|let|var)\s+(PATH(?:_[A-Z0-9_]+)?)\b/g)) {
    issues.push(
      violation(
        "API_LOCAL_PATH",
        `${match[1]} não deve ser declarado em _support/api; importe a rota centralizada.`,
        file.file,
        lineAt(file.content, match.index),
      ),
    );
  }
  for (const literal of scanStringLiterals(file.content)) {
    if (!/^\/[A-Za-z0-9{:_-]/.test(literal.value.trim())) continue;
    issues.push(
      violation(
        "API_LITERAL_ROUTE",
        `Rota literal em _support/api: ${literal.value}. Use o módulo central de rotas.`,
        file.file,
        lineAt(file.content, literal.index),
      ),
    );
  }
  return issues;
}

function templatePlaceholderViolations(records) {
  const issues = [];
  for (const record of records) {
    const occurrences = [...record.content.matchAll(TEMPLATE_PLACEHOLDER)];
    if (occurrences.length === 0) continue;
    const placeholders = [...new Set(occurrences.map((match) => match[0]))].sort();
    issues.push(
      violation(
        "UNRESOLVED_TEMPLATE_PLACEHOLDER",
        `Substitua os placeholders antes de usar a suíte: ${placeholders.join(", ")}.`,
        record.file,
        lineAt(record.content, occurrences[0].index),
        { placeholders },
      ),
    );
  }
  return issues;
}

function sortViolations(violations) {
  return violations.sort(
    (left, right) =>
      left.file.localeCompare(right.file) || left.line - right.line || left.code.localeCompare(right.code),
  );
}

function emptyContract(sourceFile = "") {
  return {
    id: "",
    summary: "",
    endpoints: [],
    fields: [],
    rules: [],
    permissions: [],
    coverageNotes: [],
    sourceFile,
  };
}

function normalizePathParameters(apiPath) {
  return String(apiPath).replace(/:([A-Za-z_][A-Za-z0-9_]*)\b/g, "{$1}");
}

function selectContract(contracts) {
  return contracts.find((item) => /^crud\.cy\./i.test(path.basename(item.file))) ?? contracts[0] ?? emptyContract();
}

function parseEndpoint(raw) {
  const match = /^\s*([A-Z]+)\s+(.+?)\s*$/.exec(raw);
  const apiPath = match ? normalizePathParameters(match[2]) : raw;
  return { raw, method: match?.[1] ?? "", path: apiPath, id: match ? `${match[1]} ${apiPath}` : raw };
}

function inferEndpointForRule(rule, endpoints) {
  const operation = String(rule.operation ?? "").toUpperCase();
  if (rule.endpoint) {
    const rulePath = normalizePathParameters(rule.endpoint);
    const exact = endpoints.find(
      (endpoint) => endpoint.path === rulePath && (!operation || endpoint.method === operation),
    );
    if (exact) return { endpoint: exact, confidence: "high", evidence: "rule-endpoint" };
  }
  if (!operation) return null;
  const candidates = endpoints.filter((endpoint) => endpoint.method === operation);
  if (candidates.length === 1) return { endpoint: candidates[0], confidence: "high", evidence: "rule-operation" };
  return null;
}

function inferEndpointForTitle(title, endpoints) {
  const value = title.toLowerCase();
  const byMethod = (method, withId) =>
    endpoints.find((endpoint) => endpoint.method === method && (withId === undefined || endpoint.path.includes("{") === withId));
  if (/listar|listagem|pagina|filtro|orden/.test(value)) return byMethod("GET", false);
  if (/buscar|consulta|inexistente/.test(value)) return byMethod("GET", true) ?? byMethod("GET");
  if (/cria|cadastr|incluir/.test(value)) return byMethod("POST");
  if (/atualiza|altera|editar/.test(value)) return byMethod("PUT") ?? byMethod("PATCH");
  if (/exclu|delet|remov/.test(value)) return byMethod("DELETE");
  return null;
}

function weakCoverageReason(note) {
  const reason = String(note.reason ?? "").trim();
  if (reason.length < 12) return true;
  const normalized = reason.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return ["nao se aplica", "nao aplicavel", "n/a", "sem contexto", "sem informacao", "nao identificado", "nao encontrado"].includes(normalized);
}

function warning(code, severity, message, file = "", line = 1) {
  return { code, severity, message, file, line };
}

function buildAiNextActions({ warnings, rulesMissing, bugs, catalogAssessment, coverageNotes }) {
  const actions = warnings.map((item) => ({
    priority: item.severity,
    type: "quality-warning",
    code: item.code,
    message: item.message,
    evidence: item.file ? `${item.file}:${item.line}` : "qa-report-warning",
  }));
  for (const rule of rulesMissing) {
    actions.push({
      priority: "high",
      type: "missing-rule-test",
      ruleId: rule.id,
      message: `Criar ou justificar teste para a regra ${rule.id}.`,
      evidence: "jsdoc-regra",
    });
  }
  for (const note of coverageNotes) {
    if (!["aplicavel", "nao-confirmado"].includes(note.status)) continue;
    actions.push({
      priority: note.status === "aplicavel" ? "high" : "medium",
      type: note.status === "aplicavel" ? "needs-test" : "needs-context",
      tag: note.id,
      message:
        note.status === "aplicavel"
          ? `Criar teste para ${note.id}${note.reason ? `: ${note.reason}` : "."}`
          : `Obter evidência para ${note.id}${note.reason ? `: ${note.reason}` : "."}`,
      evidence: "jsdoc-cobertura",
    });
  }
  for (const test of bugs) {
    actions.push({
      priority: "medium",
      type: "bug-follow-up",
      message: `Acompanhar teste marcado como bug: ${test.title}.`,
      evidence: `${test.file}:${test.caseLine ?? test.line}`,
    });
  }
  for (const item of catalogAssessment.filter((entry) => entry.status === "not-evaluated")) {
    actions.push({
      priority: "high",
      type: "catalog-not-evaluated",
      tag: item.tag,
      message: item.nextAction,
      evidence: "catalog",
    });
  }
  return actions;
}

function buildCoverage({ contract, tests, catalog }) {
  const endpoints = contract.endpoints.map(parseEndpoint);
  const activeTests = tests.filter((test) => test.mode === "active");
  const runtimeTests = expandLogicalTests(tests);
  const activeRuntimeTests = runtimeTests.filter((test) => test.mode === "active");
  const ruleEndpoint = new Map(
    contract.rules
      .map((rule) => [rule.id, inferEndpointForRule(rule, endpoints)])
      .filter(([, association]) => Boolean(association)),
  );
  const enrichTest = (test, id) => {
    const refs = test.ruleTags
      .map((id) => ({ id, association: ruleEndpoint.get(id) }))
      .filter((item) => item.association)
      .map((item) => ({
        endpoint: item.association.endpoint.id,
        method: item.association.endpoint.method,
        path: item.association.endpoint.path,
        confidence: item.association.confidence,
        evidence: item.association.evidence,
        ruleId: item.id,
      }));
    if (refs.length === 0) {
      const inferred = inferEndpointForTitle(test.title, endpoints);
      if (inferred) {
        refs.push({ endpoint: inferred.id, method: inferred.method, path: inferred.path, confidence: "low", evidence: "inferred-title" });
      }
    }
    const uniqueRefs = [...new Map(refs.map((item) => [item.endpoint, item])).values()];
    const normalizedTags = test.catalogConstants
      .map((constant) => catalog.items.find((item) => item.constant === constant)?.tag)
      .filter(Boolean);
    return {
      id,
      ...test,
      tags: [...test.catalogConstants.map((constant) => `CatalogoTags.${constant}`), ...test.tags],
      catalogTags: test.catalogConstants.map((constant) => `CatalogoTags.${constant}`),
      catalogTagsNormalized: normalizedTags,
      primaryCatalogTag: normalizedTags[0] ?? "",
      endpointRefs: uniqueRefs,
    };
  };
  const enrichedTests = tests.map((test, index) => {
    const logicalCatalogConstants = test.logicalCases.flatMap((item) =>
      item.catalogTags.map((tag) => /^CatalogoTags\.([A-Z][A-Z0-9_]*)$/.exec(tag)?.[1] ?? "").filter(Boolean),
    );
    return enrichTest(
      {
        ...test,
        catalogConstants: [...new Set([...test.catalogConstants, ...logicalCatalogConstants])],
        ruleTags: [...new Set([...test.ruleTags, ...test.logicalCases.flatMap((item) => item.ruleTags)])],
      },
      `T${String(index + 1).padStart(3, "0")}`,
    );
  });
  const reportIdByDeclaration = new Map(enrichedTests.map((test) => [test.declarationId, test.id]));
  const enrichedRuntimeTests = runtimeTests.map((test) =>
    enrichTest(test, reportIdByDeclaration.get(test.declarationId)),
  );

  const activeEnrichedTests = enrichedRuntimeTests.filter((test) => test.mode === "active");
  const byTag = {};
  const byDirectTestTag = {};
  const byLogicalCaseTag = {};
  const activeDeclarationIds = new Set(activeEnrichedTests.map((test) => test.declarationId));
  for (const test of enrichedTests.filter(
    (item) => item.mode === "active" && activeDeclarationIds.has(item.declarationId),
  )) {
    for (const constant of test.catalogConstants) {
      byTag[`CatalogoTags.${constant}`] = (byTag[`CatalogoTags.${constant}`] ?? 0) + 1;
      const tag = catalog.items.find((item) => item.constant === constant)?.tag;
      if (tag) byTag[tag] = (byTag[tag] ?? 0) + 1;
    }
  }
  for (const test of activeEnrichedTests) {
    const target = test.runtimeCaseId ? byLogicalCaseTag : byDirectTestTag;
    for (const constant of test.catalogConstants) {
      target[`CatalogoTags.${constant}`] = (target[`CatalogoTags.${constant}`] ?? 0) + 1;
      const tag = catalog.items.find((item) => item.constant === constant)?.tag;
      if (tag) target[tag] = (target[tag] ?? 0) + 1;
    }
  }
  const coverageByStatus = {};
  for (const note of contract.coverageNotes) {
    (coverageByStatus[note.status] ??= []).push(note);
  }
  const catalogAssessment = catalog.items.map((item) => {
    const testCount = byDirectTestTag[item.tag] ?? 0;
    const logicalCaseCount = byLogicalCaseTag[item.tag] ?? 0;
    const coveredCount = testCount + logicalCaseCount;
    const note = contract.coverageNotes.find((entry) => entry.id === item.tag);
    const acceptedNote = note && COVERAGE_STATUSES.has(note.status) ? note : null;
    const status = coveredCount > 0 ? "covered" : acceptedNote?.status ?? "not-evaluated";
    const nextAction =
      status === "not-evaluated"
        ? `Classificar ${item.tag} como aplicavel, nao-aplicavel ou nao-confirmado.`
        : status === "aplicavel"
          ? `Criar teste para ${item.tag}${acceptedNote?.reason ? `: ${acceptedNote.reason}` : "."}`
          : status === "nao-confirmado"
            ? `Obter evidência para ${item.tag}${acceptedNote?.reason ? `: ${acceptedNote.reason}` : "."}`
            : "";
    return {
      tag: item.tag,
      constant: `CatalogoTags.${item.constant}`,
      label: item.label,
      status,
      testCount,
      logicalCaseCount,
      reason: acceptedNote?.reason ?? note?.reason ?? "",
      evidence: testCount ? "test-tags" : logicalCaseCount ? "data-driven-cases" : acceptedNote ? "jsdoc-cobertura" : "none",
      confidence: coveredCount || acceptedNote ? "high" : "low",
      nextAction,
    };
  });
  const coveredRuleIds = new Set(activeEnrichedTests.flatMap((test) => test.ruleTags));
  const rulesCovered = contract.rules.filter((rule) => coveredRuleIds.has(rule.id));
  const hasUnresolvedDynamicRules = activeEnrichedTests.some((test) => test.dynamicRule);
  const rulesMissing = contract.rules.filter((rule) => !coveredRuleIds.has(rule.id));
  const bugs = enrichedRuntimeTests.filter((test) => test.hasBug);
  const gaps = contract.coverageNotes.filter((note) => ["aplicavel", "nao-confirmado"].includes(note.status));
  const warnings = [];
  for (const rawEndpoint of contract.endpoints) {
    if (/\/:([A-Za-z_][A-Za-z0-9_]*)\b/.test(rawEndpoint)) {
      warnings.push(
        warning(
          "LEGACY_PATH_PARAMETER",
          "medium",
          `Normalize parâmetros de rota para OpenAPI {id}: ${rawEndpoint}.`,
          contract.sourceFile,
          contract.line,
        ),
      );
    }
  }
  const notEvaluatedCatalog = catalogAssessment.filter((item) => item.status === "not-evaluated").map((item) => item.tag);
  if (notEvaluatedCatalog.length) {
    warnings.push(
      warning(
        "CATALOG_CATEGORY_NOT_EVALUATED",
        "high",
        `Categorias do catálogo sem teste ou classificação: ${notEvaluatedCatalog.join(", ")}.`,
        contract.sourceFile,
        contract.line,
      ),
    );
  }
  if (enrichedTests.length === 0) warnings.push(warning("NO_TESTS", "high", "Nenhum teste it() foi detectado."));
  for (const test of enrichedTests) {
    if (test.mode === "skip") warnings.push(warning("SKIPPED_TEST", "medium", `Teste ignorado não conta como cobertura: ${test.title}`, test.file, test.line));
  }
  for (const test of enrichedRuntimeTests) {
    if (test.hasBug) warnings.push(warning("BUG_TAG_PRESENT", "medium", `Teste marcado com @bug: ${test.title}`, test.file, test.caseLine ?? test.line));
  }
  if (!hasUnresolvedDynamicRules) {
    for (const rule of rulesMissing) warnings.push(warning("DECLARED_RULE_WITHOUT_TEST", "high", `Regra declarada sem teste vinculado: ${rule.id}`, contract.sourceFile, contract.line));
  }
  for (const note of contract.coverageNotes) {
    if (!COVERAGE_STATUSES.has(note.status)) {
      warnings.push(warning("COVERAGE_STATUS_INVALID", "medium", `Status @cobertura desconhecido em ${note.id}: ${note.status}.`, contract.sourceFile, contract.line));
    }
    if (weakCoverageReason(note)) {
      warnings.push(warning("WEAK_COVERAGE_REASON", note.status === "aplicavel" ? "high" : "medium", `Explique melhor a cobertura ${note.id}.`, contract.sourceFile, contract.line));
    }
    const testCount = (byDirectTestTag[note.id] ?? 0) + (byLogicalCaseTag[note.id] ?? 0);
    if (note.status === "aplicavel" && testCount === 0) {
      warnings.push(warning("APPLICABLE_COVERAGE_WITHOUT_TEST", "high", `Cobertura aplicável ainda sem teste: ${note.id}.`, contract.sourceFile, contract.line));
    }
    if (note.status === "nao-confirmado") {
      warnings.push(warning("UNCONFIRMED_COVERAGE", "medium", `Cobertura não confirmada: ${note.id}.`, contract.sourceFile, contract.line));
    }
    if (
      note.status === "nao-aplicavel" &&
      /valor-limite|payload-excessivo/.test(note.id) &&
      /nao define|não define|sem limite|limite|tamanho|maximo|máximo|minimo|mínimo/i.test(note.reason)
    ) {
      warnings.push(warning("POSSIBLY_WRONG_NOT_APPLICABLE", "medium", `Revise ${note.id}: falta de limite costuma ser nao-confirmado.`, contract.sourceFile, contract.line));
    }
  }

  const coverageByEndpoint = endpoints.map((endpoint) => {
    const endpointTests = activeEnrichedTests.filter((test) => test.endpointRefs.some((ref) => ref.endpoint === endpoint.id));
    const endpointRules = contract.rules.filter((rule) => ruleEndpoint.get(rule.id)?.endpoint.id === endpoint.id);
    const refs = endpointTests.flatMap((test) => test.endpointRefs.filter((ref) => ref.endpoint === endpoint.id));
    const confidence = refs.some((ref) => ref.confidence === "high") ? "high" : refs.length ? "low" : "low";
    const catalogTagCounts = {};
    for (const test of endpointTests) {
      for (const tag of test.catalogTagsNormalized) catalogTagCounts[tag] = (catalogTagCounts[tag] ?? 0) + 1;
    }
    if (endpointTests.length === 0) warnings.push(warning("ENDPOINT_WITHOUT_TEST", "high", `Endpoint declarado sem teste associado: ${endpoint.id}.`, contract.sourceFile, contract.line));
    return {
      endpoint: endpoint.id,
      method: endpoint.method,
      path: endpoint.path,
      confidence,
      evidence: [...new Set(refs.map((ref) => ref.evidence))],
      tests: [...new Set(endpointTests.map((test) => test.id))],
      testRefs: endpointTests.map((test) => ({
        id: test.id,
        ...(test.runtimeCaseId ? { logicalCaseId: test.runtimeCaseId } : {}),
        title: test.title,
        file: test.file,
        line: test.caseLine ?? test.line,
        references: test.endpointRefs
          .filter((reference) => reference.endpoint === endpoint.id)
          .map(({ confidence: referenceConfidence, evidence, ruleId }) => ({
            confidence: referenceConfidence,
            evidence,
            ...(ruleId ? { ruleId } : {}),
          })),
      })),
      rulesCovered: endpointRules.filter((rule) => coveredRuleIds.has(rule.id)),
      rulesMissing: endpointRules.filter((rule) => !coveredRuleIds.has(rule.id)),
      catalogTags: Object.keys(catalogTagCounts),
      catalogTagCounts,
      coverageNotes: contract.coverageNotes.filter(
        (note) => !((byDirectTestTag[note.id] ?? 0) + (byLogicalCaseTag[note.id] ?? 0) > 0),
      ),
    };
  });
  const endpointMatrix = coverageByEndpoint.map((item) => ({
    endpoint: item.endpoint,
    scope: "endpoint-level",
    confidence: item.confidence,
    tests: item.testRefs,
    scenarios: Object.fromEntries(catalog.items.map((entry) => [entry.tag, item.catalogTags.includes(entry.tag)])),
    note: item.evidence.length ? `Associação baseada em ${item.evidence.join(", ")}.` : "Nenhum teste associado foi detectado.",
  }));
  return {
    byTag,
    byDirectTestTag,
    byLogicalCaseTag,
    coverageByStatus,
    catalogAssessment,
    coverageByEndpoint,
    rulesCovered,
    rulesMissing,
    bugs,
    gaps,
    warnings,
    endpointMatrix,
    aiNextActions: buildAiNextActions({
      warnings,
      rulesMissing,
      bugs,
      catalogAssessment,
      coverageNotes: contract.coverageNotes,
    }),
    totals: {
      tests: enrichedTests.length,
      testDeclarations: new Set(enrichedTests.map((test) => test.declarationId)).size,
      runtimeTests: enrichedRuntimeTests.length,
      activeTests: activeTests.length,
      activeRuntimeTests: activeRuntimeTests.length,
      skippedTests: enrichedTests.filter((test) => test.mode === "skip").length,
      focusedTests: enrichedTests.filter((test) => test.mode === "only").length,
      endpoints: endpoints.length,
      rules: contract.rules.length,
      rulesCovered: rulesCovered.length,
      gaps: gaps.length,
      bugs: bugs.length,
      warnings: warnings.length,
      logicalCases: enrichedTests.reduce((total, test) => total + test.logicalCases.length, 0),
      catalogEvaluated: catalogAssessment.filter((item) => item.status !== "not-evaluated").length,
      catalogNotEvaluated: catalogAssessment.filter((item) => item.status === "not-evaluated").length,
    },
    tests: enrichedTests,
  };
}

export async function analyzeSuite({ projectRoot, sourceDir, catalogPath }) {
  await assertRealPathInside(projectRoot, sourceDir, "Pasta de specs");
  if (!(await isDirectory(sourceDir))) throw new Error(`Pasta de specs não encontrada: ${sourceDir}`);
  const catalog = await loadCatalog({ projectRoot, catalogPath });
  const files = await collectFiles(sourceDir);
  const sourceFiles = files.filter((file) => SOURCE_EXTENSIONS.includes(path.extname(file).toLowerCase()));
  const localJsonFiles = files.filter((file) => path.extname(file).toLowerCase() === ".json");
  const schemaFiles = await relevantSchemaFiles(projectRoot, sourceDir);
  const importedFiles = await collectImportedFiles(sourceFiles, projectRoot);
  const analyzedFiles = [...new Set([...sourceFiles, ...localJsonFiles, ...schemaFiles, ...importedFiles])].sort((left, right) => left.localeCompare(right));
  const records = await Promise.all(
    analyzedFiles.map(async (absolute) => ({
      absolute,
      file: toPosix(path.relative(projectRoot, absolute)),
      content: await fs.readFile(absolute, "utf8"),
    })),
  );
  const sourceRecords = records.filter((file) => SOURCE_EXTENSIONS.includes(path.extname(file.absolute).toLowerCase()));
  const specs = sourceRecords.filter((file) => SPEC_FILE.test(file.file));
  const supportFiles = sourceRecords.filter((file) => API_SUPPORT_FILE.test(file.file));
  const tests = specs.flatMap((spec) => extractTests(spec.content, spec.file));
  const runtimeTests = expandLogicalTests(tests);
  const contracts = extractContracts(specs);
  const violations = [];
  const secretFindings = sourceRecords.flatMap(findHardcodedSecrets);
  const secretValues = secretFindings.flatMap((item) => item.values);

  for (const finding of secretFindings) {
    violations.push(
      violation(
        "HARDCODED_SECRET",
        `Credencial hardcoded detectada em ${finding.key || "campo sensível"}; use variável de ambiente ou secret store. O valor foi redigido.`,
        finding.file,
        finding.line,
        { secretKind: finding.key || "sensitive-value", redacted: true },
      ),
    );
  }

  for (const test of tests.filter((item) => item.runtimeCaseStatus?.includes("unresolved"))) {
    violations.push(
      violation(
        "DATA_DRIVEN_UNRESOLVED",
        "Gerador data-driven fora da forma estática comprovável não tem cardinalidade ou rastreabilidade confiáveis; use casos explícitos ou um forEach direto e incondicional sobre array literal simples.",
        test.file,
        test.line,
      ),
    );
    if (test.dynamicCatalog) {
      violations.push(
        violation(
          "CATALOG_TAG_DYNAMIC",
          "Tag de catálogo dinâmica não pode ser comprovada estaticamente; expanda casos literais ou declare CatalogoTags diretamente.",
          test.file,
          test.line,
          { test: test.title },
        ),
      );
    }
    if (test.dynamicRule) {
      violations.push(
        violation(
          "RULE_TAG_DYNAMIC",
          "Vínculo @regra dinâmico não pode ser comprovado estaticamente; expanda casos literais ou use um ID literal.",
          test.file,
          test.line,
          { test: test.title },
        ),
      );
    }
    if ((test.declaredRuleTagCount ?? test.ruleTags.length) > 1) {
      violations.push(
        violation("RULE_TAG_MULTIPLE", "Teste declara mais de um vínculo @regra.", test.file, test.line, { test: test.title }),
      );
    }
  }

  for (const test of tests.filter((item) => item.dynamicAuxiliaryTags)) {
    violations.push(
      violation(
        "AUXILIARY_TAG_DYNAMIC",
        "Expressão de tag auxiliar não pode ser comprovada estaticamente; declare a tag literalmente ou use um booleano literal por caso data-driven.",
        test.file,
        test.line,
        { test: test.title },
      ),
    );
  }

  if (specs.length === 0) {
    violations.push(violation("NO_SPECS", "Nenhum spec Cypress foi encontrado.", toPosix(path.relative(projectRoot, sourceDir)), 1));
  }
  if (specs.length > 0 && tests.length === 0) {
    violations.push(violation("NO_TESTS", "Nenhum teste it() foi encontrado nos specs.", specs[0].file, 1));
  }
  if (tests.length > 0 && !runtimeTests.some((item) => item.mode === "active")) {
    violations.push(
      violation(
        "NO_ACTIVE_TESTS",
        "Nenhum teste ativo foi encontrado; testes skipped/focused não comprovam cobertura publicável.",
        specs[0]?.file ?? toPosix(path.relative(projectRoot, sourceDir)),
        1,
      ),
    );
  }
  if (contracts.length === 0) {
    violations.push(
      violation(
        "CONTRACT_JSDOC_MISSING",
        "Nenhum bloco JSDoc de contrato com @contrato e @api foi encontrado.",
        specs[0]?.file ?? toPosix(path.relative(projectRoot, sourceDir)),
        1,
      ),
    );
  }
  if (contracts.length > 1) {
    violations.push(
      violation(
        "CONTRACT_MULTIPLE",
        `Foram encontrados ${contracts.length} blocos de contrato; mantenha um único bloco principal.`,
        contracts[1].file,
        contracts[1].line,
      ),
    );
  }

  const declaredRules = new Set();
  const coveredCatalogTags = new Set(
    runtimeTests.filter((test) => test.mode === "active").flatMap((test) =>
      test.catalogConstants
        .map((constant) => catalog.items.find((item) => item.constant === constant)?.tag)
        .filter(Boolean),
    ),
  );
  for (const contract of contracts) {
    if (!contract.id) {
      violations.push(violation("CONTRACT_ID_MISSING", "Bloco de contrato não declara @contrato.", contract.file, contract.line));
    } else if (!TEMPLATE_PLACEHOLDER_EXACT.test(contract.id) && !KEBAB_ID.test(contract.id)) {
      violations.push(violation("CONTRACT_ID_INVALID", `ID de contrato inválido: ${contract.id}. Use kebab-case.`, contract.file, contract.line));
    }
    if (contract.endpoints.length === 0) {
      violations.push(violation("CONTRACT_API_MISSING", "Bloco de contrato não declara @api.", contract.file, contract.line));
    }
    const endpointPairs = new Set();
    const endpointMethods = new Set();
    const endpointPathsByMethod = new Map();
    for (const rawEndpoint of contract.endpoints) {
      const match = /^([A-Z]+)\s+(\/\S*)$/.exec(rawEndpoint);
      const problems = [];
      if (!match) {
        problems.push("use MÉTODO /caminho sem espaços");
      } else {
        const [, method, rawPath] = match;
        const apiPath = normalizePathParameters(rawPath);
        if (!CONTRACT_HTTP_METHODS.has(method)) problems.push(`método não permitido: ${method}`);
        const pair = `${method} ${apiPath}`;
        if (endpointPairs.has(pair)) problems.push("endpoint duplicado");
        endpointPairs.add(pair);
        endpointMethods.add(method);
        const paths = endpointPathsByMethod.get(method) ?? new Set();
        paths.add(apiPath);
        endpointPathsByMethod.set(method, paths);
      }
      if (problems.length) {
        violations.push(
          violation(
            "CONTRACT_API_INVALID",
            `Declaração @api inválida (${rawEndpoint}): ${problems.join("; ")}.`,
            contract.file,
            contract.line,
          ),
        );
      }
    }
    for (const rule of contract.rules) {
      const problems = [];
      const placeholderId = TEMPLATE_PLACEHOLDER_EXACT.test(rule.id);
      if (!placeholderId && !KEBAB_ID.test(rule.id)) problems.push("ID deve usar kebab-case");
      const rawOperation = String(rule.operation ?? "");
      const operation = rawOperation.toUpperCase();
      const operationPlaceholder = TEMPLATE_PLACEHOLDER_EXACT.test(operation);
      if (!operation) problems.push("operation é obrigatória");
      else if (!operationPlaceholder && !CONTRACT_HTTP_METHODS.has(operation)) problems.push(`operation inválida: ${operation}`);
      else if (!operationPlaceholder && rawOperation !== operation) problems.push("operation deve usar letras maiúsculas");
      else if (!operationPlaceholder && !endpointMethods.has(operation)) problems.push(`operation ${operation} não existe em @api`);
      if (
        operation &&
        !operationPlaceholder &&
        rule.endpoint === undefined &&
        (endpointPathsByMethod.get(operation)?.size ?? 0) > 1
      ) {
        problems.push(`endpoint é obrigatório porque existem múltiplos @api ${operation}`);
      }
      if (rule.status !== undefined && !TEMPLATE_PLACEHOLDER_EXACT.test(String(rule.status))) {
        if (!Number.isInteger(rule.status) || rule.status < 100 || rule.status > 599) {
          problems.push("status deve ser um inteiro HTTP entre 100 e 599");
        }
      }
      if (rule.endpoint !== undefined && !String(rule.endpoint).startsWith("/")) {
        problems.push("endpoint da regra deve começar com /");
      } else if (
        rule.endpoint !== undefined &&
        operation &&
        !operationPlaceholder &&
        !endpointPairs.has(`${operation} ${normalizePathParameters(rule.endpoint)}`)
      ) {
        problems.push(`endpoint ${operation} ${String(rule.endpoint)} não existe em @api`);
      }
      if (problems.length && !placeholderId) {
        violations.push(
          violation(
            "RULE_DECLARATION_INVALID",
            `@regra ${rule.id} inválida: ${problems.join("; ")}.`,
            contract.file,
            rule.line,
          ),
        );
      }
      if (declaredRules.has(rule.id)) {
        violations.push(violation("RULE_DECLARATION_DUPLICATE", `@regra duplicada: ${rule.id}.`, contract.file, rule.line));
      }
      declaredRules.add(rule.id);
    }
    const coverageByTag = new Map();
    for (const note of contract.coverageNotes) {
      if (!COVERAGE_STATUSES.has(note.status)) {
        violations.push(
          violation(
            "COVERAGE_STATUS_INVALID",
            `@cobertura ${note.id} usa status inválido: ${note.status}.`,
            contract.file,
            contract.line,
          ),
        );
      }
      if (!catalog.tags.has(note.id)) {
        violations.push(
          violation(
            "COVERAGE_TAG_UNKNOWN",
            `@cobertura referencia categoria desconhecida: ${note.id}.`,
            contract.file,
            contract.line,
          ),
        );
      }
      const previous = coverageByTag.get(note.id) ?? [];
      previous.push(note);
      coverageByTag.set(note.id, previous);
      if (note.status === "nao-aplicavel" && coveredCatalogTags.has(note.id)) {
        violations.push(
          violation(
            "COVERAGE_TAG_CONFLICT",
            `${note.id} está marcado como nao-aplicavel, mas existe teste com essa categoria.`,
            contract.file,
            contract.line,
          ),
        );
      }
    }
    for (const [tag, notes] of coverageByTag) {
      if (notes.length > 1) {
        violations.push(
          violation(
            "COVERAGE_TAG_DUPLICATE",
            `@cobertura duplicada para ${tag}.`,
            contract.file,
            contract.line,
          ),
        );
      }
      if (new Set(notes.map((note) => note.status)).size > 1) {
        violations.push(
          violation(
            "COVERAGE_TAG_CONFLICT",
            `@cobertura possui estados conflitantes para ${tag}.`,
            contract.file,
            contract.line,
          ),
        );
      }
    }
  }

  for (const spec of specs) {
    violations.push(...focusedViolations(spec), ...skippedSuiteViolations(spec), ...directRequestViolations(spec));
    if (/\bCatalogoTags\s*\./.test(spec.content) && !catalogBindingPresent(spec.content)) {
      violations.push(
        violation(
          "CATALOG_IMPORT_MISSING",
          "CatalogoTags é usado sem importação ou declaração local evidente.",
          spec.file,
          lineAt(spec.content, spec.content.search(/\bCatalogoTags\s*\./)),
        ),
      );
    }
  }
  for (const record of sourceRecords) violations.push(...(await relativeImportViolations(record, record.absolute, projectRoot)));
  for (const file of supportFiles) violations.push(...apiSupportViolations(file));
  violations.push(...templatePlaceholderViolations(records));

  for (const test of runtimeTests) {
    if (test.dynamicCatalog) {
      violations.push(
        violation(
          "CATALOG_TAG_DYNAMIC",
          "Tag de catálogo dinâmica não pode ser comprovada estaticamente; expanda casos literais ou declare CatalogoTags diretamente.",
          test.file,
          test.line,
          { test: test.title },
        ),
      );
    }
    if (test.dynamicRule) {
      violations.push(
        violation(
          "RULE_TAG_DYNAMIC",
          "Vínculo @regra dinâmico não pode ser comprovado estaticamente; expanda casos literais ou use um ID literal.",
          test.file,
          test.line,
          { test: test.title },
        ),
      );
    }
    if (test.catalogConstants.length === 0 && !test.dynamicCatalog) {
      violations.push(
        violation("CATALOG_TAG_MISSING", "Teste não declara uma CatalogoTags primária.", test.file, test.line, { test: test.title }),
      );
    }
    if (test.catalogConstants.length > 1) {
      violations.push(
        violation(
          "CATALOG_TAG_MULTIPLE",
          `Teste declara ${test.catalogConstants.length} CatalogoTags; declare exatamente uma primária.`,
          test.file,
          test.line,
          { test: test.title },
        ),
      );
    }
    for (const constant of test.catalogConstants) {
      if (!TEMPLATE_PLACEHOLDER_EXACT.test(constant) && !catalog.constants.has(constant)) {
        violations.push(
          violation("CATALOG_TAG_UNKNOWN", `CatalogoTags.${constant} não existe no catálogo canônico.`, test.file, test.line, { test: test.title }),
        );
      }
    }
    if ((test.declaredRuleTagCount ?? test.ruleTags.length) > 1 || test.ruleTags.length > 1) {
      violations.push(
        violation("RULE_TAG_MULTIPLE", "Teste declara mais de um vínculo @regra.", test.file, test.line, { test: test.title }),
      );
    }
    for (const rule of test.ruleTags) {
      if (TEMPLATE_PLACEHOLDER_EXACT.test(rule)) {
        continue;
      } else if (!KEBAB_ID.test(rule)) {
        violations.push(
          violation("RULE_TAG_INVALID", `Vínculo @regra inválido: ${rule || "(vazio)"}. Use @regra:id-kebab-case.`, test.file, test.line, { test: test.title }),
        );
      } else if (!declaredRules.has(rule)) {
        violations.push(
          violation("RULE_TAG_UNKNOWN", `@regra:${rule} não possui declaração correspondente no contrato.`, test.file, test.line, { test: test.title }),
        );
      }
    }
  }

  const contract = selectContract(contracts);
  const coverage = buildCoverage({ contract, tests, catalog });
  const notEvaluated = coverage.catalogAssessment
    .filter((item) => item.status === "not-evaluated")
    .map((item) => item.tag);
  if (notEvaluated.length) {
    violations.push(
      violation(
        "CATALOG_CATEGORY_NOT_EVALUATED",
        `Classifique as categorias do catálogo ainda não avaliadas: ${notEvaluated.join(", ")}.`,
        contract.sourceFile || specs[0]?.file || toPosix(path.relative(projectRoot, sourceDir)),
        contract.line || 1,
        { categories: notEvaluated },
      ),
    );
  }
  const normalizedViolations = sortViolations(violations);
  const catalogCounts = Object.fromEntries([...catalog.constants].sort().map((constant) => [constant, 0]));
  for (const test of runtimeTests.filter((item) => item.mode === "active")) {
    for (const constant of test.catalogConstants) {
      if (Object.hasOwn(catalogCounts, constant)) catalogCounts[constant] += 1;
    }
  }
  return redactSensitiveData({
    schemaVersion: "2.0.0",
    valid: normalizedViolations.length === 0,
    sourceDir: toPosix(path.relative(projectRoot, sourceDir)) || ".",
    summary: {
      files: records.length,
      specs: specs.length,
      tests: tests.length,
      testDeclarations: new Set(tests.map((test) => test.declarationId)).size,
      runtimeTests: runtimeTests.length,
      contracts: contracts.length,
      violations: normalizedViolations.length,
      warnings: coverage.warnings.length,
    },
    catalog: {
      version: catalog.version,
      legacyArray: catalog.legacyArray,
      path: logicalFileId(projectRoot, catalog.path, "catalog:external"),
      items: catalog.items,
      counts: catalogCounts,
    },
    contract,
    contracts,
    tests: coverage.tests,
    coverage,
    warnings: coverage.warnings,
    violations: normalizedViolations,
  }, secretValues);
}
