import { CatalogoTags } from "../../../support/tags";
import { campoConfirmado, statusConfirmado } from "../../../support/api/profile";
import { BaseAssert } from "../../../support/api/asserts.base";
import { RecursoApi } from "./_support/api";
import { RecursoPayload } from "./_support/payload";
import { RecursoAssert } from "./_support/asserts";
import {
  criarRegistroDeTeste,
  prepararTentativaDeCriacao,
  registrarParaLimpeza,
  removerDaListaDeLimpeza,
  setupHooks,
} from "./_support/helpers";

/**
 * @contrato __CONFIRMAR_ID_CONTRATO__
 * @api POST /__CONFIRMAR_ROTA_RECURSOS__
 * @api GET /__CONFIRMAR_ROTA_RECURSOS__/{id}
 * @api PUT /__CONFIRMAR_ROTA_RECURSOS__/{id}
 * @api DELETE /__CONFIRMAR_ROTA_RECURSOS__/{id}
 * @api GET /__CONFIRMAR_ROTA_LISTAGEM__
 * @resumo __CONFIRMAR_NOME_PRODUTO__
 * @regra __CONFIRMAR_REGRA_RECURSO_INEXISTENTE__ operation=GET endpoint=/__CONFIRMAR_ROTA_RECURSOS__/{id} field=__CONFIRMAR_CAMPO_ID__ condition=__CONFIRMAR_CONDICAO_RECURSO_INEXISTENTE__
 * @regra __CONFIRMAR_REGRA_OBRIGATORIEDADE__ operation=POST field=__CONFIRMAR_CAMPO_VALIDACAO__ condition=missing
 * @permissao authentication=__CONFIRMAR_AUTHENTICATION__
 */
describe("API Recurso", () => {
  setupHooks();

  context("CRUD", () => {
    it(
      "deve criar recurso válido e persistir os dados",
      { tags: [CatalogoTags.FLUXO_PRINCIPAL] },
      () => {
        const payload = RecursoPayload.valido();
        const tentativa = prepararTentativaDeCriacao(payload);

        RecursoApi.criar(payload).then((resposta) => {
          registrarParaLimpeza(tentativa, resposta);
          RecursoAssert.criado(resposta, payload).then(() =>
            RecursoApi.buscarPorId(
              resposta.body[campoConfirmado("recurso", "idField")],
            ).then((consulta) =>
              RecursoAssert.criacaoPersistida({ resposta, consulta, enviado: payload }),
            ),
          );
        });
      },
    );

    it(
      "deve atualizar recurso existente e persistir os novos dados",
      { tags: [CatalogoTags.FLUXO_PRINCIPAL] },
      () => {
        criarRegistroDeTeste().then(({ id }) => {
          const campoId = campoConfirmado("recurso", "idField");
          const payloadAtualizado = RecursoPayload.valido();
          RecursoApi.atualizar(id, payloadAtualizado).then((resposta) => {
            RecursoApi.buscarPorId(id).then((consulta) =>
              RecursoAssert.atualizacaoPersistida({
                resposta,
                consulta,
                enviado: payloadAtualizado,
                preservado: { [campoId]: id },
              }),
            );
          });
        });
      },
    );

    it(
      "deve confirmar ausência após excluir recurso existente",
      { tags: [CatalogoTags.FLUXO_PRINCIPAL] },
      () => {
        criarRegistroDeTeste().then(({ id, tentativa }) => {
          RecursoApi.excluir(id).then((resposta) => {
            RecursoApi.buscarPorId(id, { failOnError: false }).then((consulta) =>
              RecursoAssert.exclusaoConfirmada({
                resposta,
                consulta,
                mensagem: "__CONFIRMAR_MENSAGEM_RECURSO_INEXISTENTE__",
              }).then(() => removerDaListaDeLimpeza(tentativa, id)),
            );
          });
        });
      },
    );

  });

  context("Regras de negócio", () => {
    it(
      "deve retornar erro contratual ao consultar recurso inexistente",
      {
        tags: [
          CatalogoTags.RECURSO_INEXISTENTE,
          "@regra:__CONFIRMAR_REGRA_RECURSO_INEXISTENTE__",
        ],
      },
      () => {
        RecursoApi.buscarPorId("__CONFIRMAR_ID_INEXISTENTE__", { failOnError: false }).then(
          (response) =>
            BaseAssert.erroNegocio(
              response,
              statusConfirmado("recursoInexistente"),
              "__CONFIRMAR_MENSAGEM_RECURSO_INEXISTENTE__",
            ),
        );
      },
    );
  });
});
