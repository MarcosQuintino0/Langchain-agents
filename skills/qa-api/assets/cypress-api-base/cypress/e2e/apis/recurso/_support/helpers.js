// Massa de apoio e cleanup do recurso. O oráculo da ação principal permanece no spec/asserts.js.
import { tokenDoPerfil } from "../../../../support/api/auth.js";
import { RecursoApi } from "./api.js";
import { RecursoFactory } from "./factories.js";

const recursosParaLimpeza = new Map();
const arquivosParaLimpeza = new Map();
const perfilEnvPorCapacidade = Object.freeze({
  preparacao: "apiPerfilPreparacaoMesmoEscopo",
  leitura: "apiPerfilLeituraMesmoEscopo",
  escrita: "apiPerfilEscritaMesmoEscopo",
});

const idValido = (id) => id !== undefined && id !== null && id !== "";
const STATUS_OPERACIONAL_ACEITO = new Set([200, 201, 202, 204]);
const statusDeSucesso = (status) => STATUS_OPERACIONAL_ACEITO.has(status);

const opcoesDeIdentidade = ({ token, autenticado } = {}) => ({
  ...(token === undefined ? {} : { token }),
  ...(autenticado === undefined ? {} : { autenticado }),
});

// Os três perfis devem pertencer ao mesmo principal/tenant e variar somente nas permissões.
export const tokenDeSeguranca = (capacidade) => {
  const nomeDaEnv = perfilEnvPorCapacidade[capacidade];
  if (nomeDaEnv === undefined) {
    throw new Error(`Capacidade de segurança desconhecida: ${String(capacidade)}`);
  }
  return tokenDoPerfil(Cypress.env(nomeDaEnv));
};

export const registrarParaLimpeza = (id, opcoes = {}) => {
  if (!idValido(id)) throw new Error("Não é possível registrar cleanup sem id");
  recursosParaLimpeza.set(String(id), { id, opcoes: opcoesDeIdentidade(opcoes) });
  return id;
};

export const registrarArquivoParaLimpeza = ({ recursoId, arquivoId, opcoes = {} }) => {
  if (!idValido(recursoId) || !idValido(arquivoId)) {
    throw new Error("Não é possível registrar cleanup de arquivo sem recursoId e arquivoId");
  }
  const chave = `${recursoId}:${arquivoId}`;
  arquivosParaLimpeza.set(chave, {
    chave,
    recursoId,
    arquivoId,
    opcoes: opcoesDeIdentidade(opcoes),
  });
};

export const criarRecursoDeTeste = (sobrescritas = {}, opcoes = {}) => {
  const payload = RecursoFactory.valido(sobrescritas);
  const { cleanup: opcoesCleanup, ...opcoesRequest } = opcoes;

  return RecursoApi.criar(payload, opcoesRequest).then((response) => {
    const id = response.body?.id;
    // Registrar antes das guardas: se a pré-condição falhar, o afterEach ainda tenta limpar.
    if (idValido(id)) {
      registrarParaLimpeza(id, opcoesCleanup ?? opcoesDeIdentidade(opcoesRequest));
    }

    if (!statusDeSucesso(response.status)) {
      throw new Error(`Pré-condição falhou: criação retornou status ${String(response.status)}`);
    }
    if (!idValido(id)) throw new Error("Pré-condição falhou: criação não retornou id");

    return { id, payload, response };
  });
};

// Variante para quando a criação é o próprio sujeito do teste: registra o cleanup se vier um id,
// mas não asserta nem lança — o spec permanece dono do oráculo da criação.
export const criarRecursoRegistrando = (payload, opcoes = {}) => {
  const { cleanup: opcoesCleanup, ...opcoesRequest } = opcoes;
  return RecursoApi.criar(payload, opcoesRequest).then((response) => {
    const id = response.body?.id;
    if (idValido(id)) {
      registrarParaLimpeza(id, opcoesCleanup ?? opcoesDeIdentidade(opcoesRequest));
    }
    return { id, response };
  });
};

const executarEmSequencia = (itens, executar, indice = 0) => {
  if (indice >= itens.length) return cy.wrap(null, { log: false });
  return executar(itens[indice]).then(() => executarEmSequencia(itens, executar, indice + 1));
};

const executarCleanup = () => {
  const falhas = [];
  const arquivos = [...arquivosParaLimpeza.values()];
  const recursos = [...recursosParaLimpeza.values()];

  return executarEmSequencia(arquivos, ({ chave, recursoId, arquivoId, opcoes }) =>
    RecursoApi.excluirArquivo(recursoId, arquivoId, {
      ...opcoes,
      failOnStatusCode: false,
    }).then((response) => {
      if (statusDeSucesso(response.status) || response.status === 404) {
        arquivosParaLimpeza.delete(chave);
      } else {
        falhas.push(`arquivo ${arquivoId}: status ${response.status}`);
      }
    }),
  )
    .then(() =>
      executarEmSequencia(recursos, ({ id, opcoes }) =>
        RecursoApi.excluir(id, { ...opcoes, failOnStatusCode: false }).then((response) => {
          // 404 é aceitável quando o próprio teste já confirmou a exclusão.
          if (statusDeSucesso(response.status) || response.status === 404) {
            recursosParaLimpeza.delete(String(id));
          } else {
            falhas.push(`recurso ${id}: status ${response.status}`);
          }
        }),
      ),
    )
    .then(() => {
      if (falhas.length > 0) throw new Error(`Cleanup incompleto: ${falhas.join("; ")}`);
    });
};

export const setupHooks = ({ reconciliarAntesDaSuite } = {}) => {
  // Interrupções fora do ciclo normal exigem reconciliação específica do produto e de dados próprios.
  if (reconciliarAntesDaSuite !== undefined) {
    before(() => reconciliarAntesDaSuite());
  }

  beforeEach(() => {
    if (recursosParaLimpeza.size > 0 || arquivosParaLimpeza.size > 0) {
      return executarCleanup();
    }
    return undefined;
  });

  afterEach(() => executarCleanup());
};
