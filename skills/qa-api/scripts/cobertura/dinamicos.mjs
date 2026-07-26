// Resolucao de titulos data-driven: descobre os titulos que o Cypress realmente produziu a
// partir de um `[...].forEach(...)` com array literal no proprio arquivo.
//
// O problema: um `it` com titulo template gera N execucoes, e o report.json guarda os titulos
// ja resolvidos. O casamento e por titulo exato, entao o template nunca acha par e a celula
// fica "declarada" mesmo tendo passado. Sem isso, usar data-driven custa cobertura — e o autor
// acaba escrevendo dezenas de `it` iguais na mao so para o relatorio enxergar.
//
// A regra que mantem isso confiavel: **resolver so o que da para ler com certeza**. Qualquer
// forma que exija executar codigo (array vindo de import, `.filter(...)`, expressao no
// template) devolve undefined e o chamador mantem o comportamento atual. O modulo nunca chuta:
// o pior caso dele e o comportamento de hoje.

import { maskNonCode } from "./codigo.mjs";

const LIMITE_CASOS = 200; // guarda contra array gigante ou parse patologico

// ---------------------------------------------------------------------------
// Parser estrito de literal (subconjunto de JS: array, objeto, string, numero, bool, null)
// ---------------------------------------------------------------------------

function criarLeitor(texto) {
  let posicao = 0;
  const pularEspacos = () => {
    while (posicao < texto.length && /\s/.test(texto[posicao])) posicao += 1;
  };
  return {
    get pos() {
      return posicao;
    },
    set pos(valor) {
      posicao = valor;
    },
    atual: () => texto[posicao],
    avancar: () => {
      posicao += 1;
    },
    pularEspacos,
    texto,
  };
}

function lerString(leitor) {
  const aspa = leitor.atual();
  if (aspa !== '"' && aspa !== "'" && aspa !== "`") return undefined;
  leitor.avancar();
  let valor = "";
  while (leitor.pos < leitor.texto.length) {
    const c = leitor.atual();
    if (c === "\\") {
      const seguinte = leitor.texto[leitor.pos + 1];
      // Escapes usados em titulo; qualquer outro e devolvido literalmente.
      valor += { n: "\n", t: "\t", r: "\r" }[seguinte] ?? seguinte;
      leitor.avancar();
      leitor.avancar();
      continue;
    }
    if (c === aspa) {
      leitor.avancar();
      return valor;
    }
    // Template com interpolacao dentro do DADO nao e literal resolvivel.
    if (aspa === "`" && c === "$" && leitor.texto[leitor.pos + 1] === "{") return undefined;
    valor += c;
    leitor.avancar();
  }
  return undefined;
}

function lerChave(leitor) {
  leitor.pularEspacos();
  const comAspas = lerString(leitor);
  if (comAspas !== undefined) return comAspas;
  const resto = leitor.texto.slice(leitor.pos);
  const identificador = /^[A-Za-z_$][\w$]*/.exec(resto);
  if (!identificador) return undefined;
  leitor.pos += identificador[0].length;
  return identificador[0];
}

function lerValor(leitor) {
  leitor.pularEspacos();
  const c = leitor.atual();
  if (c === undefined) return undefined;
  if (c === '"' || c === "'" || c === "`") return lerString(leitor);
  if (c === "{") return lerObjeto(leitor);
  if (c === "[") return lerArray(leitor);

  const resto = leitor.texto.slice(leitor.pos);
  const literal = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/.exec(resto);
  if (!literal) return undefined; // identificador, chamada, operador: nao e literal
  leitor.pos += literal[0].length;
  if (literal[0] === "true") return true;
  if (literal[0] === "false") return false;
  if (literal[0] === "null") return null;
  return Number(literal[0]);
}

function lerObjeto(leitor) {
  if (leitor.atual() !== "{") return undefined;
  leitor.avancar();
  const objeto = {};
  for (;;) {
    leitor.pularEspacos();
    if (leitor.atual() === "}") {
      leitor.avancar();
      return objeto;
    }
    const chave = lerChave(leitor);
    if (chave === undefined) return undefined;
    leitor.pularEspacos();
    if (leitor.atual() !== ":") return undefined; // shorthand ou spread: nao resolvivel
    leitor.avancar();
    const valor = lerValor(leitor);
    if (valor === undefined) return undefined;
    objeto[chave] = valor;
    leitor.pularEspacos();
    if (leitor.atual() === ",") leitor.avancar();
    else if (leitor.atual() !== "}") return undefined;
  }
}

function lerArray(leitor) {
  if (leitor.atual() !== "[") return undefined;
  leitor.avancar();
  const itens = [];
  for (;;) {
    leitor.pularEspacos();
    if (leitor.atual() === "]") {
      leitor.avancar();
      return itens;
    }
    const valor = lerValor(leitor);
    if (valor === undefined) return undefined;
    itens.push(valor);
    if (itens.length > LIMITE_CASOS) return undefined;
    leitor.pularEspacos();
    if (leitor.atual() === ",") leitor.avancar();
    else if (leitor.atual() !== "]") return undefined;
  }
}

// Interpreta o texto de um array literal. Devolve undefined para qualquer coisa fora do
// subconjunto suportado — e a valvula que impede o modulo de adivinhar.
export function lerArrayLiteral(texto) {
  const leitor = criarLeitor(texto);
  leitor.pularEspacos();
  const valor = lerArray(leitor);
  if (valor === undefined) return undefined;
  leitor.pularEspacos();
  return leitor.pos === texto.length ? valor : undefined;
}

// ---------------------------------------------------------------------------
// Localizacao do forEach que envolve o it
// ---------------------------------------------------------------------------

// Casa a chave/colchete de abertura em `posicao` com o seu fechamento, ignorando strings e
// comentarios (por isso o texto mascarado). Devolve o indice do fechamento ou -1.
function fecharEm(mascarado, posicao, abre, fecha) {
  let profundidade = 0;
  for (let i = posicao; i < mascarado.length; i += 1) {
    const c = mascarado[i];
    if (c === abre) profundidade += 1;
    else if (c === fecha) {
      profundidade -= 1;
      if (profundidade === 0) return i;
    }
  }
  return -1;
}

// Encontra o `[` que abre o array imediatamente anterior a `.forEach`, se houver.
function inicioDoArray(mascarado, posicaoDoPonto) {
  let i = posicaoDoPonto - 1;
  while (i >= 0 && /\s/.test(mascarado[i])) i -= 1;
  if (mascarado[i] !== "]") return -1;
  let profundidade = 0;
  for (; i >= 0; i -= 1) {
    const c = mascarado[i];
    if (c === "]") profundidade += 1;
    else if (c === "[") {
      profundidade -= 1;
      if (profundidade === 0) return i;
    }
  }
  return -1;
}

// Interpreta o texto entre o `(` do forEach e a seta: e o que liga cada caso do array ao
// nome que o template usa. Tres formas cobrem os specs reais:
//   ({ campo, rotulo })      -> destructuring: o binding e o proprio objeto do caso
//   (endpoint) / endpoint    -> identificador: binding { endpoint: caso } (caso pode ser string)
//   (caso, indice)           -> segundo identificador recebe o indice, como no proprio JS
// Qualquer outra forma (default, rename, destructuring aninhado) devolve undefined e o
// binding volta a ser o proprio caso — o comportamento que o modulo sempre teve.
function lerParametros(texto) {
  const limpo = texto.trim().replace(/\)\s*$/, "").replace(/^\(/, "").trim();
  const destructuring = /^\{[^{}]*\}\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?$/.exec(limpo);
  if (destructuring) return { forma: "destructuring", indice: destructuring[1] };
  const identificador = /^([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?$/.exec(limpo);
  if (identificador) return { forma: "identificador", nome: identificador[1], indice: identificador[2] };
  return undefined;
}

// Lista os blocos data-driven do arquivo: array literal + corpo do callback.
export function blocosDataDriven(source) {
  const mascarado = maskNonCode(source);
  const blocos = [];
  const re = /\.forEach\s*\(/g;
  let match;
  while ((match = re.exec(mascarado)) !== null) {
    const inicioArray = inicioDoArray(mascarado, match.index);
    if (inicioArray < 0) continue; // alvo nomeado (const/import): nao resolvivel
    const fimArray = fecharEm(mascarado, inicioArray, "[", "]");
    if (fimArray < 0) continue;

    // Corpo do callback: primeira chave depois da seta.
    const seta = mascarado.indexOf("=>", match.index);
    if (seta < 0) continue;
    const abreCorpo = mascarado.indexOf("{", seta);
    if (abreCorpo < 0) continue;
    const fechaCorpo = fecharEm(mascarado, abreCorpo, "{", "}");
    if (fechaCorpo < 0) continue;

    const casos = lerArrayLiteral(source.slice(inicioArray, fimArray + 1));
    if (!casos || casos.length === 0) continue;
    const parametros = lerParametros(mascarado.slice(match.index + match[0].length, seta));
    blocos.push({ casos, parametros, inicioCorpo: abreCorpo, fimCorpo: fechaCorpo });
  }
  return blocos;
}

// Bloco data-driven mais interno que contem o offset do it, se houver.
export function blocoDoIt(offsetDoIt, blocos) {
  const envolventes = (blocos ?? []).filter(
    (bloco) => offsetDoIt > bloco.inicioCorpo && offsetDoIt < bloco.fimCorpo,
  );
  if (envolventes.length === 0) return undefined;
  return envolventes.reduce((menor, atual) =>
    atual.fimCorpo - atual.inicioCorpo < menor.fimCorpo - menor.inicioCorpo ? atual : menor,
  );
}

// Um binding por caso do bloco: o objeto contra o qual titulo E tag sao resolvidos. Segue a
// semantica do proprio JavaScript — parametro identificador nomeia o caso inteiro; segundo
// parametro identificador recebe o indice e sombreia chave homonima do caso.
export function bindingsDoBloco(bloco) {
  const { casos, parametros } = bloco;
  return casos.map((caso, indice) => {
    if (parametros?.forma === "identificador") {
      const binding = { [parametros.nome]: caso };
      if (parametros.indice) binding[parametros.indice] = indice;
      return binding;
    }
    // destructuring (ou forma nao reconhecida, que preserva o comportamento historico)
    if (parametros?.indice && caso !== null && typeof caso === "object" && !Array.isArray(caso)) {
      return { ...caso, [parametros.indice]: indice };
    }
    return caso;
  });
}

// ---------------------------------------------------------------------------
// Resolucao do template
// ---------------------------------------------------------------------------

// Substitui ${identificador} pelo valor do caso. Aceita apenas identificador simples e acesso
// pontilhado (a.b): qualquer expressao (ternario, chamada, operador) devolve undefined.
export function resolverTemplate(titulo, caso) {
  if (!titulo.includes("${")) return titulo;
  let falhou = false;
  const resolvido = titulo.replace(/\$\{([^}]*)\}/g, (_, expressao) => {
    const caminho = expressao.trim();
    if (!/^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/.test(caminho)) {
      falhou = true;
      return "";
    }
    let valor = caso;
    for (const parte of caminho.split(".")) {
      if (valor === null || typeof valor !== "object" || !(parte in valor)) {
        falhou = true;
        return "";
      }
      valor = valor[parte];
    }
    if (valor === null || typeof valor === "object") {
      falhou = true;
      return "";
    }
    return String(valor);
  });
  return falhou ? undefined : resolvido;
}

// Titulos que o Cypress produziu para um `it` template dentro de um bloco data-driven.
// Devolve undefined quando nao da para resolver com certeza.
export function resolverTitulos(titulo, source, offsetDoIt, blocos) {
  if (!titulo || !titulo.includes("${")) return undefined;
  const bloco = blocoDoIt(offsetDoIt, blocos ?? blocosDataDriven(source));
  if (!bloco) return undefined;

  const titulos = [];
  for (const binding of bindingsDoBloco(bloco)) {
    const resolvido = resolverTemplate(titulo, binding);
    if (resolvido === undefined) return undefined; // um caso irresolvivel invalida o bloco
    titulos.push(resolvido);
  }
  return new Set(titulos).size === titulos.length ? titulos : undefined;
}
