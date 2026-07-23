// Requests de alto nível do recurso. Não colocar assertions ou cleanup neste arquivo.
import { apiRequest } from "../../../../support/api/client.js";
import { RotasApi } from "../../../../support/api/rotas.js";

const rotas = RotasApi.recurso;

const criar = (payload, opcoes = {}) =>
  apiRequest({ ...opcoes, method: "POST", path: rotas.colecao, body: payload });

const listar = (filtros = {}, opcoes = {}) =>
  apiRequest({ ...opcoes, method: "GET", path: rotas.colecao, qs: filtros });

const buscarPorId = (id, opcoes = {}) =>
  apiRequest({ ...opcoes, method: "GET", path: rotas.porId(id) });

const atualizar = (id, payload, opcoes = {}) =>
  apiRequest({ ...opcoes, method: "PATCH", path: rotas.porId(id), body: payload });

const excluir = (id, opcoes = {}) =>
  apiRequest({ ...opcoes, method: "DELETE", path: rotas.porId(id) });

// Este exemplo usa upload binário bruto. Adaptar aqui, e somente aqui, se o backend usar multipart.
const enviarArquivo = (id, arquivo, { headers = {}, ...opcoes } = {}) =>
  apiRequest({
    ...opcoes,
    method: "POST",
    path: rotas.arquivos(id),
    body: arquivo.bytes,
    headers: {
      "Content-Type": arquivo.mediaType,
      "X-File-Name": encodeURIComponent(arquivo.nome),
      ...headers,
    },
  });

const baixarArquivo = (id, arquivoId, opcoes = {}) =>
  apiRequest({
    ...opcoes,
    method: "GET",
    path: rotas.arquivoPorId(id, arquivoId),
    encoding: "binary",
  });

const excluirArquivo = (id, arquivoId, opcoes = {}) =>
  apiRequest({
    ...opcoes,
    method: "DELETE",
    path: rotas.arquivoPorId(id, arquivoId),
  });

export const RecursoApi = Object.freeze({
  criar,
  listar,
  buscarPorId,
  atualizar,
  excluir,
  enviarArquivo,
  baixarArquivo,
  excluirArquivo,
});
