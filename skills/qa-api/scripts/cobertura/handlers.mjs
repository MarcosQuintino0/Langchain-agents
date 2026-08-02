// Registro de handlers compartilhados (.agents/config/qa-api/handlers.json): quem ja
// exerceu, em profundidade completa, cada handler generico do backend.
//
// O problema que isto resolve: quando dezenas de recursos herdam os mesmos endpoints de um
// controller abstrato, repetir CAT-02 e CAT-04 campo a campo em cada um prova o mesmo codigo
// muitas vezes. O manifesto ja sabe reduzir isso ("profundidade": "contrato"), mas
// "handlerCobertoPor" era uma string livre: ninguem verificava se o recurso apontado existe,
// se ele realmente fez a profundidade completa, nem se dois recursos fizeram a mesma prova.
//
// O registro e a fonte de verdade dessa decisao, e por isso mora em .agents/config/ —
// versionado e revisado em PR — e nao em .agents/state/, que guarda derivados regeneraveis.
// Quem gera o primeiro recurso de um handler se registra como campeao; os proximos leem o
// registro (um arquivo pequeno) em vez de varrer a suite atras de quem ja cobriu o campo.
//
// Limite deliberado: o gate enxerga apenas o projeto de testes, nunca o backend. Ele nao tem
// como saber que um controller herda de outro; quem declara "handlerCompartilhado" e a etapa
// de descoberta. O que este modulo garante e que, uma vez declarado, o conjunto seja coerente
// — campeao existente, unico e apontado corretamente.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

// Caminho do registro relativo a raiz do projeto consumidor.
export const CAMINHO_REGISTRO = ".agents/config/qa-api/handlers.json";

// Ate onde subir procurando a raiz do projeto a partir do diretorio do recurso.
const NIVEIS_MAXIMOS = 12;

function normalizar(caminho) {
  return String(caminho).replaceAll("\\", "/");
}

function ehDiretorio(caminho) {
  try {
    return statSync(caminho).isDirectory();
  } catch {
    return false;
  }
}

// Sobe a partir do diretorio do recurso procurando <raiz>/.agents/config/qa-api/handlers.json.
// Devolve sempre o caminho esperado — mesmo quando o arquivo ainda nao existe —, para a
// mensagem de erro poder dizer exatamente onde cria-lo.
export function localizarRegistro(dirInicial) {
  let atual = resolve(dirInicial ?? ".");
  let candidatoDeRaiz;

  for (let nivel = 0; nivel < NIVEIS_MAXIMOS; nivel += 1) {
    const registro = join(atual, CAMINHO_REGISTRO);
    if (existsSync(registro)) {
      return { caminho: registro, raizProjeto: atual, existe: true };
    }
    // Sem o registro ainda: guarda a primeira raiz plausivel (tem .agents ou package.json)
    // para sugerir o lugar certo de cria-lo.
    if (!candidatoDeRaiz && (ehDiretorio(join(atual, ".agents")) || existsSync(join(atual, "package.json")))) {
      candidatoDeRaiz = atual;
    }
    const pai = dirname(atual);
    if (pai === atual) break;
    atual = pai;
  }

  const raizProjeto = candidatoDeRaiz ?? resolve(dirInicial ?? ".");
  return { caminho: join(raizProjeto, CAMINHO_REGISTRO), raizProjeto, existe: false };
}

// Le e parseia o registro. Nunca lanca: erro de leitura ou de JSON vira `erro`, que o
// chamador transforma em QAAPI-032 apontando o arquivo.
export function lerRegistro(caminho) {
  if (!caminho || !existsSync(caminho)) return { existe: false, dados: undefined };
  try {
    return { existe: true, dados: JSON.parse(readFileSync(caminho, "utf8")) };
  } catch (error) {
    return { existe: true, dados: undefined, erro: error.message };
  }
}

// Modelo minimo do registro, usado nas mensagens de erro para o autor nao precisar adivinhar
// o formato.
function exemploDeRegistro(handler, recurso, provaEm) {
  return JSON.stringify(
    {
      handlers: {
        [handler || "<HandlerCompartilhado>"]: {
          cobertoPor: recurso || "<recurso-campeao>",
          provaEm: provaEm || "cypress/e2e/apis/<recurso-campeao>",
        },
      },
    },
    null,
    2,
  );
}

// Sanidade de formato do proprio registro. Um registro malformado precisa reprovar alto:
// e ele que autoriza a reducao de profundidade em todos os outros recursos.
export function validarRegistro(dados) {
  const errors = [];
  const add = (message) => errors.push({ code: "QAAPI-032", message });

  if (!dados || typeof dados !== "object" || Array.isArray(dados)) {
    add(`registro de handlers deve ser um objeto com a chave "handlers":\n${exemploDeRegistro()}`);
    return { errors, handlers: new Map() };
  }

  const bruto = dados.handlers;
  if (!bruto || typeof bruto !== "object" || Array.isArray(bruto)) {
    add(`registro de handlers sem o objeto "handlers":\n${exemploDeRegistro()}`);
    return { errors, handlers: new Map() };
  }

  const handlers = new Map();
  const campeoes = new Map(); // recurso -> handlers que ele diz cobrir

  for (const [handler, definicao] of Object.entries(bruto)) {
    if (!definicao || typeof definicao !== "object" || Array.isArray(definicao)) {
      add(`handler "${handler}" deve ser um objeto com "cobertoPor" e "provaEm"`);
      continue;
    }
    const cobertoPor = typeof definicao.cobertoPor === "string" ? definicao.cobertoPor.trim() : "";
    const provaEm = typeof definicao.provaEm === "string" ? definicao.provaEm.trim() : "";
    if (cobertoPor === "") {
      add(`handler "${handler}" sem "cobertoPor": declare o recurso que exerceu a profundidade completa`);
      continue;
    }
    if (provaEm === "") {
      add(
        `handler "${handler}" sem "provaEm": declare o diretorio do recurso campeao (ex.: "cypress/e2e/apis/${cobertoPor}")`,
      );
    }
    handlers.set(handler, { handler, cobertoPor, provaEm, definicao });

    const jaCobre = campeoes.get(cobertoPor) ?? [];
    jaCobre.push(handler);
    campeoes.set(cobertoPor, jaCobre);
  }

  return { errors, handlers };
}

// Verifica que o diretorio apontado por "provaEm" existe. Um registro que aponta para uma
// pasta inexistente autoriza reducao de profundidade contra uma prova que nao esta la.
export function validarProvas(handlers, raizProjeto) {
  const errors = [];
  if (!raizProjeto) return { errors };
  for (const { handler, cobertoPor, provaEm } of handlers.values()) {
    if (!provaEm) continue;
    if (!ehDiretorio(resolve(raizProjeto, provaEm))) {
      errors.push({
        code: "QAAPI-032",
        message: `handler "${handler}" aponta "provaEm": "${provaEm}" (recurso "${cobertoPor}"), que nao existe a partir de ${normalizar(raizProjeto)}: corrija o caminho ou remova a entrada`,
      });
    }
  }
  return { errors };
}

// ---------------------------------------------------------------------------
// Reconciliacao manifesto <-> registro (QAAPI-032)
// ---------------------------------------------------------------------------

// Confronta a profundidade declarada por um recurso com o registro de handlers.
//
//   manifesto        objeto ja parseado do _support/cobertura.json
//   handlers         Map devolvido por validarRegistro (vazio quando nao ha registro)
//   registroExiste   false quando o arquivo ainda nao foi criado
//   caminhoRegistro  caminho absoluto ou relativo, so para a mensagem
//
// Regras:
//   - "handlerCompartilhado" e o gatilho. Recurso que nao o declara nao e afetado: o gate
//     nao le o backend e nao pode inventar heranca que nao foi declarada.
//   - profundidade "contrato" exige handler declarado, registrado e apontando o campeao certo.
//   - profundidade "completa" com handler ja registrado por OUTRO recurso e prova duplicada.
//   - profundidade "completa" com handler declarado e nao registrado exige auto-registro:
//     e assim que o registro nasce.
export function validarProfundidadeDeclarada({
  manifesto,
  handlers = new Map(),
  registroExiste = false,
  caminhoRegistro = CAMINHO_REGISTRO,
} = {}) {
  const errors = [];
  const add = (message) => errors.push({ code: "QAAPI-032", message });

  const recurso = typeof manifesto?.recurso === "string" ? manifesto.recurso.trim() : "";
  const profundidade = manifesto?.profundidade === "contrato" ? "contrato" : "completa";
  const handler =
    typeof manifesto?.handlerCompartilhado === "string" ? manifesto.handlerCompartilhado.trim() : "";
  const cobertoPor =
    typeof manifesto?.handlerCobertoPor === "string" ? manifesto.handlerCobertoPor.trim() : "";

  if (manifesto?.handlerCompartilhado !== undefined && typeof manifesto.handlerCompartilhado !== "string") {
    add('"handlerCompartilhado" deve ser o nome do handler generico do backend (string)');
    return { errors };
  }

  // Reducao de profundidade sem dizer QUAL handler foi reduzido nao e verificavel: sobra
  // apenas um nome de recurso solto, que ninguem consegue confrontar com o registro.
  if (profundidade === "contrato" && handler === "") {
    add(
      `recurso com profundidade "contrato" precisa declarar "handlerCompartilhado" com o handler generico do backend (ex.: "ServiceControllerAbstract"), para que a reducao possa ser confrontada com ${normalizar(caminhoRegistro)}`,
    );
    return { errors };
  }

  if (handler === "") return { errors };

  const registrado = handlers.get(handler);

  if (!registrado) {
    if (!registroExiste) {
      add(
        profundidade === "contrato"
          ? `profundidade "contrato" para o handler "${handler}", mas o registro ${normalizar(caminhoRegistro)} nao existe: nenhum recurso provou esse handler em profundidade completa ainda. Gere o campeao primeiro (profundidade "completa") e registre-o:\n${exemploDeRegistro(handler, cobertoPor || "<recurso-campeao>")}`
          : `recurso campeao do handler "${handler}" (profundidade "completa") sem registro: crie ${normalizar(caminhoRegistro)} para que os proximos recursos possam reduzir a profundidade apontando esta prova:\n${exemploDeRegistro(handler, recurso, `cypress/e2e/apis/${recurso}`)}`,
      );
      return { errors };
    }
    add(
      profundidade === "contrato"
        ? `profundidade "contrato" para o handler "${handler}", que nao esta em ${normalizar(caminhoRegistro)}: sem campeao registrado nao existe prova para herdar. Registre o recurso que exerceu a profundidade completa ou gere este em profundidade completa.`
        : `handler "${handler}" nao esta em ${normalizar(caminhoRegistro)}: registre "${recurso}" como campeao para que a prova completa fique rastreavel:\n${exemploDeRegistro(handler, recurso, `cypress/e2e/apis/${recurso}`)}`,
    );
    return { errors };
  }

  if (profundidade === "contrato") {
    if (registrado.cobertoPor === recurso && recurso !== "") {
      add(
        `recurso "${recurso}" esta registrado como campeao do handler "${handler}", mas declara profundidade "contrato": o campeao e quem faz a prova completa. Use "completa" aqui ou registre outro recurso como campeao.`,
      );
      return { errors };
    }
    if (cobertoPor !== "" && cobertoPor !== registrado.cobertoPor) {
      add(
        `"handlerCobertoPor": "${cobertoPor}" nao confere com o registro: o campeao do handler "${handler}" e "${registrado.cobertoPor}" (${normalizar(caminhoRegistro)})`,
      );
    }
    return { errors };
  }

  // profundidade completa
  if (registrado.cobertoPor !== recurso) {
    add(
      `prova duplicada: o handler "${handler}" ja foi exercido em profundidade completa por "${registrado.cobertoPor}" (${normalizar(caminhoRegistro)}), e "${recurso}" declara profundidade "completa" de novo. Use "profundidade": "contrato" com "handlerCobertoPor": "${registrado.cobertoPor}", ou troque o campeao no registro.`,
    );
  }
  return { errors };
}

// ---------------------------------------------------------------------------
// Qualidade da prova do campeao (QAAPI-033)
// ---------------------------------------------------------------------------

// Campos do campeao cuja CAT-02/CAT-04 esta declarada como pendente ou bloqueada. Sao os
// buracos que um herdeiro em "contrato" herdaria como se fossem prova.
export function lacunasDoCampeao(manifestoCampeao) {
  const lacunas = [];
  const pendente = (texto) => /^\s*(pendente|bloqueada)\b/i.test(String(texto));
  for (const item of Array.isArray(manifestoCampeao?.endpoints) ? manifestoCampeao.endpoints : []) {
    if (!item || typeof item.endpoint !== "string") continue;
    const declaracoes =
      item.campos && typeof item.campos === "object" && !Array.isArray(item.campos)
        ? item.campos
        : {};
    for (const [campo, valor] of Object.entries(declaracoes)) {
      if (typeof valor === "string") {
        // Excecao no escopo do campo vale para todas as categorias dele, CAT-02/04 incluidas.
        if (pendente(valor)) lacunas.push(`${item.endpoint} campo "${campo}"`);
        continue;
      }
      if (valor && typeof valor === "object" && !Array.isArray(valor)) {
        for (const cat of ["CAT-02", "CAT-04"]) {
          if (pendente(valor[cat])) lacunas.push(`${item.endpoint} campo "${campo}" ${cat}`);
        }
      }
    }
  }
  return lacunas;
}

// Confere a prova que um herdeiro "contrato" esta herdando: o manifesto do campeao precisa
// existir e nao pode ter CAT-02/CAT-04 pendente/bloqueada por campo. Aviso por padrao —
// o problema e do campeao, nao do herdeiro —; no modo estrito vira erro.
function validarProvaDoCampeao({ registrado, raizProjeto }) {
  const problemas = [];
  const caminho = join(resolve(raizProjeto, registrado.provaEm), "_support", "cobertura.json");
  if (!existsSync(caminho)) {
    problemas.push(
      `campeao "${registrado.cobertoPor}" sem manifesto em ${normalizar(join(registrado.provaEm, "_support/cobertura.json"))}: nao ha gabarito da prova completa que este recurso herda`,
    );
    return problemas;
  }
  let dados;
  try {
    dados = JSON.parse(readFileSync(caminho, "utf8"));
  } catch (error) {
    problemas.push(
      `manifesto do campeao "${registrado.cobertoPor}" com JSON invalido (${error.message}): a prova herdada nao e verificavel`,
    );
    return problemas;
  }
  if (dados?.profundidade === "contrato") {
    problemas.push(
      `campeao "${registrado.cobertoPor}" declara profundidade "contrato" no proprio manifesto: ninguem esta fazendo a prova completa do handler`,
    );
  }
  const lacunas = lacunasDoCampeao(dados);
  if (lacunas.length > 0) {
    const amostra = lacunas.slice(0, 3).join("; ");
    problemas.push(
      `campeao "${registrado.cobertoPor}" tem ${lacunas.length} alvo(s) de CAT-02/CAT-04 pendente/bloqueada (${amostra}${lacunas.length > 3 ? "; …" : ""}): a prova herdada esta incompleta ate o campeao fechar esses campos`,
    );
  }
  return problemas;
}

// Fachada usada pelo gate: localiza, le, valida o registro e reconcilia um manifesto.
// Devolve tambem `caminhoRegistro` (relativo, quando possivel) para as mensagens.
export function validarHandlers({ manifesto, dirRecurso, caminhoRegistro, estrito = false } = {}) {
  const errors = [];
  const warnings = [];
  const declarado =
    typeof manifesto?.handlerCompartilhado === "string" && manifesto.handlerCompartilhado.trim() !== "";
  const reduzido = manifesto?.profundidade === "contrato";

  // Sem declaracao de handler nem reducao de profundidade, o registro e irrelevante para
  // este recurso: nao ha o que confrontar e ler o arquivo so geraria ruido.
  if (!declarado && !reduzido) return { errors, warnings };

  const localizado = caminhoRegistro
    ? { caminho: caminhoRegistro, raizProjeto: undefined, existe: existsSync(caminhoRegistro) }
    : localizarRegistro(dirRecurso ?? ".");

  const { existe, dados, erro } = lerRegistro(localizado.caminho);
  if (erro) {
    errors.push({
      code: "QAAPI-032",
      message: `registro de handlers com JSON invalido: ${erro}`,
      file: normalizar(localizado.caminho),
    });
    return { errors, warnings };
  }

  let handlers = new Map();
  if (existe) {
    const formato = validarRegistro(dados);
    for (const erroFormato of formato.errors) {
      errors.push({ ...erroFormato, file: normalizar(localizado.caminho) });
    }
    handlers = formato.handlers;
    for (const erroProva of validarProvas(handlers, localizado.raizProjeto).errors) {
      errors.push({ ...erroProva, file: normalizar(localizado.caminho) });
    }
  }

  const reconciliado = validarProfundidadeDeclarada({
    manifesto,
    handlers,
    registroExiste: existe,
    caminhoRegistro: CAMINHO_REGISTRO,
  });
  for (const erro of reconciliado.errors) errors.push(erro);

  // QAAPI-033: herdeiro coerente com o registro ainda pode estar herdando prova furada.
  // So roda com a raiz do projeto conhecida e com a reconciliacao limpa — nao empilha
  // sintomas do mesmo problema.
  if (
    reduzido &&
    reconciliado.errors.length === 0 &&
    localizado.raizProjeto &&
    typeof manifesto?.handlerCompartilhado === "string"
  ) {
    const registrado = handlers.get(manifesto.handlerCompartilhado.trim());
    if (registrado?.provaEm) {
      for (const problema of validarProvaDoCampeao({ registrado, raizProjeto: localizado.raizProjeto })) {
        (estrito ? errors : warnings).push({ code: "QAAPI-033", message: problema });
      }
    }
  }

  return { errors, warnings, registro: { caminho: normalizar(localizado.caminho), existe } };
}
