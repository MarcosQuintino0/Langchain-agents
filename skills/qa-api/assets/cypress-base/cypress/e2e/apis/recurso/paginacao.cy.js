import { CatalogoTags } from "../../../support/tags";
import { validarResponsePaginado } from "../../../support/assertions/pagination.assertions";
import { RecursoApi } from "./_support/api";
import { RecursoAssert } from "./_support/asserts";
import { setupHooks } from "./_support/helpers";

describe("API Recurso", () => {
  setupHooks();

  it(
    "deve retornar envelope e itens válidos na listagem paginada",
    { tags: [CatalogoTags.PAGINACAO] },
    () => {
      RecursoApi.listarPaginado().then((response) => {
        const itens = validarResponsePaginado(response);
        itens.forEach((item) => RecursoAssert.contrato(item));
      });
    },
  );
});
