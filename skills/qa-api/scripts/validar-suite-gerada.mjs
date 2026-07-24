#!/usr/bin/env node

import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
} from "node:path";
import { fileURLToPath } from "node:url";

import { caminhoManifesto, validarManifesto } from "./cobertura/manifesto.mjs";
import { cruzarComManifesto, lerGraph } from "./cobertura/inventario.mjs";

const DEFAULT_BASE_SPECS = Object.freeze([
  "crud.cy.js",
  "validacoes.cy.js",
  "seguranca.cy.js",
]);

const OPERATION_SPEC_NAMES = new Set([
  "assign.cy.js",
  "assignment.cy.js",
  "atribuicao.cy.js",
  "atualizacao.cy.js",
  "cancel.cy.js",
  "cancellation.cy.js",
  "cancelamento.cy.js",
  "consulta.cy.js",
  "consultas.cy.js",
  "create.cy.js",
  "creation.cy.js",
  "criacao.cy.js",
  "delete.cy.js",
  "edit.cy.js",
  "edicao.cy.js",
  "exclusao.cy.js",
  "get.cy.js",
  "leitura.cy.js",
  "list.cy.js",
  "listing.cy.js",
  "listagem.cy.js",
  "patch.cy.js",
  "post.cy.js",
  "put.cy.js",
  "query.cy.js",
  "queries.cy.js",
  "read.cy.js",
  "register.cy.js",
  "registration.cy.js",
  "registro.cy.js",
  "removal.cy.js",
  "remove.cy.js",
  "remocao.cy.js",
  "resposta.cy.js",
  "respostas.cy.js",
  "update.cy.js",
]);

const JAVASCRIPT_EXTENSIONS = new Set([".js", ".mjs", ".cjs"]);

const HELP = `Uso:
  node validar-suite-gerada.mjs <diretorio-do-recurso> [opcoes]

Opcoes:
  --specs-base=<nomes>              Specs obrigatorios separados por virgula.
                                    Padrao: crud,validacoes,seguranca
  --sem-specs-base                  Nao exigir os tres specs-base.
  --permitir-specs-por-operacao     Aceitar o padrao legado por operacao.
  --sub-dominios                    Exigir os specs-base dentro de cada subpasta de
                                    sub-dominio (recurso grande e composto). O gate
                                    tambem detecta esse layout automaticamente.
  --exigir-manifesto                Falhar se _support/cobertura.json nao existir.
  --so-manifesto                    Validar apenas o manifesto (gabarito), sem exigir
                                    specs. Use na fase de planejamento, antes dos testes.
  --manifesto-estrito               Exigir que cada justificativa de naoAplica cite
                                    evidencia (arquivo, linha, CAT ou endpoint).
  --graph=<arquivo>                 graph.json do Graphify para cruzar com o manifesto
                                    (QAAPI-023). Padrao: busca em .agents/state/qa-api/.
  --sem-graph                       Nao cruzar com o graph.json.
  --json                            Emitir somente JSON.
  --ajuda                           Mostrar esta ajuda.

Exemplos:
  node validar-suite-gerada.mjs cypress/e2e/apis/pedidos
  node validar-suite-gerada.mjs cypress/e2e/apis/pedidos --so-manifesto`;

function normalizePath(path) {
  return path.replaceAll("\\", "/");
}

function lineAt(source, index) {
  return source.slice(0, index).split(/\r?\n/).length;
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function filesUnder(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.isFile() ? [path] : [];
  });
}

function canStartRegex(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(source[cursor])) cursor -= 1;
  if (cursor < 0) return true;

  const previous = source[cursor];
  if (/[\(\[\{:;,=!?&|+\-*%^~<>]/.test(previous)) return true;
  if (!/[A-Za-z_$]/.test(previous)) return false;

  let start = cursor;
  while (start > 0 && /[\w$]/.test(source[start - 1])) start -= 1;
  return /^(?:await|case|delete|do|else|in|instanceof|of|return|throw|typeof|void|yield)$/.test(
    source.slice(start, cursor + 1),
  );
}

function maskNonCode(source) {
  const masked = [...source];
  let state = "code";
  let regexCharacterClass = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (state === "code") {
      if (character === "/" && next === "/") {
        masked[index] = " ";
        masked[index + 1] = " ";
        index += 1;
        state = "line-comment";
      } else if (character === "/" && next === "*") {
        masked[index] = " ";
        masked[index + 1] = " ";
        index += 1;
        state = "block-comment";
      } else if (character === "'") {
        masked[index] = " ";
        state = "single-quote";
      } else if (character === '"') {
        masked[index] = " ";
        state = "double-quote";
      } else if (character === "`") {
        masked[index] = " ";
        state = "template";
      } else if (character === "/" && canStartRegex(source, index)) {
        masked[index] = " ";
        regexCharacterClass = false;
        state = "regex";
      }
      continue;
    }

    if (character !== "\r" && character !== "\n") masked[index] = " ";

    if (state === "line-comment" && (character === "\r" || character === "\n")) {
      state = "code";
    } else if (state === "block-comment" && character === "*" && next === "/") {
      masked[index + 1] = " ";
      index += 1;
      state = "code";
    } else if (
      (state === "single-quote" || state === "double-quote" || state === "template") &&
      character === "\\"
    ) {
      if (next !== "\r" && next !== "\n") masked[index + 1] = " ";
      index += 1;
    } else if (state === "regex" && character === "\\") {
      if (next !== "\r" && next !== "\n") masked[index + 1] = " ";
      index += 1;
    } else if (state === "regex" && character === "[") {
      regexCharacterClass = true;
    } else if (state === "regex" && character === "]") {
      regexCharacterClass = false;
    } else if (state === "regex" && character === "/" && !regexCharacterClass) {
      state = "code";
    } else if (
      (state === "single-quote" && character === "'") ||
      (state === "double-quote" && character === '"') ||
      (state === "template" && character === "`")
    ) {
      state = "code";
    }
  }

  return masked.join("");
}

function stripComments(source) {
  const stripped = [...source];
  let state = "code";
  let regexCharacterClass = false;

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];

    if (state === "code") {
      if (character === "/" && next === "/") {
        stripped[index] = " ";
        stripped[index + 1] = " ";
        index += 1;
        state = "line-comment";
      } else if (character === "/" && next === "*") {
        stripped[index] = " ";
        stripped[index + 1] = " ";
        index += 1;
        state = "block-comment";
      } else if (character === "'") {
        state = "single-quote";
      } else if (character === '"') {
        state = "double-quote";
      } else if (character === "`") {
        state = "template";
      } else if (character === "/" && canStartRegex(source, index)) {
        regexCharacterClass = false;
        state = "regex";
      }
      continue;
    }

    if (state === "line-comment" || state === "block-comment") {
      if (character !== "\r" && character !== "\n") stripped[index] = " ";
    }

    if (state === "line-comment" && (character === "\r" || character === "\n")) {
      state = "code";
    } else if (state === "block-comment" && character === "*" && next === "/") {
      stripped[index + 1] = " ";
      index += 1;
      state = "code";
    } else if (
      (state === "single-quote" ||
        state === "double-quote" ||
        state === "template" ||
        state === "regex") &&
      character === "\\"
    ) {
      index += 1;
    } else if (state === "regex" && character === "[") {
      regexCharacterClass = true;
    } else if (state === "regex" && character === "]") {
      regexCharacterClass = false;
    } else if (state === "regex" && character === "/" && !regexCharacterClass) {
      state = "code";
    } else if (
      (state === "single-quote" && character === "'") ||
      (state === "double-quote" && character === '"') ||
      (state === "template" && character === "`")
    ) {
      state = "code";
    }
  }

  return stripped.join("");
}

function findCalls(source, name) {
  const masked = maskNonCode(source);
  const pattern = new RegExp(`\\b${name}\\s*\\(`, "g");
  const calls = [];

  for (const match of masked.matchAll(pattern)) {
    const open = masked.indexOf("(", match.index);
    let parentheses = 1;
    let brackets = 0;
    let braces = 0;
    const commas = [];
    let close = -1;

    for (let index = open + 1; index < masked.length; index += 1) {
      const character = masked[index];
      if (character === "(") parentheses += 1;
      else if (character === ")") {
        parentheses -= 1;
        if (parentheses === 0) {
          close = index;
          break;
        }
      } else if (character === "[") brackets += 1;
      else if (character === "]") brackets -= 1;
      else if (character === "{") braces += 1;
      else if (character === "}") braces -= 1;
      else if (
        character === "," &&
        parentheses === 1 &&
        brackets === 0 &&
        braces === 0
      ) {
        commas.push(index);
      }
    }

    calls.push({
      index: match.index,
      open,
      comma: commas[0] ?? -1,
      commas,
      close,
    });
  }

  return calls;
}

function callArguments(source, call) {
  if (call.close === -1) return [];
  const boundaries = [call.open, ...call.commas, call.close];
  return boundaries.slice(0, -1).map((boundary, index) =>
    source.slice(boundary + 1, boundaries[index + 1]).trim(),
  );
}

function namedSpecifiers(value, exported = false) {
  return value
    .split(",")
    .map((item) => item.trim().replace(/^type\s+/, ""))
    .filter(Boolean)
    .map((item) => {
      const parts = item.split(/\s+as\s+/);
      const original = parts[0]?.trim();
      const alias = parts.at(-1)?.trim();
      if (
        !/^(?:default|[A-Za-z_$][\w$]*)$/.test(original ?? "") ||
        !/^(?:default|[A-Za-z_$][\w$]*)$/.test(alias ?? "")
      ) {
        return undefined;
      }
      return exported
        ? { imported: original, exported: alias }
        : { imported: original, local: alias };
    })
    .filter(Boolean);
}

function importClauseBindings(clause) {
  let remaining = stripComments(clause).trim().replace(/^type\s+/, "");
  let defaultImport = false;
  let namespace = false;
  let named = [];

  const defaultMatch = /^([A-Za-z_$][\w$]*)\s*(?:,\s*)?/.exec(remaining);
  if (defaultMatch && !remaining.startsWith("{") && !remaining.startsWith("*")) {
    defaultImport = true;
    remaining = remaining.slice(defaultMatch[0].length).trim();
  }
  if (remaining.startsWith("*")) {
    namespace = true;
  } else {
    const list = /^\{([\s\S]*)\}$/.exec(remaining);
    if (list) named = namedSpecifiers(list[1]);
  }

  return { defaultImport, namespace, named };
}

function reexportClauseBindings(clause) {
  const normalized = stripComments(clause).trim();
  if (/^\*\s+as\s+[A-Za-z_$][\w$]*$/.test(normalized)) {
    return {
      wildcard: false,
      namespaceExport: normalized.replace(/^\*\s+as\s+/, ""),
      named: [],
    };
  }
  if (normalized === "*") {
    return { wildcard: true, namespaceExport: undefined, named: [] };
  }
  const list = /^\{([\s\S]*)\}$/.exec(normalized);
  return {
    wildcard: false,
    namespaceExport: undefined,
    named: list ? namedSpecifiers(list[1], true) : [],
  };
}

function moduleReferences(source) {
  const masked = maskNonCode(source);
  const searchable = stripComments(source);
  const references = [];
  const patterns = [
    {
      kind: "esm-import",
      pattern: /\bimport\s+((?:[^;"'`]|\r|\n)*?)\s+from\s+(["'])([^"']+)\2/g,
      keyword: "import",
      build: (match) => ({
        ...importClauseBindings(match[1]),
        specifier: match[3],
      }),
    },
    {
      kind: "esm-import",
      pattern: /\bimport\s*(["'])([^"']+)\1/g,
      keyword: "import",
      build: (match) => ({
        defaultImport: false,
        namespace: false,
        named: [],
        sideEffect: true,
        specifier: match[2],
      }),
    },
    {
      kind: "esm-reexport",
      pattern: /\bexport\s+((?:[^;"'`]|\r|\n)*?)\s+from\s+(["'])([^"']+)\2/g,
      keyword: "export",
      build: (match) => ({
        ...reexportClauseBindings(match[1]),
        specifier: match[3],
      }),
    },
    {
      kind: "dynamic-import",
      pattern: /\bimport\s*\(\s*(["'`])([^"'`$]+)\1\s*\)/g,
      keyword: "import",
      build: (match) => ({ namespace: true, specifier: match[2] }),
    },
    {
      kind: "require",
      pattern: /\brequire\s*\(\s*(["'`])([^"'`$]+)\1\s*\)/g,
      keyword: "require",
      build: (match) => ({ namespace: true, specifier: match[2] }),
    },
  ];

  for (const { kind, pattern, keyword, build } of patterns) {
    for (const match of searchable.matchAll(pattern)) {
      if (masked.slice(match.index, match.index + keyword.length) !== keyword) continue;
      references.push({ kind, index: match.index, ...build(match) });
    }
  }

  return references.filter(
    (item, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.index === item.index &&
          candidate.kind === item.kind &&
          candidate.specifier === item.specifier,
      ) === index,
  );
}

function relativeImports(source) {
  return moduleReferences(source).filter(({ specifier }) => specifier.startsWith("."));
}

function resolveImportFile(importer, specifier) {
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
  const destination = resolve(dirname(importer), cleanSpecifier);
  const candidates = extname(destination)
    ? [destination]
    : [
        destination,
        `${destination}.js`,
        `${destination}.mjs`,
        `${destination}.cjs`,
        join(destination, "index.js"),
        join(destination, "index.mjs"),
        join(destination, "index.cjs"),
      ];
  return candidates.find(isFile);
}

function hasShortHeader(source) {
  const normalized = source.replace(/^\uFEFF/, "").trimStart();
  if (!normalized.startsWith("/**")) return false;
  const end = normalized.indexOf("*/");
  if (end === -1) return false;
  const description = normalized
    .slice(3, end)
    .replace(/^\s*\*\s?/gm, "")
    .trim();
  return description.length > 0;
}

function parseBaseSpecs(value) {
  if (value === undefined) return [...DEFAULT_BASE_SPECS];
  if (value.trim() === "" || value.trim() === "-") return [];
  return value
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => (name.endsWith(".cy.js") ? name : `${name}.cy.js`));
}

export function parseArguments(argv) {
  const options = {
    baseSpecs: [...DEFAULT_BASE_SPECS],
    allowOperationSpecs: false,
    subdomains: false,
    requireManifest: false,
    manifestOnly: false,
    manifestStrict: false,
    graph: undefined,
    skipGraph: false,
    json: false,
    help: false,
    directory: undefined,
  };

  for (const argument of argv) {
    if (argument === "--ajuda" || argument === "--help" || argument === "-h") {
      options.help = true;
    } else if (argument === "--json") {
      options.json = true;
    } else if (argument === "--sem-specs-base") {
      options.baseSpecs = [];
    } else if (argument === "--permitir-specs-por-operacao") {
      options.allowOperationSpecs = true;
    } else if (argument === "--sub-dominios") {
      options.subdomains = true;
    } else if (argument === "--exigir-manifesto") {
      options.requireManifest = true;
    } else if (argument === "--so-manifesto") {
      options.manifestOnly = true;
      options.requireManifest = true;
    } else if (argument === "--manifesto-estrito") {
      options.manifestStrict = true;
    } else if (argument === "--sem-graph") {
      options.skipGraph = true;
    } else if (argument.startsWith("--graph=")) {
      options.graph = argument.slice("--graph=".length);
    } else if (argument.startsWith("--specs-base=")) {
      options.baseSpecs = parseBaseSpecs(argument.slice("--specs-base=".length));
    } else if (argument.startsWith("-")) {
      throw new Error(`opcao desconhecida: ${argument}`);
    } else if (options.directory === undefined) {
      options.directory = argument;
    } else {
      throw new Error(`argumento inesperado: ${argument}`);
    }
  }

  if (options.allowOperationSpecs && options.baseSpecs.length > 0) {
    throw new Error(
      "--permitir-specs-por-operacao exige --sem-specs-base para um padrao legado preexistente",
    );
  }

  return options;
}

function addError(errors, code, message, file, line) {
  errors.push({
    code,
    message,
    ...(file === undefined ? {} : { file }),
    ...(line === undefined ? {} : { line }),
  });
}

function validateForbiddenArtifacts(root, files, errors) {
  for (const path of files) {
    const relativePath = normalizePath(relative(root, path));
    const segments = relativePath.toLowerCase().split("/");
    const name = basename(path).toLowerCase();
    const forbiddenPath =
      segments.some((segment) => ["double", "doubles", "fake", "fakes"].includes(segment)) ||
      /\.(?:fake|double)\.[^.]+$/i.test(name) ||
      /router[-_.]?harness/i.test(name) ||
      /^services?\.[^.]+$/i.test(name);

    if (forbiddenPath) {
      addError(
        errors,
        "QAAPI-011",
        "artefato fake, harness, services ou doubles nao e permitido",
        relativePath,
      );
    }

    if (!JAVASCRIPT_EXTENSIONS.has(extname(path))) continue;
    const source = readFileSync(path, "utf8");
    const searchable = stripComments(source);
    const forbiddenContent =
      /router[-_ ]?harness|routerHarness|express-router\.fake|service-requests\.fake|["'][^"']*(?:[/\\](?:doubles?|fakes?)[/\\]|[/\\]services?\.[cm]?js)["']|in-memory service|servi[cç]o em mem[oó]ria|fake (?:server|repository)|reposit[oó]rio falso/i.exec(
        searchable,
      );
    if (forbiddenContent) {
      addError(
        errors,
        "QAAPI-011",
        `referencia proibida a "${forbiddenContent[0]}"`,
        relativePath,
        lineAt(source, forbiddenContent.index),
      );
    }
  }
}

function directExportEntries(source) {
  const masked = maskNonCode(source);
  const searchable = stripComments(source);
  const entries = new Map();
  const add = (name, index) => {
    if (!entries.has(name)) entries.set(name, { name, index });
  };

  for (const match of masked.matchAll(/\bexport\s+default\b/g)) {
    add("default", match.index);
  }
  for (const match of masked.matchAll(
    /\bexport\s+(?:async\s+)?(?:function|class)\s+([A-Za-z_$][\w$]*)/g,
  )) {
    add(match[1], match.index);
  }
  for (const match of searchable.matchAll(
    /\bexport\s+(?:const|let|var)\s+([^;]+)(?:;|$)/g,
  )) {
    if (masked.slice(match.index, match.index + 6) !== "export") continue;
    const declaration = match[1];
    const firstName = /^\s*([A-Za-z_$][\w$]*)/.exec(declaration)?.[1];
    if (firstName) add(firstName, match.index);
    let parentheses = 0;
    let brackets = 0;
    let braces = 0;
    let start = 0;
    const pieces = [];
    for (let index = 0; index <= declaration.length; index += 1) {
      const character = declaration[index];
      if (character === "(") parentheses += 1;
      else if (character === ")") parentheses -= 1;
      else if (character === "[") brackets += 1;
      else if (character === "]") brackets -= 1;
      else if (character === "{") braces += 1;
      else if (character === "}") braces -= 1;
      if (
        (character === "," || index === declaration.length) &&
        parentheses === 0 &&
        brackets === 0 &&
        braces === 0
      ) {
        pieces.push(declaration.slice(start, index));
        start = index + 1;
      }
    }
    for (const piece of pieces) {
      const name = /^\s*([A-Za-z_$][\w$]*)/.exec(piece)?.[1];
      if (name) add(name, match.index);
    }
  }

  for (const match of searchable.matchAll(/\bexport\s*\{([^}]+)\}/g)) {
    if (masked.slice(match.index, match.index + 6) !== "export") continue;
    const after = searchable.slice(match.index + match[0].length).trimStart();
    if (after.startsWith("from")) continue;
    for (const binding of namedSpecifiers(match[1], true)) {
      add(binding.exported, match.index);
    }
  }

  return entries;
}

function createModuleAnalyzer(sources) {
  const syntaxCache = new Map();
  const infoCache = new Map();

  const sourceFor = (path) => {
    const normalized = resolve(path);
    return (
      sources.get(normalized) ??
      (isFile(normalized) ? readFileSync(normalized, "utf8") : undefined)
    );
  };
  const syntaxFor = (path) => {
    const normalized = resolve(path);
    if (!syntaxCache.has(normalized)) {
      const source = sourceFor(normalized);
      syntaxCache.set(normalized, source === undefined ? [] : moduleReferences(source));
    }
    return syntaxCache.get(normalized);
  };
  const infoFor = (path) => {
    const normalized = resolve(path);
    if (infoCache.has(normalized)) return infoCache.get(normalized);
    const source = sourceFor(normalized);
    if (source === undefined || !JAVASCRIPT_EXTENSIONS.has(extname(normalized))) {
      return undefined;
    }

    const info = { entries: directExportEntries(source), source };
    infoCache.set(normalized, info);
    for (const reference of syntaxFor(normalized)) {
      if (reference.kind !== "esm-reexport" || !reference.specifier.startsWith(".")) continue;
      const target = resolveImportFile(normalized, reference.specifier);
      if (reference.namespaceExport) {
        if (!info.entries.has(reference.namespaceExport)) {
          info.entries.set(reference.namespaceExport, {
            name: reference.namespaceExport,
            index: reference.index,
          });
        }
      } else if (reference.wildcard && target !== undefined) {
        const targetInfo = infoFor(target);
        for (const [name] of targetInfo?.entries ?? []) {
          if (name !== "default" && !info.entries.has(name)) {
            info.entries.set(name, { name, index: reference.index });
          }
        }
      } else {
        for (const binding of reference.named) {
          if (!info.entries.has(binding.exported)) {
            info.entries.set(binding.exported, {
              name: binding.exported,
              index: reference.index,
            });
          }
        }
      }
    }
    return info;
  };

  return { infoFor, syntaxFor };
}

function aliasHasConsumer(aliasName, javascript, sources, maskedSources) {
  const escaped = aliasName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const thisDot =
    /^[A-Za-z_$][\w$]*$/.test(aliasName) &&
    new RegExp(`\\bthis\\s*\\.\\s*${escaped}\\b`);
  const rawCypressConsumer = new RegExp(
    "\\bcy\\s*(?:\\.\\s*(?:get|wait)|\\[\\s*[\"'`](?:get|wait)[\"'`]\\s*\\])" +
      "\\s*\\(\\s*(?:\\[\\s*)?[\"'`]@" +
      escaped +
      "(?:\\.[^\"'`]+)?[\"'`]",
    "g",
  );
  const rawThisConsumer = new RegExp(
    "\\bthis\\s*\\[\\s*[\"'`]" + escaped + "[\"'`]\\s*\\]",
    "g",
  );

  return javascript.some((candidate) => {
    const masked = maskedSources.get(candidate);
    if (thisDot && thisDot.test(masked)) return true;
    const searchable = stripComments(sources.get(candidate));
    for (const pattern of [rawCypressConsumer, rawThisConsumer]) {
      pattern.lastIndex = 0;
      for (const match of searchable.matchAll(pattern)) {
        const keyword = match[0].startsWith("cy") ? "cy" : "this";
        if (masked.slice(match.index, match.index + keyword.length) === keyword) return true;
      }
    }
    return false;
  });
}

function validateUnusedExportsAndAliases(
  root,
  javascript,
  sources,
  analyzer,
  errors,
) {
  const resourceModules = new Set(javascript.map((path) => resolve(path)));
  const consumed = new Map(javascript.map((path) => [resolve(path), new Set()]));
  const maskedSources = new Map(
    javascript.map((path) => [path, maskNonCode(sources.get(path))]),
  );

  for (const importer of javascript) {
    for (const reference of analyzer.syntaxFor(importer)) {
      if (!reference.specifier.startsWith(".")) continue;
      const target = resolveImportFile(importer, reference.specifier);
      const normalizedTarget = target === undefined ? undefined : resolve(target);
      if (normalizedTarget === undefined || !resourceModules.has(normalizedTarget)) continue;
      const targetConsumed = consumed.get(normalizedTarget);
      const targetExports = analyzer.infoFor(normalizedTarget)?.entries ?? new Map();
      if (reference.kind === "esm-import") {
        if (reference.defaultImport) targetConsumed.add("default");
        for (const binding of reference.named) targetConsumed.add(binding.imported);
        if (reference.namespace) {
          for (const [name] of targetExports) targetConsumed.add(name);
        }
      } else if (reference.kind === "esm-reexport") {
        for (const binding of reference.named) targetConsumed.add(binding.imported);
        if (reference.wildcard || reference.namespaceExport) {
          for (const [name] of targetExports) {
            if (!reference.wildcard || name !== "default") targetConsumed.add(name);
          }
        }
      } else if (reference.kind === "dynamic-import" || reference.kind === "require") {
        for (const [name] of targetExports) targetConsumed.add(name);
      }
    }
  }

  for (const path of javascript) {
    const relativePath = normalizePath(relative(root, path));
    const source = sources.get(path);
    for (const exported of analyzer.infoFor(path)?.entries.values() ?? []) {
      if (!consumed.get(resolve(path)).has(exported.name)) {
        addError(
          errors,
          "QAAPI-014",
          `export sem consumidor no recurso: ${exported.name}`,
          relativePath,
          lineAt(source, exported.index),
        );
      }
    }

    const masked = maskedSources.get(path);
    const searchable = stripComments(source);
    const aliasPattern = /\.as\s*\(\s*(["'`])([^"'`]+)\1/g;
    for (const alias of searchable.matchAll(aliasPattern)) {
      if (masked[alias.index] !== ".") continue;
      if (!aliasHasConsumer(alias[2], javascript, sources, maskedSources)) {
        addError(
          errors,
          "QAAPI-015",
          `alias Cypress sem consumidor: @${alias[2]}`,
          relativePath,
          lineAt(source, alias.index),
        );
      }
    }
  }
}

function firstMemberCall(source, object, member) {
  const masked = maskNonCode(source);
  const dot = new RegExp(
    `\\b${object}\\s*(?:\\?\\.\\s*|\\.\\s*)${member}\\s*\\(`,
  ).exec(masked);
  const bracketPattern = new RegExp(
    `\\b${object}\\s*(?:\\?\\.\\s*)?\\[\\s*(["'\`])${member}\\1\\s*\\]\\s*\\(`,
    "g",
  );
  let bracket;
  const searchable = stripComments(source);
  for (const match of searchable.matchAll(bracketPattern)) {
    if (masked.slice(match.index, match.index + object.length) === object) {
      bracket = match;
      break;
    }
  }
  if (!dot) return bracket;
  if (!bracket) return dot;
  return dot.index <= bracket.index ? dot : bracket;
}

function firstAssertionUse(source, expectCalls) {
  const masked = maskNonCode(source);
  const indexes = expectCalls.map(({ index }) => index);
  for (const pattern of [
    /\.\s*should\s*\(/g,
    /\bassert\s*\(/g,
    /\bassert\s*\.\s*[A-Za-z_$][\w$]*\s*\(/g,
  ]) {
    const match = pattern.exec(masked);
    if (match) indexes.push(match.index);
  }
  return indexes.length === 0 ? undefined : Math.min(...indexes);
}

function isBlankMessage(argument) {
  const normalized = stripComments(argument ?? "").trim();
  if (normalized === "") return true;
  const quote = normalized[0];
  if (!["'", '"', "`"].includes(quote) || normalized.at(-1) !== quote) return false;
  const content = normalized.slice(1, -1);
  return !content.includes("${") && content.trim() === "";
}

function isEmptyTestCallback(argument) {
  const normalized = stripComments(argument ?? "").trim();
  return (
    /^(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{\s*\}$/.test(
      normalized,
    ) ||
    /^(?:async\s+)?function(?:\s+[A-Za-z_$][\w$]*)?\s*\([^)]*\)\s*\{\s*\}$/.test(
      normalized,
    )
  );
}

// Sobe a partir de `root` procurando o graph.json do Graphify em .agents/state/qa-api/.
function descobrirGraph(root, explicito) {
  if (explicito) return existsSync(explicito) ? explicito : undefined;
  let atual = resolve(root);
  for (let nivel = 0; nivel < 8; nivel += 1) {
    for (const rel of [
      join(".agents", "state", "qa-api", "graph.json"),
      join(".agents", "state", "qa-api", "graphify-out", "graph.json"),
    ]) {
      const candidato = join(atual, rel);
      if (existsSync(candidato)) return candidato;
    }
    const pai = dirname(atual);
    if (pai === atual) break;
    atual = pai;
  }
  return undefined;
}

// Valida o manifesto (gabarito) do recurso: QAAPI-021/022/024 e o cruzamento QAAPI-023.
function validarGabarito(root, options, errors, warnings) {
  const manifestoPath = caminhoManifesto(root);
  const rel = normalizePath(relative(root, manifestoPath));
  if (!existsSync(manifestoPath)) {
    if (options.requireManifest) {
      addError(
        errors,
        "QAAPI-021",
        "manifesto _support/cobertura.json ausente (e o gabarito da cobertura)",
        rel,
      );
    }
    return;
  }
  const rawText = readFileSync(manifestoPath, "utf8");
  let dados;
  try {
    dados = JSON.parse(rawText);
  } catch (error) {
    addError(errors, "QAAPI-024", `manifesto com JSON invalido: ${error.message}`, rel);
    return;
  }
  const resultado = validarManifesto(dados, {
    arquivo: rel,
    rawText,
    estrito: options.manifestStrict ?? false,
  });
  for (const erro of resultado.errors) errors.push(erro);

  // QAAPI-023: cruzamento com o inventario do backend (somente aviso).
  if (options.skipGraph) return;
  const graphPath = descobrirGraph(root, options.graph);
  if (!graphPath) return; // sem mapa, check pulado silenciosamente
  const graph = lerGraph(graphPath);
  const graphRel = normalizePath(relative(root, graphPath));
  if (!graph.reconhecido) {
    warnings.push({
      code: "QAAPI-023",
      message: `graph.json presente mas ${graph.motivo ?? "sem rotas reconheciveis"}; cruzamento pulado`,
      file: graphRel,
    });
    return;
  }
  const endpoints = Array.isArray(dados.endpoints)
    ? dados.endpoints.map((item) => item?.endpoint).filter((item) => typeof item === "string")
    : [];
  const cruz = cruzarComManifesto(graph.rotas, endpoints, { arquivo: graphRel });
  for (const aviso of cruz.warnings) warnings.push(aviso);
}

export function validateSuite(directory, options = {}) {
  const root = resolve(directory);
  const baseSpecs = options.baseSpecs ?? DEFAULT_BASE_SPECS;
  const allowOperationSpecs = options.allowOperationSpecs ?? false;
  const subdomainsRequested = options.subdomains ?? false;
  const errors = [];
  const warnings = [];

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    addError(errors, "QAAPI-001", "diretorio do recurso nao existe", normalizePath(root));
    return { valid: false, root: normalizePath(root), files: 0, specs: 0, errors, warnings };
  }

  // Modo gabarito: valida apenas o manifesto, sem exigir specs (fase de planejamento).
  if (options.manifestOnly) {
    validarGabarito(root, options, errors, warnings);
    errors.sort((left, right) =>
      `${left.file ?? ""}:${left.line ?? 0}:${left.code}`.localeCompare(
        `${right.file ?? ""}:${right.line ?? 0}:${right.code}`,
      ),
    );
    return {
      valid: errors.length === 0,
      root: normalizePath(root),
      files: 0,
      specs: 0,
      errors,
      warnings,
      manifestOnly: true,
    };
  }

  const files = filesUnder(root);
  const relativeFiles = new Set(
    files.map((path) => normalizePath(relative(root, path))),
  );
  for (const path of files) {
    const extension = extname(path);
    const name = basename(path);
    if (
      (JAVASCRIPT_EXTENSIONS.has(extension.toLowerCase()) &&
        !JAVASCRIPT_EXTENSIONS.has(extension)) ||
      (/\.cy\.js$/i.test(name) && !name.endsWith(".cy.js"))
    ) {
      addError(
        errors,
        "QAAPI-017",
        "nomes e extensoes JavaScript devem usar a caixa canonica",
        normalizePath(relative(root, path)),
      );
    }
  }
  const javascript = files.filter((path) => JAVASCRIPT_EXTENSIONS.has(extname(path)));
  const specs = javascript.filter((path) => path.endsWith(".cy.js"));
  const sources = new Map(javascript.map((path) => [path, readFileSync(path, "utf8")]));
  const analyzer = createModuleAnalyzer(sources);

  // Sub-dominios: em recurso grande e composto, os specs-base ficam dentro de cada
  // subpasta de sub-dominio e um unico _support/ na raiz e' compartilhado. Ativar esse
  // modo por opt-in (--sub-dominios) ou por auto-deteccao conservadora: ha specs em
  // subpasta e nenhum spec-base na raiz, de modo que o layout plano nunca e' afetado.
  const subdomainDirs = [
    ...new Set(
      specs
        .map((path) => normalizePath(relative(root, path)).split("/"))
        .filter((segments) => segments.length > 1 && segments[0] !== "_support")
        .map((segments) => segments[0]),
    ),
  ];
  const baseSpecsAtRoot = baseSpecs.some((spec) => relativeFiles.has(normalizePath(spec)));
  const subdomainMode =
    baseSpecs.length > 0 &&
    subdomainDirs.length > 0 &&
    (subdomainsRequested || !baseSpecsAtRoot);

  if (subdomainMode) {
    for (const dir of subdomainDirs) {
      for (const required of baseSpecs) {
        const expected = `${dir}/${required}`;
        if (!relativeFiles.has(normalizePath(expected))) {
          addError(
            errors,
            "QAAPI-002",
            `spec-base ausente no sub-dominio ${dir}: ${required}`,
            expected,
          );
        }
      }
    }
  } else {
    for (const required of baseSpecs) {
      if (!relativeFiles.has(normalizePath(required))) {
        addError(errors, "QAAPI-002", `spec-base ausente: ${required}`, required);
      }
    }
  }
  if (!relativeFiles.has("_support/api.js")) {
    addError(errors, "QAAPI-003", "client do recurso ausente: _support/api.js", "_support/api.js");
  }
  if (specs.length === 0) {
    addError(errors, "QAAPI-016", "suite deve conter ao menos um spec *.cy.js");
  }

  validateForbiddenArtifacts(root, files, errors);
  validateUnusedExportsAndAliases(root, javascript, sources, analyzer, errors);

  for (const path of javascript) {
    const relativePath = normalizePath(relative(root, path));
    const name = basename(path);
    const source = sources.get(path);
    const masked = maskNonCode(source);
    const expectCalls = findCalls(source, "expect");

    const references = relativeImports(source);
    for (const imported of references) {
      const target = resolveImportFile(path, imported.specifier);
      if (target === undefined) {
        addError(
          errors,
          "QAAPI-004",
          `import relativo nao resolvido: ${imported.specifier}`,
          relativePath,
          lineAt(source, imported.index),
        );
        continue;
      }
      if (
        ["esm-import", "esm-reexport"].includes(imported.kind) &&
        [".js", ".mjs"].includes(extname(target))
      ) {
        const available = analyzer.infoFor(target)?.entries ?? new Map();
        const required = [];
        if (imported.kind === "esm-import" && imported.defaultImport) {
          required.push("default");
        }
        for (const binding of imported.named ?? []) required.push(binding.imported);
        for (const binding of required) {
          if (!available.has(binding)) {
            addError(
              errors,
              "QAAPI-004",
              `import relativo solicita export ausente: ${binding} em ${imported.specifier}`,
              relativePath,
              lineAt(source, imported.index),
            );
          }
        }
      }
    }

    const directRequest = firstMemberCall(source, "cy", "request");
    if (directRequest) {
      addError(
        errors,
        "QAAPI-005",
        "cy.request deve permanecer no client compartilhado, fora do recurso",
        relativePath,
        lineAt(source, directRequest.index),
      );
    }

    if (path.endsWith(".cy.js")) {
      if (!hasShortHeader(source)) {
        addError(
          errors,
          "QAAPI-006",
          "spec deve comecar com cabecalho JSDoc curto e descritivo",
          relativePath,
          1,
        );
      }

      if (!allowOperationSpecs && OPERATION_SPEC_NAMES.has(name.toLowerCase())) {
        addError(
          errors,
          "QAAPI-007",
          "spec por operacao nao permitido; agrupe em crud, validacoes, seguranca ou capacidade",
          relativePath,
        );
      }

      const testCalls = ["it", "test", "specify"].flatMap((testName) =>
        findCalls(source, testName),
      );
      if (testCalls.length === 0) {
        addError(
          errors,
          "QAAPI-018",
          "spec deve conter ao menos um teste ativo",
          relativePath,
          1,
        );
      }
      for (const testCall of testCalls) {
        const argumentsList = callArguments(source, testCall);
        if (
          argumentsList.length < 2 ||
          isEmptyTestCallback(argumentsList.at(-1))
        ) {
          addError(
            errors,
            "QAAPI-018",
            "teste vazio ou apenas comentado nao e permitido",
            relativePath,
            lineAt(source, testCall.index),
          );
        }
      }

      // QAAPI-020: todo it precisa das tags @endpoint e @cat (CAT-01..12) no comentario imediatamente acima.
      for (const testCall of testCalls) {
        const lineStart = source.lastIndexOf("\n", testCall.index - 1) + 1;
        const linhasAcima = source.slice(0, lineStart).split(/\r?\n/);
        const comentarios = [];
        for (let indice = linhasAcima.length - 1; indice >= 0; indice -= 1) {
          const linha = linhasAcima[indice].trim();
          if (linha === "") continue;
          if (linha.startsWith("//")) {
            comentarios.unshift(linha);
            continue;
          }
          break;
        }
        const bloco = comentarios.join(" ");
        const catMatch = bloco.match(/@cat\s+(CAT-\d{2})/);
        if (!/@endpoint\s+\S/.test(bloco) || !catMatch) {
          addError(
            errors,
            "QAAPI-020",
            "it sem tag @endpoint/@cat no comentario acima; toda cobertura precisa ser rastreavel",
            relativePath,
            lineAt(source, testCall.index),
          );
        } else if (!/^CAT-(0[1-9]|1[0-2])$/.test(catMatch[1])) {
          addError(
            errors,
            "QAAPI-020",
            `@cat invalido "${catMatch[1]}"; use CAT-01 a CAT-12`,
            relativePath,
            lineAt(source, testCall.index),
          );
        }
      }

      // QAAPI-019: parametro de callback de uma letra em .then esconde o dominio (ex.: .then((r) => ...)).
      const parametroOpacoThen = /\.then\(\s*\(\s*([a-z])\s*\)\s*=>/g;
      let opaco;
      while ((opaco = parametroOpacoThen.exec(masked)) !== null) {
        addError(
          errors,
          "QAAPI-019",
          `parametro de callback de uma letra ("${opaco[1]}") nao e permitido em .then; use um nome de dominio`,
          relativePath,
          lineAt(source, opaco.index),
        );
      }
    }

    for (const call of expectCalls) {
      const secondArgument = callArguments(source, call)[1];
      if (isBlankMessage(secondArgument)) {
        addError(
          errors,
          "QAAPI-008",
          "expect deve possuir mensagem diagnostica nao vazia como segundo argumento",
          relativePath,
          lineAt(source, call.index),
        );
      }
    }

    const exclusive = /\b(?:it|test|specify|describe|context)\s*\.\s*(?:skip|only)\s*\(/.exec(
      masked,
    );
    if (exclusive) {
      addError(
        errors,
        "QAAPI-009",
        "skip/only nao e permitido na suite entregue",
        relativePath,
        lineAt(source, exclusive.index),
      );
    }

    const fixedWait = /\bcy\s*\.\s*wait\s*\(\s*\d[\d_]*(?:\.\d+)?\b/.exec(masked);
    if (fixedWait) {
      addError(
        errors,
        "QAAPI-010",
        "cy.wait com tempo fixo nao e permitido",
        relativePath,
        lineAt(source, fixedWait.index),
      );
    }

    const assertionIndex = firstAssertionUse(source, expectCalls);
    if (
      ["api.js", "factories.js", "payload.js", "helpers.js", "contrato.js", "endpoints.js"].includes(name) &&
      assertionIndex !== undefined
    ) {
      addError(
        errors,
        "QAAPI-012",
        `${name} nao pode conter expect, should ou assert; mova o oraculo para o spec ou asserts.js`,
        relativePath,
        lineAt(source, assertionIndex),
      );
    }

    if (name === "asserts.js") {
      const requestIndexes = [];
      if (directRequest) requestIndexes.push(directRequest.index);
      const apiRequestCall = findCalls(source, "apiRequest")[0];
      if (apiRequestCall) requestIndexes.push(apiRequestCall.index);
      const apiMember =
        /\b[A-Za-z_$][\w$]*Api\s*\.\s*[A-Za-z_$][\w$]*\s*\(/.exec(masked);
      if (apiMember) requestIndexes.push(apiMember.index);
      for (const reference of analyzer.syntaxFor(path)) {
        if (/(?:^|[/\\])(?:client|api)\.[cm]?js$/i.test(reference.specifier)) {
          requestIndexes.push(reference.index);
        }
      }
      if (requestIndexes.length > 0) {
        const requestIndex = Math.min(...requestIndexes);
        addError(
          errors,
          "QAAPI-013",
          "asserts.js deve receber respostas prontas e nao executar nem importar requests",
          relativePath,
          lineAt(source, requestIndex),
        );
      }
    }
  }

  // Gate do manifesto (gabarito): valida sempre que existir; opcionalmente exige que exista.
  validarGabarito(root, options, errors, warnings);

  errors.sort((left, right) =>
    `${left.file ?? ""}:${left.line ?? 0}:${left.code}`.localeCompare(
      `${right.file ?? ""}:${right.line ?? 0}:${right.code}`,
    ),
  );

  return {
    valid: errors.length === 0,
    root: normalizePath(root),
    files: files.length,
    specs: specs.length,
    errors,
    warnings,
  };
}

export function formatHuman(result) {
  const warnings = result.warnings ?? [];
  const avisos = warnings.map(({ code, message, file }) => {
    const location = file === undefined ? "" : ` ${file}`;
    return `AVISO [${code}]${location} - ${message}`;
  });

  if (result.valid) {
    const cabecalho = result.manifestOnly
      ? `MANIFESTO VALIDO: ${result.root}`
      : `SUITE VALIDA: ${result.root} (${result.specs} specs, ${result.files} arquivos)`;
    return [cabecalho, ...avisos].join("\n");
  }

  const details = result.errors.map(({ code, message, file, line }) => {
    const location = file === undefined ? "" : ` ${file}${line === undefined ? "" : `:${line}`}`;
    return `[${code}]${location} - ${message}`;
  });
  const cabecalho = result.manifestOnly
    ? `MANIFESTO INVALIDO: ${result.root} (${result.errors.length} erro(s))`
    : `SUITE INVALIDA: ${result.root} (${result.errors.length} erro(s))`;
  return [cabecalho, ...details, ...avisos].join("\n");
}

function run(argv) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    process.stderr.write(`ERRO DE USO: ${error.message}\n${HELP}\n`);
    return 2;
  }

  if (options.help) {
    process.stdout.write(`${HELP}\n`);
    return 0;
  }
  if (options.directory === undefined) {
    process.stderr.write(`ERRO DE USO: informe o diretorio do recurso\n${HELP}\n`);
    return 2;
  }

  const result = validateSuite(options.directory, options);
  const output = options.json ? JSON.stringify(result, null, 2) : formatHuman(result);
  (result.valid ? process.stdout : process.stderr).write(`${output}\n`);
  return result.valid ? 0 : 1;
}

const invokedPath = process.argv[1] === undefined ? undefined : resolve(process.argv[1]);
if (invokedPath === fileURLToPath(import.meta.url)) {
  process.exitCode = run(process.argv.slice(2));
}
