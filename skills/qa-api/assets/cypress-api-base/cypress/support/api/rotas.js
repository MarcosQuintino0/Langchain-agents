// Fonte única dos caminhos relativos confirmados no backend.
export const RotasApi = Object.freeze({
  recurso: Object.freeze({
    colecao: "/recursos",
    porId: (id) => `/recursos/${id}`,
    arquivos: (id) => `/recursos/${id}/arquivos`,
    arquivoPorId: (id, arquivoId) => `/recursos/${id}/arquivos/${arquivoId}`,
  }),
});
