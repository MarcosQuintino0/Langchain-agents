// Construcao da matriz endpoint x categoria, cruzando tags (declarado), manifesto
// (esperado) e report (executado). Nao decide semantica: apenas presenca e execucao.
//
// Estados de celula:
//   aprovada  ha it declarando a celula E algum passou na execucao real (verde)
//   declarada ha it, mas nenhum passou: nao rodou, falhou ou pendente (amarelo/anomalia)
//   lacuna    o manifesto esperava a categoria e nenhum it a cobre (vermelho)
//   na        o manifesto marcou naoAplica, com justificativa (cinza)
//   vazio     categoria fora do esperado e sem it (nao cobrada)

import { CATS } from "./catalogo.mjs";
import { normalizarEndpoint } from "./comum.mjs";
import { estadoDoIt } from "./execucao.mjs";

export function construirMatriz({ its, manifesto, report }) {
  const temManifesto = manifesto.encontrados > 0;
  const temReport = Boolean(report);

  const cobertura = new Map(); // endpoint -> cat -> [itRef]
  const endpointsVistos = new Set();
  const alertas = {
    semTag: [],
    foraDoManifesto: [],
    tagsIncompletas: [],
    naoAplicaTestado: [],
    // @bug marcado: vermelho esperado. bugVerde e a contradicao que pede decisao humana —
    // ou o defeito foi corrigido (tire a tag) ou a assertion foi rebaixada ao comportamento
    // defeituoso. vermelhoSemBug e o inverso: possivel regressao nova, ainda nao triada.
    bugsConhecidos: [],
    bugsVerdes: [],
    vermelhosSemBug: [],
  };
  let falhas = 0; // its distintos que falharam na ultima execucao

  for (const it of its) {
    if (it.semTag) {
      alertas.semTag.push({ arquivo: it.arquivo, linha: it.linha, titulo: it.titulo });
      continue;
    }
    const endpoint = it.endpoint ? normalizarEndpoint(it.endpoint) : null;
    const cats = it.cats ?? [];
    if (!endpoint || cats.length === 0) {
      alertas.tagsIncompletas.push({
        arquivo: it.arquivo,
        linha: it.linha,
        titulo: it.titulo,
        endpoint,
        cats,
      });
      if (endpoint) endpointsVistos.add(endpoint);
      continue;
    }
    endpointsVistos.add(endpoint);
    const estado = estadoDoIt(it, report);
    if (estado === "failed") falhas += 1;
    const refDoIt = { arquivo: it.arquivo, linha: it.linha, titulo: it.titulo, endpoint };
    if (it.bug) {
      alertas.bugsConhecidos.push({ ...refDoIt, motivo: it.motivoBug ?? null });
      if (estado === "passed") alertas.bugsVerdes.push({ ...refDoIt, motivo: it.motivoBug ?? null });
    } else if (estado === "failed") {
      alertas.vermelhosSemBug.push(refDoIt);
    }
    for (const cat of cats) {
      if (!cobertura.has(endpoint)) cobertura.set(endpoint, new Map());
      const porCat = cobertura.get(endpoint);
      if (!porCat.has(cat)) porCat.set(cat, []);
      porCat.get(cat).push({
        arquivo: it.arquivo,
        linha: it.linha,
        titulo: it.titulo,
        alvo: it.alvo,
        estado,
        passou: estado === "passed",
      });
    }
  }

  const universo = new Set(endpointsVistos);
  for (const endpoint of manifesto.endpoints.keys()) universo.add(endpoint);
  const endpointsOrdenados = [...universo].sort();

  const linhas = [];
  let esperadas = 0;
  let declaradas = 0;
  let aprovadas = 0;
  let lacunas = 0;
  let naCount = 0;

  for (const endpoint of endpointsOrdenados) {
    const manifestEp = manifesto.endpoints.get(endpoint);
    const catsEsperadas = manifestEp ? manifestEp.cats : new Set();
    const naoAplica = manifestEp ? manifestEp.naoAplica : new Map();
    const cobEp = cobertura.get(endpoint) ?? new Map();
    const celulas = [];
    let esperadasLinha = 0;
    let aprovadasLinha = 0;
    let lacunasLinha = 0;
    let falhasLinha = 0;

    for (const cat of CATS) {
      const itsAqui = cobEp.get(cat) ?? [];
      const na = naoAplica.has(cat);
      const esperada = catsEsperadas.has(cat) && !na;
      const temTeste = itsAqui.length > 0;
      // Uma celula so fica verde com um teste que passou E nenhum que falhou. Se qualquer
      // alvo daquela categoria falhou, a celula e "falhou" — nunca verde, para a matriz nao
      // esconder uma falha atras de outro teste que passou.
      const algumFalhou = temTeste && itsAqui.some((ref) => ref.estado === "failed");
      const algumPassou = temTeste && itsAqui.some((ref) => ref.passou);

      let estado;
      if (temTeste) {
        estado = algumFalhou ? "falhou" : algumPassou ? "aprovada" : "declarada";
      } else if (na) {
        estado = "na";
        naCount += 1;
      } else if (esperada) {
        estado = "lacuna";
      } else {
        estado = "vazio";
      }
      if (algumFalhou) falhasLinha += 1;

      // Contabilidade honesta:
      //  - esperadas: so o que o manifesto exige (0 sem manifesto).
      //  - declaradas/aprovadas: celula esperada OU, sem manifesto, qualquer celula com teste
      //    (sem manifesto as tags sao a base). Aprovacao FORA do manifesto nao entra — vira alerta.
      //  - o resumo da LINHA (X/Y) so conta esperadas, para o "aprovadas/esperadas" nunca mentir.
      const naRazao = esperada || !temManifesto;
      if (esperada) {
        esperadas += 1;
        esperadasLinha += 1;
      }
      if (temTeste && naRazao) declaradas += 1;
      if (estado === "aprovada" && naRazao) aprovadas += 1;
      if (estado === "aprovada" && esperada) aprovadasLinha += 1;
      if (estado === "lacuna") {
        lacunas += 1;
        lacunasLinha += 1;
      }

      // Teste em celula que nao entra na razao: fora do manifesto, ou declarada naoAplica
      // (contradicao — testou algo que disse nao se aplicar).
      if (temTeste && temManifesto && !esperada) {
        const destino = na ? alertas.naoAplicaTestado : alertas.foraDoManifesto;
        for (const ref of itsAqui) destino.push({ ...ref, endpoint, cat });
      }

      celulas.push({
        cat,
        estado,
        its: itsAqui,
        esperada,
        na,
        justificativa: na ? naoAplica.get(cat) : undefined,
      });
    }

    linhas.push({
      endpoint,
      recurso: manifestEp ? manifestEp.recurso : undefined,
      noManifesto: Boolean(manifestEp),
      celulas,
      resumoLinha: {
        aprovadas: aprovadasLinha,
        esperadas: esperadasLinha,
        lacunas: lacunasLinha,
        falhas: falhasLinha,
      },
    });
  }

  const resumo = {
    endpoints: endpointsOrdenados.length,
    esperadas,
    declaradas,
    aprovadas,
    lacunas,
    falhas,
    semTag: alertas.semTag.length,
    tagsForaDoManifesto: alertas.foraDoManifesto.length,
    bugsConhecidos: alertas.bugsConhecidos.length,
    bugsVerdes: alertas.bugsVerdes.length,
    vermelhosSemBug: alertas.vermelhosSemBug.length,
    na: naCount,
    temManifesto,
    temReport,
    manifestosEncontrados: manifesto.encontrados,
  };

  return { cats: CATS, linhas, resumo, alertas };
}
