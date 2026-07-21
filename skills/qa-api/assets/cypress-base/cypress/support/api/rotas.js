// Mantenha apenas caminhos relativos confirmados. Não inclua domínio, credenciais ou payloads.

const RAIZ_RECURSO = "/__CONFIRMAR_ROTA_RECURSOS__";

export const RotasApi = Object.freeze({
  recurso: Object.freeze({
    criar: RAIZ_RECURSO,
    listarPaginado: "/__CONFIRMAR_ROTA_LISTAGEM__",
    buscarPorId: (id) => `${RAIZ_RECURSO}/${encodeURIComponent(id)}`,
    buscarPorChaveDeterministica: (chave) =>
      `/__CONFIRMAR_ROTA_BUSCA_POR_CHAVE__/${encodeURIComponent(chave)}`,
    atualizar: (id) => `${RAIZ_RECURSO}/${encodeURIComponent(id)}`,
    excluir: (id) => `${RAIZ_RECURSO}/${encodeURIComponent(id)}`,
  }),
});
