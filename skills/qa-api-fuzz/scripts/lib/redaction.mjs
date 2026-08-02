const DEFAULT_MAX_STRING = 4000;

function compilePatterns(patterns = []) {
  return patterns.map((pattern) => new RegExp(pattern, "i"));
}

export function redactValue(value, patterns = [], { maxString = DEFAULT_MAX_STRING } = {}) {
  const compiled = compilePatterns(patterns);

  function visit(current, key = "") {
    if (compiled.some((pattern) => pattern.test(String(key)))) return "<omitido>";
    if (typeof current === "string") {
      return current.length > maxString
        ? `${current.slice(0, maxString)}<truncado length=${current.length}>`
        : current;
    }
    if (Array.isArray(current)) return current.map((item) => visit(item));
    if (current && typeof current === "object") {
      return Object.fromEntries(
        Object.entries(current).map(([childKey, item]) => [childKey, visit(item, childKey)]),
      );
    }
    return current;
  }

  return visit(value);
}

export function redactUrl(url, patterns = []) {
  try {
    const parsed = new URL(url, "http://qa-fuzz.local");
    const compiled = compilePatterns(patterns);
    for (const key of [...parsed.searchParams.keys()]) {
      if (compiled.some((pattern) => pattern.test(key))) parsed.searchParams.set(key, "<omitido>");
    }
    return parsed.origin === "http://qa-fuzz.local"
      ? `${parsed.pathname}${parsed.search}`
      : parsed.toString();
  } catch {
    return url;
  }
}
