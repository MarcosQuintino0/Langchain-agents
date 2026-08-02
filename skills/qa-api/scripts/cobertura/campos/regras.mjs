// Regras da cobertura por campo: quais categorias cada campo deve enfrentar e o que
// e um motivo aceitavel para nao enfrenta-la.
//
// A unidade de cobertura declarada em catalogo-de-testes.md e endpoint x categoria x CAMPO.
// Este modulo materializa a parte "campo" das tres categorias cuja particao e por campo:
//   CAT-02  ausencia/nulidade   -> omitir o campo
//   CAT-03  tipo/formato/enum   -> enviar o tipo errado no campo
//   CAT-04  limites             -> probe de magnitude no campo
// As demais categorias continuam por endpoint e nao entram nesta conta.

export const CATEGORIAS_DE_CAMPO = Object.freeze(["CAT-02", "CAT-03", "CAT-04"]);

export const ESTADOS_DE_EXCECAO = Object.freeze(["naoAplica", "pendente", "bloqueada"]);

const TIPOS_COM_MAGNITUDE = new Set(["string", "number", "integer"]);

// CAT-04 exige uma fronteira mensuravel. Enum, const e boolean nao tem magnitude: o
// conjunto de valores permitidos ja e exercitado pela CAT-03, entao a categoria colapsa
// nela e a dispensa e automatica (o autor nao precisa escrever excecao).
export function temMagnitude(campo) {
  if (!campo) return false;
  if (campo.temEnum || campo.temConst) return false;
  return campo.tipos.some((tipo) => TIPOS_COM_MAGNITUDE.has(tipo));
}

export const PROFUNDIDADES = Object.freeze(["completa", "contrato"]);

// Categorias que este campo precisa enfrentar, dado o seu tipo e a profundidade do recurso.
//
// "contrato" existe porque um produto com dezenas de recursos sobre o MESMO handler generico
// nao ganha nada repetindo, recurso a recurso, o que ja foi provado uma vez: ausencia e limite
// sao comportamento do handler. O que muda de entidade para entidade sao os campos e os seus
// tipos — e isso continua cobrado. Reduzir profundidade e uma decisao explicita, nunca um
// silencio: o manifesto precisa dizer onde a profundidade completa foi exercida.
export function categoriasAplicaveis(campo, profundidade = "completa") {
  if (profundidade === "contrato") return ["CAT-03"];
  const aplicaveis = ["CAT-02", "CAT-03"];
  if (temMagnitude(campo)) aplicaveis.push("CAT-04");
  return aplicaveis;
}

// Motivo da dispensa por profundidade, para o relatorio nao parecer lacuna silenciosa.
export function motivoDaDispensaPorProfundidade(cat, handlerCobertoPor) {
  return `profundidade "contrato": ${cat} e comportamento do handler compartilhado, exercido em profundidade completa em "${handlerCobertoPor}"`;
}

// Motivo pelo qual a CAT-04 foi dispensada sozinha, para o relatorio explicar a ausencia.
export function motivoDaDispensaAutomatica(campo) {
  if (temMagnitude(campo)) return undefined;
  if (campo.temEnum || campo.temConst) {
    return "conjunto fechado de valores: a fronteira colapsa no proprio conjunto (CAT-03)";
  }
  return "tipo sem magnitude (comprimento ou valor) a delimitar";
}

// ---------------------------------------------------------------------------
// Justificativas
// ---------------------------------------------------------------------------

const JUSTIFICATIVA_MINIMA = 12;

const GENERICAS = new Set([
  "n/a",
  "na",
  "nao se aplica",
  "não se aplica",
  "nao aplica",
  "não aplica",
  "sem teste",
  "-",
  "--",
  "x",
  "?",
]);

// Desconhecimento disfarcado de prova. Estas frases descrevem o LIMITE DO AUTOR, nao a
// inexistencia da capacidade — logo sustentam "pendente" ou "bloqueada", nunca "naoAplica".
// Foi exatamente esse rebaixamento que apagou campos inteiros da cobertura.
const PADROES_DE_DESCONHECIMENTO = [
  // Nao localizei / nao consegui verificar.
  /n[ãa]o\s+(?:foi\s+poss[ií]vel\s+)?(?:achei|achou|encontr\w+|localiz\w+|identifiq\w+)/i,
  /n[ãa]o\s+(?:consegui|foi\s+poss[ií]vel)\s+(?:confirmar|verificar|determinar|ler|obter)/i,
  /desconhecid\w+|n[ãa]o\s+sei\b/i,

  // A regra nao esta escrita onde eu olhei. Ausencia de declaracao nao e ausencia de
  // regra: ela pode viver no servico, no banco ou em bean validation.
  /n[ãa]o\s+(?:est[áa]|esta|foi)\s+(?:declarad|document|especific|confirmad)\w*/i,
  /n[ãa]o\s+declara\w*\s+\w+/i,
  /n[ãa]o\s+(?:h[áa]|tem|t[êe]m)\s+(?:\w+\s+){0,2}?(?:regra|limite|fronteira|contrato|formato|enum|padr[ãa]o|restri[çc][ãa]o)/i,
  // Lista de substantivos: "sem enum/formato de entrada declarado".
  /sem\s+(?:(?:regra|limite|fronteira|contrato|formato|enum|padr[ãa]o|restri[çc][ãa]o|m[íi]n|m[áa]x)\w*[\s,/]*(?:ou\s+)?)+(?:de\s+\w+\s+)?(?:declarad|confirmad|document|expost|definid)\w*/i,

  // A fonte nao esta ao meu alcance (dependencia compilada, jar, fonte ausente).
  /compilad[oa]s?\b/i,
  /indispon[ií]vel|n[ãa]o\s+fornecid\w+/i,
  /sem\s+(?:fonte|c[óo]digo[\s-]fonte)\b/i,
  /(?:c[óo]digo\s+)?(?:n[ãa]o\s+)?dispon[ií]vel\s+(?:nas?\s+fontes?|no\s+reposit[óo]rio)/i,
];

export function justificativaFraca(texto) {
  const limpo = String(texto ?? "").trim();
  if (limpo === "") return true;
  if (GENERICAS.has(limpo.toLowerCase())) return true;
  return limpo.replace(/\s+/g, " ").length < JUSTIFICATIVA_MINIMA;
}

// Devolve o trecho que denuncia desconhecimento, ou undefined quando o motivo se sustenta.
export function trechoDeDesconhecimento(texto) {
  const limpo = String(texto ?? "");
  for (const padrao of PADROES_DE_DESCONHECIMENTO) {
    const encontrado = padrao.exec(limpo);
    if (encontrado) return encontrado[0].trim();
  }
  return undefined;
}

// Interpreta o valor de uma excecao: "<estado>: <motivo>".
// Sem prefixo reconhecido, assume naoAplica (forma historica) e deixa o motivo inteiro.
export function interpretarExcecao(valor) {
  const texto = String(valor ?? "").trim();
  const separador = texto.indexOf(":");
  if (separador > 0) {
    const possivel = texto.slice(0, separador).trim();
    const encontrado = ESTADOS_DE_EXCECAO.find(
      (estado) => estado.toLowerCase() === possivel.toLowerCase(),
    );
    if (encontrado) {
      return { estado: encontrado, motivo: texto.slice(separador + 1).trim(), explicito: true };
    }
  }
  return { estado: "naoAplica", motivo: texto, explicito: false };
}
