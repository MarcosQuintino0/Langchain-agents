// Reconciliacao por campo: cruza o denominador (campos do schema) com a prova (tags
// @campo nos specs) e com as excecoes declaradas no manifesto.
//
// A pergunta que este modulo responde e "a CAT-04 foi feita no campo X?". Um gate estatico
// nao consegue deduzir isso lendo o corpo do teste, entao a prova e a tag: o autor carimba
// @campo e o cruzamento vira aritmetica verificavel.
//
// Estados de uma celula (campo x categoria):
//   coberta     existe it com @endpoint + @cat + @campo correspondentes
//   dispensada  a categoria nao se aplica ao tipo do campo (CAT-04 em enum/boolean)
//   naoAplica   excecao declarada e sustentada por prova de inexistencia
//   pendente    excecao declarada: falta investigacao (aparece como buraco)
//   bloqueada   excecao declarada: impedimento objetivo (aparece como buraco)
//   lacuna      nem teste, nem excecao -> QAAPI-025

import { normalizarEndpoint } from "../comum.mjs";
import { carregarCamposDoSchema, localizarDiretorioDeSchemas } from "./schema.mjs";
import {
  CATEGORIAS_DE_CAMPO,
  categoriasAplicaveis,
  interpretarExcecao,
  justificativaFraca,
  motivoDaDispensaAutomatica,
  motivoDaDispensaPorProfundidade,
  trechoDeDesconhecimento,
} from "./regras.mjs";

const METODOS_DE_ESCRITA = new Set(["POST", "PUT", "PATCH"]);

export function extrairMetodo(endpoint) {
  const bruto = String(endpoint ?? "").trim().split(/\s+/)[0] ?? "";
  return bruto.toUpperCase();
}

export function ehEscrita(endpoint) {
  return METODOS_DE_ESCRITA.has(extrairMetodo(endpoint));
}

// Indexa as tags por endpoint -> categoria -> Set(campos).
function indexarProvas(its) {
  const indice = new Map();
  for (const it of its ?? []) {
    if (!it || it.semTag || !it.endpoint) continue;
    const endpoint = normalizarEndpoint(it.endpoint);
    const campos = Array.isArray(it.campos) ? it.campos : [];
    if (campos.length === 0) continue;
    if (!indice.has(endpoint)) indice.set(endpoint, new Map());
    const porCat = indice.get(endpoint);
    for (const cat of it.cats ?? []) {
      if (!porCat.has(cat)) porCat.set(cat, new Set());
      for (const campo of campos) porCat.get(cat).add(campo);
    }
  }
  return indice;
}

// Casa o nome carimbado na tag com o caminho do schema. Exato primeiro; na ausencia,
// aceita o sufixo quando ele identifica um unico campo (@campo id -> pk.id).
function resolverNomeDeCampo(nome, caminhos) {
  if (caminhos.has(nome)) return nome;
  const porSufixo = [...caminhos].filter((caminho) => caminho.endsWith(`.${nome}`));
  return porSufixo.length === 1 ? porSufixo[0] : undefined;
}

function provaCobre(provas, endpoint, cat, campo, caminhos) {
  const porCat = provas.get(endpoint);
  if (!porCat) return false;
  const carimbados = porCat.get(cat);
  if (!carimbados) return false;
  for (const bruto of carimbados) {
    if (resolverNomeDeCampo(bruto, caminhos) === campo) return true;
  }
  return false;
}

// Le a excecao declarada para (campo, cat). Aceita a forma compacta (string no campo,
// valendo para todas as categorias) e a forma por categoria (objeto).
function lerExcecao(declaracoes, campo, cat) {
  if (!declaracoes || typeof declaracoes !== "object") return undefined;
  const bruto = declaracoes[campo];
  if (bruto === undefined || bruto === null) return undefined;
  if (typeof bruto === "string") return { valor: bruto, escopo: "campo" };
  if (typeof bruto === "object" && !Array.isArray(bruto)) {
    const porCat = bruto[cat];
    if (typeof porCat === "string") return { valor: porCat, escopo: "categoria" };
  }
  return undefined;
}

// A justificativa apoia a dispensa na reducao de profundidade? E esse o abuso que o
// QAAPI-036 persegue — nao a presenca da categoria em naoAplica por outro motivo.
//
// Casar palavra isolada aqui produz falso positivo, e os dois casos sao reais neste corpus:
// "sem fronteira numerica no contrato" fala do contrato da API, e "a fronteira de
// profundidade/tamanho de Node" fala da profundidade da arvore. Por isso o gatilho e a
// LIGACAO entre profundidade e o valor "contrato", ou o nome do campo do manifesto.
function invocaReducaoDeProfundidade(texto) {
  const limpo = String(texto ?? "");
  return (
    /profundidade\s*[:=]?\s*["'“”]?contrato/i.test(limpo) ||
    /handlerCobertoPor/i.test(limpo) ||
    /por\s+(?:profundidade|contrato)\b/i.test(limpo)
  );
}

// ---------------------------------------------------------------------------

// Reconcilia um recurso inteiro.
//   endpoints          entradas cruas do manifesto (endpoint, schemaEntrada, campos, semCorpo)
//   its                saida de percorrerSpecs (precisa trazer it.campos)
//   verificarCobertura false na fase de gabarito (specs ainda nao existem): so checa formato
//   exigir             true faz a ausencia de schemaEntrada em escrita virar erro
export function reconciliarCampos({
  endpoints = [],
  its = [],
  recurso,
  dirRecurso,
  dirSchemas,
  verificarCobertura = true,
  exigir = false,
  profundidade = "completa",
  handlerCobertoPor,
} = {}) {
  const errors = [];
  const warnings = [];
  const linhas = [];
  const provas = indexarProvas(its);
  const schemas = dirSchemas ?? localizarDiretorioDeSchemas(dirRecurso ?? ".");

  const add = (code, message, extra = {}) => errors.push({ code, message, ...extra });
  const warn = (code, message, extra = {}) => warnings.push({ code, message, ...extra });

  // QAAPI-031: profundidade reduzida sem dizer onde a completa mora e o mesmo que apagar a
  // exigencia. Com a referencia declarada, a reducao vira rastreavel em vez de invisivel.
  // handlerCobertoPor e um NOME de recurso ("reason"), nao uma justificativa: exigir apenas
  // que exista e nao seja vazio. Medir comprimento aqui reprovaria nome curto e valido.
  if (profundidade === "contrato" && String(handlerCobertoPor ?? "").trim() === "") {
    add(
      "QAAPI-031",
      `recurso com profundidade "contrato" precisa declarar "handlerCobertoPor" apontando o recurso em que o handler compartilhado foi exercido em profundidade completa`,
    );
  }

  for (const item of endpoints) {
    if (!item || typeof item.endpoint !== "string") continue;
    const endpoint = normalizarEndpoint(item.endpoint);
    const referencia = typeof item.schemaEntrada === "string" ? item.schemaEntrada.trim() : "";
    const semCorpo = typeof item.semCorpo === "string" ? item.semCorpo.trim() : "";

    // QAAPI-036: a reducao de "contrato" e POR CAMPO e automatica — categoriasAplicaveis ja
    // deixa de cobrar CAT-02/CAT-04 campo a campo. Usa-la como motivo para dispensar a
    // categoria no NIVEL DO ENDPOINT e mais amplo do que a regra concede, e apaga fato da
    // ENTIDADE: NOT NULL e o tamanho de uma coluna vem da migracao daquela tabela, nao da
    // superclasse compartilhada.
    //
    // O gatilho e a JUSTIFICATIVA invocar a reducao, nao a simples presenca da categoria em
    // naoAplica: dispensa por tipo sem magnitude ("enum fechado, sem fronteira") ou por
    // reuso comprovado dentro do proprio recurso ("mesma desserializacao ja exercitada em X")
    // continuam legitimas e nao podem ser confundidas com o abuso.
    if (profundidade === "contrato" && referencia) {
      const naoAplica = item.naoAplica && typeof item.naoAplica === "object" ? item.naoAplica : {};
      for (const cat of ["CAT-02", "CAT-04"]) {
        const justificativa = naoAplica[cat];
        if (justificativa === undefined) continue;
        if (!invocaReducaoDeProfundidade(justificativa)) continue;
        add(
          "QAAPI-036",
          `${endpoint}: ${cat} dispensada no endpoint alegando a reducao de profundidade ("${String(justificativa).slice(0, 60)}…"). A reducao de "contrato" e por campo e ja e automatica; no endpoint a categoria continua aplicavel, porque obrigatoriedade e limite de coluna sao fatos da entidade, nao do handler compartilhado. Mantenha ${cat} em "cats" e, se algum campo especifico nao se aplicar, use excecao por campo em "campos".`,
        );
      }
    }

    if (!referencia) {
      // QAAPI-027: escrita precisa declarar a superficie de entrada, senao o denominador
      // de campos vira zero por omissao — a mesma brecha de "nao listei, logo nao cobro".
      //
      // Sem a flag isto e AVISO, nunca silencio: um endpoint de escrita sem superficie
      // declarada some da conta de campos inteira (zero celulas, zero lacunas), e o resumo
      // zerado ainda apaga o alerta CAMPOS do relatorio. Calar aqui faz o verde do gate
      // significar "nao havia o que conferir" enquanto se le como "conferido, tudo certo".
      if (ehEscrita(endpoint)) {
        if (!semCorpo) {
          (exigir ? add : warn)(
            "QAAPI-027",
            `${endpoint} recebe corpo (metodo de escrita) e nao declara "schemaEntrada" nem "semCorpo": sem isso os campos nao sao cobrados${exigir ? "" : " e a dimensao de campo deste endpoint fica vazia. Declare a superficie de entrada ou rode com --exigir-campos para reprovar"}`,
          );
        } else if (justificativaFraca(semCorpo)) {
          add("QAAPI-027", `justificativa fraca de "semCorpo" em ${endpoint}`);
        }
      }
      continue;
    }

    const { arquivo, campos, erro, layout } = carregarCamposDoSchema(referencia, {
      dirSchemas: schemas,
      recurso,
    });
    if (erro) {
      add("QAAPI-027", `${endpoint}: ${erro}`);
      continue;
    }
    // QAAPI-029: schema resolvido na raiz do diretorio, no layout achatado por prefixo. O
    // layout canonico e por subpasta do recurso — com dezenas de APIs a raiz vira um monte
    // indistinguivel, e o prefixo no nome do arquivo passa a ser a unica pista do dono.
    if (layout === "raiz" && recurso) {
      const enxuto = referencia.replace(/^.*?#/, "").replace(new RegExp(`^${recurso}-`), "");
      add(
        "QAAPI-029",
        `${endpoint}: schema "${referencia}" esta na raiz de ${schemas}; mova para "${recurso}/${enxuto}.schema.json" e referencie como "${recurso}/${enxuto}"`,
      );
    }

    const caminhos = new Set(campos.keys());
    const declaracoes = item.campos;

    // Excecao para campo que nao existe no schema: quase sempre erro de digitacao, e
    // silenciosamente nao protege nada.
    if (declaracoes && typeof declaracoes === "object" && !Array.isArray(declaracoes)) {
      for (const nome of Object.keys(declaracoes)) {
        if (!resolverNomeDeCampo(nome, caminhos)) {
          add(
            "QAAPI-026",
            `${endpoint}: excecao declarada para o campo "${nome}", que nao existe no schema "${referencia}"`,
          );
        }
      }
    }

    const celulas = [];
    for (const [campo, definicao] of campos) {
      const aplicaveis = categoriasAplicaveis(definicao, profundidade);
      for (const cat of CATEGORIAS_DE_CAMPO) {
        if (!aplicaveis.includes(cat)) {
          celulas.push({
            endpoint,
            campo,
            cat,
            estado: "dispensada",
            motivo:
              profundidade === "contrato"
                ? motivoDaDispensaPorProfundidade(cat, handlerCobertoPor ?? "(nao declarado)")
                : motivoDaDispensaAutomatica(definicao),
          });
          continue;
        }

        if (verificarCobertura && provaCobre(provas, endpoint, cat, campo, caminhos)) {
          celulas.push({ endpoint, campo, cat, estado: "coberta" });
          continue;
        }

        const excecao = lerExcecao(declaracoes, campo, cat);
        if (!excecao) {
          if (verificarCobertura) {
            celulas.push({ endpoint, campo, cat, estado: "lacuna" });
            add(
              "QAAPI-025",
              `${endpoint}: campo "${campo}" sem ${cat} — nenhum teste com "@campo ${campo}" e nenhuma excecao declarada em "campos"`,
            );
          }
          continue;
        }

        const { estado, motivo } = interpretarExcecao(excecao.valor);
        if (justificativaFraca(motivo)) {
          add(
            "QAAPI-026",
            `${endpoint}: excecao fraca em "${campo}" ${cat} — explique por que a categoria nao sera exercitada nesse campo`,
          );
        } else if (estado === "naoAplica") {
          const trecho = trechoDeDesconhecimento(motivo);
          if (trecho) {
            // O coracao do check: "nao achei a regra" e limite do autor, nao prova de
            // inexistencia. Vira pendente/bloqueada e continua visivel como buraco.
            add(
              "QAAPI-026",
              `${endpoint}: "${campo}" ${cat} marcado como naoAplica por desconhecimento ("${trecho}") — use "pendente:" ou "bloqueada:", que aparecem como lacuna no relatorio`,
            );
          }
        }
        celulas.push({ endpoint, campo, cat, estado, motivo });
      }
    }

    linhas.push({ endpoint, schema: referencia, arquivoSchema: arquivo, celulas });
  }

  return { linhas, errors, warnings, resumo: resumir(linhas) };
}

export function resumir(linhas) {
  const contagem = {
    endpointsComCampos: linhas.length,
    campos: 0,
    celulas: 0,
    cobertas: 0,
    dispensadas: 0,
    naoAplica: 0,
    pendentes: 0,
    bloqueadas: 0,
    lacunas: 0,
  };
  const vistos = new Set();
  for (const linha of linhas) {
    for (const celula of linha.celulas) {
      const chave = `${linha.endpoint}|${celula.campo}`;
      if (!vistos.has(chave)) {
        vistos.add(chave);
        contagem.campos += 1;
      }
      contagem.celulas += 1;
      if (celula.estado === "coberta") contagem.cobertas += 1;
      else if (celula.estado === "dispensada") contagem.dispensadas += 1;
      else if (celula.estado === "naoAplica") contagem.naoAplica += 1;
      else if (celula.estado === "pendente") contagem.pendentes += 1;
      else if (celula.estado === "bloqueada") contagem.bloqueadas += 1;
      else if (celula.estado === "lacuna") contagem.lacunas += 1;
    }
  }
  return contagem;
}
