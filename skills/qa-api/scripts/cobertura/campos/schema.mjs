// Denominador de campos: le o schema JSON do consumidor e extrai os campos-folha que
// compoem a superficie de entrada de um endpoint.
//
// Por que o schema e a fonte: ele ja existe (o AJV valida as respostas com ele), foi escrito
// para outra finalidade e quebra os testes se estiver errado. Reusa-lo como inventario de
// campos custa zero token novo e nao depende de varrer o backend.
//
// O schema do consumidor costuma validar o ENVELOPE da resposta ({code, entity}), entao os
// campos da entidade ficam aninhados. A deteccao do no de entidade e automatica, com escape
// manual por ponteiro JSON quando a heuristica nao servir:
//   "schemaEntrada": "channel-entidade"                     -> deteccao automatica
//   "schemaEntrada": "channel-entidade#/properties/entity"  -> ponteiro explicito

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SUFIXO_SCHEMA = ".schema.json";
const PROFUNDIDADE_MAXIMA = 4; // guarda contra schema recursivo ou muito aninhado
const NIVEIS_ACIMA = 8;

// ---------------------------------------------------------------------------
// Localizacao do arquivo
// ---------------------------------------------------------------------------

// Sobe a partir do diretorio do recurso procurando o diretorio de schemas do projeto.
// Aceita tanto <raiz>/cypress/fixtures/schemas quanto <cypress>/fixtures/schemas.
export function localizarDiretorioDeSchemas(dirRecurso, explicito) {
  if (explicito) return resolve(explicito);
  let atual = resolve(dirRecurso);
  for (let nivel = 0; nivel < NIVEIS_ACIMA; nivel += 1) {
    const comCypress = join(atual, "cypress", "fixtures", "schemas");
    if (existsSync(comCypress)) return comCypress;
    const semCypress = join(atual, "fixtures", "schemas");
    if (existsSync(semCypress)) return semCypress;
    const pai = dirname(atual);
    if (pai === atual) break;
    atual = pai;
  }
  return undefined;
}

// Separa "nome#/ponteiro" em { nome, ponteiro }.
export function separarPonteiro(referencia) {
  const texto = String(referencia ?? "").trim();
  const corte = texto.indexOf("#");
  if (corte < 0) return { nome: texto, ponteiro: undefined };
  return {
    nome: texto.slice(0, corte).trim(),
    ponteiro: texto.slice(corte + 1).trim() || undefined,
  };
}

// Resolve o arquivo do schema. O layout canonico e por subpasta do recurso
// (<recurso>/entidade.schema.json); o achatado com prefixo (reason-entidade.schema.json)
// ainda resolve, para nao quebrar suite existente, mas e sinalizado como legado.
//
// Devolve { arquivo, layout }, com layout "recurso" ou "raiz".
export function localizarArquivoDeSchema(nome, { dirSchemas, recurso } = {}) {
  if (!dirSchemas || !nome) return undefined;
  const base = nome.endsWith(SUFIXO_SCHEMA) ? nome.slice(0, -SUFIXO_SCHEMA.length) : nome;

  // Nome ja pontilhado pelo recurso ("reason/entidade") resolve direto e e canonico.
  if (base.includes("/")) {
    const direto = join(dirSchemas, `${base}${SUFIXO_SCHEMA}`);
    return existsSync(direto) ? { arquivo: direto, layout: "recurso" } : undefined;
  }

  if (recurso) {
    const porRecurso = join(dirSchemas, recurso, `${base}${SUFIXO_SCHEMA}`);
    if (existsSync(porRecurso)) return { arquivo: porRecurso, layout: "recurso" };
  }
  const naRaiz = join(dirSchemas, `${base}${SUFIXO_SCHEMA}`);
  if (existsSync(naRaiz)) return { arquivo: naRaiz, layout: "raiz" };
  return undefined;
}

// ---------------------------------------------------------------------------
// Leitura e navegacao
// ---------------------------------------------------------------------------

// Resolve um ponteiro JSON simples ("/properties/entity") dentro do schema.
export function resolverPonteiro(schema, ponteiro) {
  if (!ponteiro) return schema;
  let atual = schema;
  for (const bruto of ponteiro.split("/")) {
    if (bruto === "") continue;
    const chave = bruto.replaceAll("~1", "/").replaceAll("~0", "~");
    if (atual === null || typeof atual !== "object" || !(chave in atual)) return undefined;
    atual = atual[chave];
  }
  return atual;
}

// Encontra o no que descreve a entidade. Sem ponteiro explicito, desembrulha o envelope
// {code, entity} — inclusive quando entity e uma colecao (items).
export function detectarNoDeEntidade(schema) {
  const entity = schema?.properties?.entity;
  if (entity && typeof entity === "object") {
    if (entity.properties) return entity;
    if (entity.items?.properties) return entity.items;
  }
  return schema;
}

// Normaliza o campo "type" (string ou array) removendo a nulidade, que nao muda a categoria.
function normalizarTipos(bruto) {
  const lista = Array.isArray(bruto) ? bruto : bruto === undefined ? [] : [bruto];
  return lista.map((item) => String(item)).filter((item) => item !== "null");
}

// Extrai os campos-folha com caminho pontilhado (pk.id, pk.enterpriseId, description).
// Objetos com properties nao sao campos em si: viram prefixo dos filhos, porque a particao
// testavel esta na folha (o tipo de pk.id), nao no container.
export function extrairCampos(no, { prefixo = "", profundidade = 0 } = {}) {
  const campos = new Map();
  if (!no || typeof no !== "object" || profundidade > PROFUNDIDADE_MAXIMA) return campos;
  const properties = no.properties;
  if (!properties || typeof properties !== "object") return campos;
  const obrigatorios = new Set(Array.isArray(no.required) ? no.required : []);

  for (const [nome, definicao] of Object.entries(properties)) {
    if (!definicao || typeof definicao !== "object") continue;
    const caminho = prefixo ? `${prefixo}.${nome}` : nome;
    const tipos = normalizarTipos(definicao.type);

    // Objeto com filhos: desce e nao registra o container.
    if (definicao.properties && (tipos.length === 0 || tipos.includes("object"))) {
      const filhos = extrairCampos(definicao, {
        prefixo: caminho,
        profundidade: profundidade + 1,
      });
      for (const [chave, valor] of filhos) campos.set(chave, valor);
      continue;
    }

    campos.set(caminho, {
      campo: caminho,
      tipos,
      temEnum: Array.isArray(definicao.enum) && definicao.enum.length > 0,
      temConst: Object.prototype.hasOwnProperty.call(definicao, "const"),
      obrigatorio: obrigatorios.has(nome),
      nulavel: Array.isArray(definicao.type) && definicao.type.includes("null"),
    });
  }
  return campos;
}

// Fachada: referencia do manifesto -> { arquivo, campos, erro }.
export function carregarCamposDoSchema(referencia, { dirSchemas, recurso } = {}) {
  const { nome, ponteiro } = separarPonteiro(referencia);
  if (!nome) return { erro: "schemaEntrada vazio" };
  if (!dirSchemas) {
    return { erro: "diretorio de schemas nao encontrado (use --schemas <dir>)" };
  }
  const localizado = localizarArquivoDeSchema(nome, { dirSchemas, recurso });
  if (!localizado) {
    return { erro: `schema "${nome}" nao encontrado em ${dirSchemas}` };
  }
  const { arquivo, layout } = localizado;
  let schema;
  try {
    schema = JSON.parse(readFileSync(arquivo, "utf8"));
  } catch (error) {
    return { arquivo, layout, erro: `schema "${nome}" com JSON invalido: ${error.message}` };
  }
  const no = ponteiro ? resolverPonteiro(schema, ponteiro) : detectarNoDeEntidade(schema);
  if (!no || typeof no !== "object") {
    return { arquivo, layout, erro: `ponteiro "${ponteiro ?? "(auto)"}" nao resolve um objeto no schema` };
  }
  const campos = extrairCampos(no);
  if (campos.size === 0) {
    return { arquivo, layout, erro: `schema "${nome}" nao expoe properties utilizaveis como campos` };
  }
  return { arquivo, layout, campos };
}
