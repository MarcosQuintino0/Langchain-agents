// Estrutura declarada do recurso: quais sub-dominios existem, que rotas cada um cobre e
// por que aquele agrupamento foi escolhido.
//
// O problema que isto resolve: a decisao de agrupar duas APIs na mesma pasta era tomada em
// silencio. Um recurso com rota de primeiro nivel propria (/crm/categoryReason, irma de
// /crm/reason e nao aninhada em /crm/reason/:id/...) e um recurso por padrao; junta-lo a
// outro pode ser correto — massa inseparavel, ciclo de vida compartilhado —, mas isso e uma
// excecao que precisa ser dita, nao presumida. Declarar torna a escolha revisavel no diff,
// em vez de descoberta no fim lendo mil linhas de spec.
//
// Este modulo nao decide se o agrupamento e bom: ele exige que exista uma justificativa e
// que o mapa bata com as pastas reais.

const JUSTIFICATIVA_MINIMA = 12;

const GENERICAS = new Set([
  "n/a",
  "na",
  "sub-dominio",
  "subdominio",
  "agrupamento",
  "faz sentido",
  "-",
  "--",
  "x",
  "?",
]);

function motivoFraco(texto) {
  const limpo = String(texto ?? "").trim();
  if (limpo === "") return true;
  if (GENERICAS.has(limpo.toLowerCase())) return true;
  return limpo.replace(/\s+/g, " ").length < JUSTIFICATIVA_MINIMA;
}

// QAAPI-030: massa preexistente lida do ambiente dentro da factory.
//
// factories.js e o lugar onde a ENTRADA e construida. Um id de registro que vem de
// Cypress.env ali torna a suite nao-executavel para quem nao tiver a variavel — e o erro so
// aparece na primeira execucao, que costuma nunca acontecer. Config de ambiente (base URL,
// credencial, token, flag de execucao) continua livre no client e nos helpers; o que esta
// vedado e o dado de negocio que compoe payload.
//
// Destino correto: constante nomeada na propria factory, com comentario de procedencia, ou
// fixtures/massas/<recurso>.json quando for um conjunto.
export function validarMassaDeAmbiente(arquivos = []) {
  const errors = [];
  for (const { caminho, conteudo } of arquivos) {
    const nome = String(caminho).replaceAll("\\", "/").split("/").pop();
    if (nome !== "factories.js") continue;
    const encontrados = [...String(conteudo).matchAll(/Cypress\.env\(\s*["'`]([^"'`]+)["'`]\s*\)/g)]
      .map((m) => m[1])
      .filter((valor, indice, lista) => lista.indexOf(valor) === indice);
    if (encontrados.length === 0) continue;
    errors.push({
      code: "QAAPI-030",
      message: `massa lida do ambiente em ${nome}: ${encontrados.map((n) => `Cypress.env("${n}")`).join(", ")}. Id de registro preexistente vai para constante na factory com comentario de procedencia, ou para fixtures/massas/<recurso>.json; .env fica reservado a URL, credencial e token`,
      file: String(caminho).replaceAll("\\", "/"),
    });
  }
  return { errors };
}

// Caminho da rota sem o metodo: "POST /crm/reason/insert" -> "/crm/reason/insert".
export function caminhoDaRota(endpoint) {
  const partes = String(endpoint ?? "").trim().split(/\s+/);
  return partes.length > 1 ? partes.slice(1).join(" ") : partes[0] ?? "";
}

// Uma rota pertence ao sub-dominio quando comeca por um dos prefixos declarados,
// respeitando limite de segmento (/crm/reason nao engole /crm/reason2).
export function rotaPertence(caminho, prefixos) {
  return prefixos.some((prefixo) => {
    const limpo = String(prefixo).replace(/\/+$/, "");
    return caminho === limpo || caminho.startsWith(`${limpo}/`);
  });
}

// Valida a declaracao de estrutura contra as pastas reais e contra os endpoints do manifesto.
//   dados           manifesto parseado
//   pastasComSpecs  nomes das subpastas do recurso que contem *.cy.js (Set ou array)
export function validarEstrutura(dados, { pastasComSpecs = [] } = {}) {
  const errors = [];
  const add = (message) => errors.push({ code: "QAAPI-028", message });

  const pastas = new Set(pastasComSpecs);
  const declarados = dados?.subDominios;
  const temDeclaracao =
    declarados && typeof declarados === "object" && !Array.isArray(declarados);

  // Recurso plano (sem subpastas de spec) nao precisa declarar nada.
  if (pastas.size === 0) {
    if (temDeclaracao && Object.keys(declarados).length > 0) {
      add(
        'o recurso nao possui subpastas de spec, mas declara "subDominios": remova a declaracao ou crie as pastas',
      );
    }
    return { errors };
  }

  if (!temDeclaracao) {
    add(
      `o recurso usa sub-dominios (${[...pastas].sort().join(", ")}) e nao declara "subDominios": declare cada pasta com "rotas" e "motivo" do agrupamento`,
    );
    return { errors };
  }

  const chaves = Object.keys(declarados);
  for (const pasta of [...pastas].sort()) {
    if (!chaves.includes(pasta)) {
      add(`sub-dominio "${pasta}" existe em disco e nao esta declarado em "subDominios"`);
    }
  }

  const prefixosDeclarados = [];
  for (const [nome, definicao] of Object.entries(declarados)) {
    if (!pastas.has(nome)) {
      add(`sub-dominio "${nome}" declarado em "subDominios" nao existe como pasta com specs`);
    }
    if (!definicao || typeof definicao !== "object" || Array.isArray(definicao)) {
      add(`sub-dominio "${nome}" deve ser um objeto com "rotas" e "motivo"`);
      continue;
    }
    const rotas = Array.isArray(definicao.rotas) ? definicao.rotas.filter(Boolean) : [];
    if (rotas.length === 0) {
      add(`sub-dominio "${nome}" sem "rotas": liste os prefixos de rota que ele cobre`);
    }
    prefixosDeclarados.push(...rotas);
    // O motivo e o coracao do check: agrupar duas superficies de rota distintas na mesma
    // pasta e uma decisao, e decisao sem registro vira surpresa no fim.
    if (motivoFraco(definicao.motivo)) {
      add(
        `sub-dominio "${nome}" sem "motivo" real: explique por que essas rotas compartilham pasta (massa inseparavel, ciclo de vida comum) em vez de virarem recursos proprios`,
      );
    }
  }

  // Endpoint do manifesto que nao cai em nenhum sub-dominio declarado fica orfao: o mapa
  // deixa de descrever o recurso.
  const lista = Array.isArray(dados?.endpoints) ? dados.endpoints : [];
  const orfaos = [];
  for (const item of lista) {
    if (!item || typeof item.endpoint !== "string") continue;
    const caminho = caminhoDaRota(item.endpoint);
    if (!rotaPertence(caminho, prefixosDeclarados)) orfaos.push(item.endpoint);
  }
  if (orfaos.length > 0) {
    const amostra = orfaos.slice(0, 5).join(", ");
    add(
      `${orfaos.length} endpoint(s) fora das rotas declaradas em "subDominios": ${amostra}${orfaos.length > 5 ? " …" : ""}`,
    );
  }

  return { errors };
}
