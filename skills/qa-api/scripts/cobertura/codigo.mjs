// Mascaramento de codigo JavaScript compartilhado pelo gate (validar-suite-gerada) e pelo
// parser de tags do relatorio (tags.mjs). Fonte unica: garante que "o que e codigo real" seja
// decidido do mesmo jeito nos dois, sem divergencia (ex.: it comentado nao pode contar como teste).

// Decide se uma "/" naquela posicao inicia uma regex (e nao uma divisao).
export function canStartRegex(source, index) {
  let cursor = index - 1;
  while (cursor >= 0 && /\s/.test(source[cursor])) cursor -= 1;
  if (cursor < 0) return true;

  const previous = source[cursor];
  if (/[([{:;,=!?&|+\-*%^~<>]/.test(previous)) return true;
  if (!/[A-Za-z_$]/.test(previous)) return false;

  let start = cursor;
  while (start > 0 && /[\w$]/.test(source[start - 1])) start -= 1;
  return /^(?:await|case|delete|do|else|in|instanceof|of|return|throw|typeof|void|yield)$/.test(
    source.slice(start, cursor + 1),
  );
}

// Substitui por espacos TUDO que nao e codigo: comentarios, strings, templates e regex.
// Mantem quebras de linha e comprimento (as posicoes/indices continuam validos).
export function maskNonCode(source) {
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

// Substitui por espacos apenas os COMENTARIOS, preservando strings/templates/regex intactos.
// Usado quando precisamos ignorar codigo comentado mas ainda ler o conteudo das strings
// (ex.: o titulo dentro de it("...")).
export function stripComments(source) {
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
