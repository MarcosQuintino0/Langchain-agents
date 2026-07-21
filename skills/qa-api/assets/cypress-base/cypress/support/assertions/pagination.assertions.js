import {
  apiProfile,
  campoConfirmado,
  paginacaoPorPaginaNumericaConfirmada,
  statusConfirmado,
} from "../api/profile";

export const validarResponsePaginado = (response) => {
  paginacaoPorPaginaNumericaConfirmada();
  expect(response.status, "status exato da listagem").to.eq(statusConfirmado("listar"));

  const chaves = ["itemsKey", "totalKey", "sizeKey", "pageKey"].map((campo) =>
    campoConfirmado("paginacao", campo),
  );
  expect(response.body, "envelope de paginação").to.include.all.keys(chaves);
  expect(response.body[apiProfile.paginacao.itemsKey], "itens da página").to.be.an("array");
  expect(response.body[apiProfile.paginacao.totalKey], "total de itens").to.be.a("number");
  expect(response.body[apiProfile.paginacao.sizeKey], "tamanho da página").to.be.a("number");
  expect(response.body[apiProfile.paginacao.pageKey], "número da página").to.be.a("number");
  return response.body[apiProfile.paginacao.itemsKey];
};
