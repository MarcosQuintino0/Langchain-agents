// Registre toda criação observada antes das assertions, mas exclua somente após comprovar
// que o recurso pertence à tentativa atual. Nunca faça varredura destrutiva por prefixo.

import { autenticarUsuarioPadraoApi } from "../../../../support/api/auth.api";
import {
  apiProfile,
  booleanConfirmado,
  campoConfirmado,
  statusConfirmado,
} from "../../../../support/api/profile";
import { RecursoApi } from "./api";
import { RecursoAssert } from "./asserts";
import { PREFIXO_EXECUCAO, RecursoPayload } from "./payload";
import { criarRastreadorDeTentativas } from "./proveniencia";

const idDaResposta = (response) => {
  const campoId = campoConfirmado("recurso", "idField");
  const id = response?.body?.[campoId];
  return (
    (typeof id === "string" && id.trim() !== "") ||
    (typeof id === "number" && Number.isFinite(id))
  )
    ? id
    : undefined;
};

const chavePertenceAExecucao = (chave) =>
  typeof chave === "string" && chave.startsWith(`${PREFIXO_EXECUCAO}-`);

const novoRastreador = () =>
  criarRastreadorDeTentativas({ chaveValida: chavePertenceAExecucao });

let rastreador = novoRastreador();

export const prepararTentativaDeCriacao = (payload) => {
  const campoNegocio = campoConfirmado("recurso", "businessField");
  const chave = payload?.[campoNegocio];
  return rastreador.preparar(chave);
};

const consultaComprovaTentativa = (tentativa, response, idEsperado) => {
  const campoNegocio = campoConfirmado("recurso", "businessField");
  const idRetornado = idDaResposta(response);
  return (
    idRetornado !== undefined &&
    idRetornado === idEsperado &&
    response?.body?.[campoNegocio] === tentativa.chave
  );
};

const observarCandidato = (tentativa, response) => {
  const id = idDaResposta(response);
  rastreador.observar(tentativa, id);
  return response;
};

const comprovarPorConsulta = (tentativa, consulta, idEsperado = idDaResposta(consulta)) => {
  rastreador.exigirPendente(tentativa);
  if (
    consulta?.status === statusConfirmado("buscar") &&
    consultaComprovaTentativa(tentativa, consulta, idEsperado)
  ) {
    const campoNegocio = campoConfirmado("recurso", "businessField");
    return rastreador.comprovar(tentativa, {
      id: idEsperado,
      chave: consulta.body[campoNegocio],
    });
  }
  return false;
};

// Chame imediatamente após o POST, antes de qualquer assertion. Um ID isolado é apenas
// candidato: nunca é suficiente para autorizar DELETE.
export const registrarParaLimpeza = (tentativa, response) =>
  observarCandidato(tentativa, response);

export const removerDaListaDeLimpeza = (tentativa, id) => {
  rastreador.removerComprovado(tentativa, id);
};

export const criarRegistroDeTeste = (sobrescritas = {}) => {
  const payload = RecursoPayload.valido(sobrescritas);
  const tentativa = prepararTentativaDeCriacao(payload);
  return RecursoApi.criar(payload)
    .then((response) => registrarParaLimpeza(tentativa, response))
    .then((response) => {
      expect(response.status, "status exato da massa de apoio").to.eq(statusConfirmado("criar"));
      const campoId = campoConfirmado("recurso", "idField");
      expect(response.body, "massa de apoio deve possuir identificador").to.have.property(campoId);
      const id = response.body[campoId];
      return RecursoApi.buscarPorId(id).then((consulta) =>
        RecursoAssert.criacaoPersistida({ resposta: response, consulta, enviado: payload }).then(
          () => {
            if (!comprovarPorConsulta(tentativa, consulta, id)) {
              throw new Error(
                "[qa-api] A massa criada não pôde ser vinculada com segurança à execução atual.",
              );
            }
            return { response, consulta, id, payload, tentativa };
          },
        ),
      );
    });
};

export const confirmarNaoPersistiuPorChave = (tentativa, mensagemAusencia) => {
  rastreador.exigirPendente(tentativa);
  return RecursoApi.buscarPorChaveDeterministica(tentativa.chave, {
    failOnError: false,
  }).then((consulta) => {
    // Se a consulta encontrar corpo com o ID e a chave exata desta tentativa, o recurso
    // passa a ter proveniência e será limpo mesmo que a assertion de ausência falhe.
    comprovarPorConsulta(tentativa, consulta);
    return RecursoAssert.ausenciaPorChave({ consulta, mensagem: mensagemAusencia }).then(() => {
      // A ausência por chave prova que IDs não confirmados do envelope de erro não são recursos.
      rastreador.concluirAusente(tentativa);
      return consulta;
    });
  });
};

export const criarEAtualizar = (montarPayload) =>
  criarRegistroDeTeste().then((criacao) => {
    const payloadAtualizado = montarPayload(criacao);
    return RecursoApi.atualizar(criacao.id, payloadAtualizado).then((response) => ({
      criacao,
      response,
      payloadAtualizado,
    }));
  });

export const criarEExcluir = (sobrescritas = {}, mensagemAusencia) =>
  criarRegistroDeTeste(sobrescritas).then((criacao) =>
    RecursoApi.excluir(criacao.id).then((response) => {
      return RecursoApi.buscarPorId(criacao.id, { failOnError: false }).then((consulta) =>
        RecursoAssert.exclusaoConfirmada({
          resposta: response,
          consulta,
          mensagem: mensagemAusencia,
        }).then(() => {
          removerDaListaDeLimpeza(criacao.tentativa, criacao.id);
          return { criacao, response, consulta };
        }),
      );
    }),
  );

const comprovarTentativasPendentesPorChave = () => {
  const tentativas = rastreador.tentativasPendentes();
  if (!tentativas.length) return cy.wrap(null, { log: false });
  return tentativas.reduce(
    (encadeado, tentativa) =>
      encadeado.then(() =>
        RecursoApi.buscarPorChaveDeterministica(tentativa.chave, {
          failOnError: false,
        }).then((consulta) => {
          const statusEncontrado = statusConfirmado("buscar");
          const statusAusente = statusConfirmado("recursoInexistente");
          if (statusEncontrado === statusAusente) {
            throw new Error(
              "[qa-api] Cleanup recusado: o oráculo de presença e ausência usa o mesmo status.",
            );
          }
          if (consulta.status === statusAusente) {
            rastreador.concluirAusente(tentativa);
            return;
          }
          if (!comprovarPorConsulta(tentativa, consulta)) {
            throw new Error(
              "[qa-api] Cleanup recusado: a consulta por chave não comprovou ID e chave da execução.",
            );
          }
        }),
      ),
    cy.wrap(null, { log: false }),
  );
};

const excluirRecursosComProveniencia = () => {
  const recursos = rastreador.recursosComprovados();
  if (!recursos.length) return cy.wrap(null, { log: false });
  return recursos.reduce(
    (encadeado, { id, tentativa }) =>
      encadeado.then(() =>
        RecursoApi.excluir(id, { failOnError: false }).then((response) => {
          const statusAceito = [
            statusConfirmado("excluir"),
            statusConfirmado("recursoInexistente"),
          ].includes(response.status);
          expect(statusAceito, "cleanup deve excluir ou encontrar o recurso já ausente").to.be.true;
          return RecursoApi.buscarPorId(id, { failOnError: false }).then((consulta) => {
            expect(
              consulta.status === statusConfirmado("recursoInexistente"),
              "cleanup deve confirmar ausência antes de encerrar",
            ).to.be.true;
            removerDaListaDeLimpeza(tentativa, id);
          });
        }),
      ),
    cy.wrap(null, { log: false }),
  );
};

export const setupHooks = () => {
  before(() => {
    if (booleanConfirmado(apiProfile.auth.enabled, "auth.enabled")) {
      return autenticarUsuarioPadraoApi();
    }
    return cy.wrap(null, { log: false });
  });

  beforeEach(() => {
    rastreador = novoRastreador();
  });

  afterEach(() => {
    return comprovarTentativasPendentesPorChave()
      .then(excluirRecursosComProveniencia)
      .then(() => {
        if (rastreador.tentativasPendentes().length > 0) {
          throw new Error("[qa-api] Cleanup encerrou com tentativas de criação pendentes.");
        }
        rastreador = novoRastreador();
      });
  });
};
