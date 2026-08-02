// API publica da cobertura por campo. Ponto unico de entrada para os dois consumidores:
// o gate (validar-suite-gerada) e o relatorio (qa-cobertura), como ja acontece com o
// manifesto — assim nao existem duas interpretacoes do mesmo gabarito.

export {
  carregarCamposDoSchema,
  detectarNoDeEntidade,
  extrairCampos,
  localizarArquivoDeSchema,
  localizarDiretorioDeSchemas,
  resolverPonteiro,
  separarPonteiro,
} from "./schema.mjs";

export {
  CATEGORIAS_DE_CAMPO,
  ESTADOS_DE_EXCECAO,
  categoriasAplicaveis,
  interpretarExcecao,
  justificativaFraca,
  temMagnitude,
  trechoDeDesconhecimento,
} from "./regras.mjs";

export { ehEscrita, extrairMetodo, reconciliarCampos, resumir } from "./reconciliar.mjs";

import { reconciliarCampos, resumir } from "./reconciliar.mjs";

// Reconcilia todos os recursos de um diretorio (saida de lerManifesto().recursos).
// Cada recurso resolve o proprio diretorio de schemas a partir da sua raiz, para um
// relatorio que cobre varias APIs de uma vez continuar correto.
export function reconciliarRecursos({ recursos = [], its = [], dirSchemas } = {}) {
  const linhas = [];
  const errors = [];
  for (const entrada of recursos) {
    const resultado = reconciliarCampos({
      endpoints: entrada.itens ?? [],
      its,
      recurso: entrada.recurso,
      dirRecurso: entrada.dirRecurso,
      dirSchemas,
      verificarCobertura: true,
      exigir: false,
    });
    for (const linha of resultado.linhas) linhas.push({ ...linha, recurso: entrada.recurso });
    for (const erro of resultado.errors) errors.push({ ...erro, recurso: entrada.recurso });
  }
  return { linhas, errors, resumo: resumir(linhas) };
}

// Valida a dimensao de campo de um manifesto ja parseado, anexando arquivo e linha aos
// erros para o gate apontar o lugar exato no cobertura.json.
//
//   verificarCobertura  false na fase de gabarito (specs ainda nao escritos): checa apenas
//                       formato, excecoes e declaracao de superficie; nao cobra QAAPI-025.
//   exigir              liga QAAPI-027 (escrita sem schemaEntrada declarado).
export function validarCamposDoManifesto(
  dados,
  { arquivo, rawText, dirRecurso, dirSchemas, its = [], verificarCobertura = true, exigir = false } = {},
) {
  const endpoints = Array.isArray(dados?.endpoints) ? dados.endpoints : [];
  if (endpoints.length === 0) return { errors: [], warnings: [], linhas: [], resumo: undefined };

  const recurso = typeof dados?.recurso === "string" ? dados.recurso : undefined;
  const resultado = reconciliarCampos({
    endpoints,
    its,
    recurso,
    dirRecurso,
    dirSchemas,
    verificarCobertura,
    exigir,
    profundidade: dados?.profundidade === "contrato" ? "contrato" : "completa",
    handlerCobertoPor: dados?.handlerCobertoPor,
  });

  const linhaDe = (trecho) => {
    if (!rawText || !trecho) return undefined;
    const indice = rawText.indexOf(trecho);
    return indice < 0 ? undefined : rawText.slice(0, indice).split(/\r?\n/).length;
  };

  const ancorar = (item) => {
    const alvo = /^([A-Z]+ [^:]+):/.exec(item.message);
    const linha = alvo ? linhaDe(`"${alvo[1]}"`) : undefined;
    return {
      ...item,
      ...(arquivo ? { file: arquivo } : {}),
      ...(linha ? { line: linha } : {}),
    };
  };

  return {
    errors: resultado.errors.map(ancorar),
    warnings: (resultado.warnings ?? []).map(ancorar),
    linhas: resultado.linhas,
    resumo: resultado.resumo,
  };
}
