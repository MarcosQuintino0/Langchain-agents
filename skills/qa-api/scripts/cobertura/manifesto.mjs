// Manifesto de cobertura (_support/cobertura.json): o "gabarito" que declara, por
// endpoint, quais categorias sao esperadas (cats) e quais nao se aplicam (naoAplica),
// cada exclusao com justificativa.
//
// Alem da contabilidade por categoria, o manifesto declara a superficie de ENTRADA de
// cada endpoint ("schemaEntrada" ou "semCorpo") e as excecoes por campo ("campos"). Essa
// dimensao e reconciliada em ./campos/, que usa o schema como denominador — aqui os
// campos sao apenas lidos e repassados, sem interpretacao.
//
// Duas responsabilidades:
//   lerManifesto(dir)        -> agrega os manifestos de um diretorio para o relatorio.
//   validarManifesto(dados)  -> nucleo dos checks QAAPI-021/022/024 usados pelo gate.

import { readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

import { CATS, CATS_SET } from "./catalogo.mjs";
import { normalizarEndpoint } from "./comum.mjs";

// Justificativas genericas que nao explicam nada (rejeitadas pelo QAAPI-022).
const JUSTIFICATIVAS_GENERICAS = new Set([
  "n/a",
  "na",
  "nao se aplica",
  "não se aplica",
  "nao aplica",
  "não aplica",
  "nao testado",
  "não testado",
  "sem teste",
  "-",
  "--",
  "x",
  "?",
]);

const JUSTIFICATIVA_MINIMA = 12; // caracteres uteis
const NOME_MANIFESTO = "cobertura.json";

// Identificador de codigo do backend na justificativa: getAllPaged, ChannelService, findById.
// A justificativa existe para OUTRA pessoa conferir; se so quem abre a classe consegue dizer se
// ela e verdadeira, ela nao cumpre a funcao. Aviso, nao erro: API com campo "dataInicial"
// legitimamente escreve camelCase na prosa.
const IDENTIFICADOR_DE_CODIGO = /\b(?:[a-z]+[A-Z]\w*|[A-Z][a-z]+(?:Service|Controller|Repository|Handler|Dao|Entity|Impl)\w*)\b/;

// Termos que so existem para quem le o codigo, nao o contrato.
const JARGAO = /\bsuperficie de transporte\b|\bconsulta pura\b|\benderec[ao]\b.*\bidentificador\b/i;

function citaCodigoDoBackend(justificativa) {
  const texto = String(justificativa ?? "");
  return IDENTIFICADOR_DE_CODIGO.test(texto) || JARGAO.test(texto);
}

// ---------------------------------------------------------------------------
// Leitura para o relatorio
// ---------------------------------------------------------------------------

// Agrega todos os **/_support/cobertura.json sob `dir` num mapa endpoint -> esperado.
// Cada valor tem cats (Set), naoAplica (Map cat->justificativa) e recurso.
export function lerManifesto(dir) {
  const arquivos = [];
  const visitar = (diretorio) => {
    let entradas;
    try {
      entradas = readdirSync(diretorio, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entrada of entradas) {
      const caminho = join(diretorio, entrada.name);
      if (entrada.isDirectory()) {
        if (entrada.name === "node_modules" || entrada.name === ".git") continue;
        visitar(caminho);
      } else if (
        entrada.isFile() &&
        entrada.name === NOME_MANIFESTO &&
        basename(dirname(caminho)) === "_support"
      ) {
        arquivos.push(caminho);
      }
    }
  };
  visitar(dir);

  const endpoints = new Map();
  const recursos = [];
  for (const arquivo of arquivos) {
    let dados;
    try {
      dados = JSON.parse(readFileSync(arquivo, "utf8"));
    } catch {
      continue;
    }
    const recurso = typeof dados.recurso === "string" ? dados.recurso : undefined;
    const lista = Array.isArray(dados.endpoints) ? dados.endpoints : [];
    // Raiz do recurso: <recurso>/_support/cobertura.json -> <recurso>. Usada para
    // localizar o diretorio de schemas a partir do proprio recurso.
    recursos.push({ recurso, arquivo, dirRecurso: dirname(dirname(arquivo)), itens: lista });
    for (const item of lista) {
      if (!item || typeof item.endpoint !== "string") continue;
      const chave = normalizarEndpoint(item.endpoint);
      if (!endpoints.has(chave)) {
        endpoints.set(chave, {
          endpoint: chave,
          cats: new Set(),
          naoAplica: new Map(),
          recurso,
          schemaEntrada: undefined,
          semCorpo: undefined,
          campos: undefined,
        });
      }
      const alvo = endpoints.get(chave);
      if (recurso && !alvo.recurso) alvo.recurso = recurso;
      if (!alvo.schemaEntrada && typeof item.schemaEntrada === "string") {
        alvo.schemaEntrada = item.schemaEntrada;
      }
      if (!alvo.semCorpo && typeof item.semCorpo === "string") alvo.semCorpo = item.semCorpo;
      if (!alvo.campos && item.campos && typeof item.campos === "object") {
        alvo.campos = item.campos;
      }
      for (const cat of Array.isArray(item.cats) ? item.cats : []) {
        if (typeof cat === "string" && CATS_SET.has(cat)) alvo.cats.add(cat);
      }
      const naoAplica =
        item.naoAplica && typeof item.naoAplica === "object" ? item.naoAplica : {};
      for (const [cat, justificativa] of Object.entries(naoAplica)) {
        if (CATS_SET.has(cat)) alvo.naoAplica.set(cat, String(justificativa));
      }
    }
  }

  return {
    encontrados: arquivos.length,
    arquivos: arquivos.map((caminho) => relative(dir, caminho).replaceAll("\\", "/")),
    endpoints,
    recursos,
  };
}

// Localiza o manifesto de um recurso: <root>/_support/cobertura.json.
export function caminhoManifesto(root) {
  return join(root, "_support", NOME_MANIFESTO);
}

// ---------------------------------------------------------------------------
// Validacao (gate)
// ---------------------------------------------------------------------------

function justificativaFraca(texto) {
  const limpo = String(texto ?? "").trim();
  if (limpo === "") return true;
  if (JUSTIFICATIVAS_GENERICAS.has(limpo.toLowerCase())) return true;
  return limpo.replace(/\s+/g, " ").length < JUSTIFICATIVA_MINIMA;
}

function citaEvidencia(texto) {
  return /[\w.-]+\.(?:ts|js|mjs|cjs)(?::\d+)?|linha\s+\d+|CAT-\d{2}|GET |POST |PATCH |PUT |DELETE /i.test(
    String(texto),
  );
}

// Valida um objeto de manifesto ja parseado. Devolve { errors: [{code,message,file?,line?}] }.
// Checks:
//   QAAPI-024  sanidade de formato (recurso, endpoints, ids de CAT, unicidade).
//   QAAPI-021  contabilidade: cats uniao naoAplica cobre as 12; intersecao vazia.
//   QAAPI-022  justificativa de naoAplica real (nao vazia, nao generica); estrito exige evidencia.
export function validarManifesto(dados, { arquivo, rawText, estrito = false } = {}) {
  const errors = [];
  const warnings = [];
  const add = (code, message, line) =>
    errors.push({ code, message, ...(arquivo ? { file: arquivo } : {}), ...(line ? { line } : {}) });
  const avisar = (code, message, line) =>
    warnings.push({ code, message, ...(arquivo ? { file: arquivo } : {}), ...(line ? { line } : {}) });
  const linhaDe = (trecho) => {
    if (!rawText) return undefined;
    const indice = rawText.indexOf(trecho);
    return indice < 0 ? undefined : rawText.slice(0, indice).split(/\r?\n/).length;
  };

  if (typeof dados?.recurso !== "string" || dados.recurso.trim() === "") {
    add("QAAPI-024", 'manifesto sem campo "recurso" (string nao vazia)');
  }
  if (dados?.profundidade !== undefined && !["completa", "contrato"].includes(dados.profundidade)) {
    add("QAAPI-024", '"profundidade" deve ser "completa" (padrao) ou "contrato"');
  }
  if (dados?.handlerCobertoPor !== undefined && typeof dados.handlerCobertoPor !== "string") {
    add("QAAPI-024", '"handlerCobertoPor" deve ser o nome do recurso que exerceu o handler');
  }
  if (
    dados?.handlerCompartilhado !== undefined &&
    (typeof dados.handlerCompartilhado !== "string" || dados.handlerCompartilhado.trim() === "")
  ) {
    add(
      "QAAPI-024",
      '"handlerCompartilhado" deve ser o nome do handler generico do backend (ex.: "ServiceControllerAbstract")',
    );
  }
  const lista = Array.isArray(dados?.endpoints) ? dados.endpoints : null;
  if (!lista) {
    add("QAAPI-024", 'manifesto sem lista "endpoints"');
    return { errors, warnings };
  }
  if (lista.length === 0) {
    add("QAAPI-024", "manifesto sem nenhum endpoint");
  }

  const vistos = new Set();
  for (const item of lista) {
    if (!item || typeof item.endpoint !== "string" || item.endpoint.trim() === "") {
      add("QAAPI-024", 'entrada de endpoint sem campo "endpoint" (string)');
      continue;
    }
    const chave = normalizarEndpoint(item.endpoint);
    const linha = linhaDe(`"${item.endpoint}"`);
    if (item.endpoint !== chave) {
      add("QAAPI-024", `endpoint fora da forma canonica "${chave}": ${JSON.stringify(item.endpoint)}`, linha);
    }
    if (vistos.has(chave)) {
      add("QAAPI-024", `endpoint duplicado: ${chave}`, linha);
    }
    vistos.add(chave);

    const catsBrutas = Array.isArray(item.cats) ? item.cats : [];
    const naoAplica =
      item.naoAplica && typeof item.naoAplica === "object" && !Array.isArray(item.naoAplica)
        ? item.naoAplica
        : {};

    for (const cat of catsBrutas) {
      if (typeof cat !== "string" || !CATS_SET.has(cat)) {
        add("QAAPI-024", `cat invalida em ${chave}: ${JSON.stringify(cat)} (use CAT-01..CAT-12)`, linha);
      }
    }
    for (const cat of Object.keys(naoAplica)) {
      if (!CATS_SET.has(cat)) {
        add("QAAPI-024", `naoAplica com id invalido em ${chave}: ${cat} (use CAT-01..CAT-12)`, linha);
      }
    }

    // Sanidade de formato da dimensao de campo. A reconciliacao (denominador do schema,
    // excecoes, cobertura por tag) acontece em ./campos/; aqui so garantimos o tipo.
    if (item.schemaEntrada !== undefined) {
      if (typeof item.schemaEntrada !== "string" || item.schemaEntrada.trim() === "") {
        add("QAAPI-024", `"schemaEntrada" em ${chave} deve ser uma string nao vazia`, linha);
      }
    }
    if (item.semCorpo !== undefined && typeof item.semCorpo !== "string") {
      add("QAAPI-024", `"semCorpo" em ${chave} deve ser uma string com a justificativa`, linha);
    }
    if (item.campos !== undefined) {
      if (typeof item.campos !== "object" || item.campos === null || Array.isArray(item.campos)) {
        add("QAAPI-024", `"campos" em ${chave} deve ser um objeto campo -> excecao`, linha);
      } else {
        for (const [campo, valor] of Object.entries(item.campos)) {
          const formaValida =
            typeof valor === "string" ||
            (valor && typeof valor === "object" && !Array.isArray(valor));
          if (!formaValida) {
            add(
              "QAAPI-024",
              `excecao de campo invalida em ${chave} "${campo}": use "<estado>: <motivo>" ou um objeto por categoria`,
              linha,
            );
          }
        }
      }
    }

    const cats = catsBrutas.filter((cat) => CATS_SET.has(cat));
    const naKeys = Object.keys(naoAplica).filter((cat) => CATS_SET.has(cat));

    // QAAPI-021: contabilidade das 12.
    const conflito = cats.filter((cat) => naKeys.includes(cat));
    if (conflito.length > 0) {
      add(
        "QAAPI-021",
        `categoria(s) ao mesmo tempo esperada e nao-aplicavel em ${chave}: ${conflito.join(", ")}`,
        linha,
      );
    }
    const contabilizadas = new Set([...cats, ...naKeys]);
    const faltando = CATS.filter((cat) => !contabilizadas.has(cat));
    if (faltando.length > 0) {
      add(
        "QAAPI-021",
        `categoria(s) nao contabilizada(s) em ${chave}: ${faltando.join(", ")} — declare em "cats" (vai testar) ou em "naoAplica" (com justificativa)`,
        linha,
      );
    }

    // QAAPI-022: justificativa real de cada naoAplica.
    for (const cat of naKeys) {
      const justificativa = naoAplica[cat];
      if (justificativaFraca(justificativa)) {
        add(
          "QAAPI-022",
          `justificativa fraca de naoAplica em ${chave} ${cat}: explique por que a categoria nao se aplica a este endpoint`,
          linha,
        );
      } else if (estrito && !citaEvidencia(justificativa)) {
        add(
          "QAAPI-022",
          `modo estrito: justificativa de ${chave} ${cat} deve citar evidencia (arquivo, linha, CAT ou endpoint relacionado)`,
          linha,
        );
      }

      // QAAPI-036: justificativa escrita para quem le o codigo, nao para quem revisa.
      if (!justificativaFraca(justificativa) && citaCodigoDoBackend(justificativa)) {
        avisar(
          "QAAPI-036",
          `justificativa de ${chave} ${cat} cita nome de codigo ou jargao: descreva o fato observavel do endpoint (metodo, rota, o que entra, o que sai) para um QA conseguir conferir sem abrir o backend`,
          linha,
        );
      }
    }
  }

  return { errors, warnings };
}
