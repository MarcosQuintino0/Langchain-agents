import { CatalogoTags } from "../../../support/tags";
import { campoConfirmado } from "../../../support/api/profile";
import { BaseAssert } from "../../../support/api/asserts.base";
import { RecursoApi } from "./_support/api";
import { RecursoPayload } from "./_support/payload";
import {
  confirmarNaoPersistiuPorChave,
  prepararTentativaDeCriacao,
  registrarParaLimpeza,
  setupHooks,
} from "./_support/helpers";

describe("API Recurso", () => {
  setupHooks();

  context("Validações de entrada", () => {
    it(
      "deve rejeitar a criação quando __CONFIRMAR_CAMPO_VALIDACAO__ estiver ausente",
      {
        tags: [
          CatalogoTags.OBRIGATORIEDADE,
          "@regra:__CONFIRMAR_REGRA_OBRIGATORIEDADE__",
        ],
      },
      () => {
        const campoValidacao = campoConfirmado("recurso", "validationField");
        const payload = RecursoPayload.semCampo(campoValidacao);
        const tentativa = prepararTentativaDeCriacao(payload);
        RecursoApi.criar(payload, { failOnError: false }).then((response) => {
          registrarParaLimpeza(tentativa, response);
          confirmarNaoPersistiuPorChave(
            tentativa,
            "__CONFIRMAR_MENSAGEM_RECURSO_INEXISTENTE__",
          ).then(() =>
            BaseAssert.erroValidacao(response, {
              campo: campoValidacao,
              mensagem: "__CONFIRMAR_MENSAGEM_VALIDACAO__",
            }),
          );
        });
      },
    );
  });
});
