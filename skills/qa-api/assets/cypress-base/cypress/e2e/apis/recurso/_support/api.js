// Cliente do recurso. Specs não devem chamar cy.request diretamente.

import { apiRequest } from "../../../../support/api/client";
import { tokenCredencialInvalida } from "../../../../support/api/auth.api";
import { RotasApi } from "../../../../support/api/rotas";

const rotas = RotasApi.recurso;

export const criar = (payload, { token, failOnError = true } = {}) =>
  apiRequest({
    method: "POST",
    path: rotas.criar,
    body: payload,
    token,
    failOnError,
    nome: `POST ${rotas.criar}`,
  });

export const buscarPorId = (id, { token, failOnError = true } = {}) =>
  apiRequest({
    method: "GET",
    path: rotas.buscarPorId(id),
    token,
    failOnError,
    nome: `GET ${rotas.buscarPorId(id)}`,
  });

export const buscarPorChaveDeterministica = (chave, { token, failOnError = true } = {}) =>
  apiRequest({
    method: "GET",
    path: rotas.buscarPorChaveDeterministica(chave),
    token,
    failOnError,
    nome: "GET recurso por chave determinística",
  });

export const atualizar = (id, payload, { token, failOnError = true } = {}) =>
  apiRequest({
    method: "PUT",
    path: rotas.atualizar(id),
    body: payload,
    token,
    failOnError,
    nome: `PUT ${rotas.atualizar(id)}`,
  });

export const excluir = (id, { token, failOnError = true } = {}) =>
  apiRequest({
    method: "DELETE",
    path: rotas.excluir(id),
    token,
    failOnError,
    nome: `DELETE ${rotas.excluir(id)}`,
  });

export const listarPaginado = ({ query, token, failOnError = true } = {}) =>
  apiRequest({
    method: "GET",
    path: rotas.listarPaginado,
    query,
    token,
    failOnError,
    nome: `GET ${rotas.listarPaginado}`,
  });

export const listarPaginadoSemAuth = () =>
  apiRequest({
    method: "GET",
    path: rotas.listarPaginado,
    autenticado: false,
    failOnError: false,
    nome: `GET ${rotas.listarPaginado} sem autenticação`,
  });

export const listarPaginadoCredencialInvalida = () =>
  tokenCredencialInvalida().then((token) =>
    apiRequest({
      method: "GET",
      path: rotas.listarPaginado,
      token,
      failOnError: false,
      nome: `GET ${rotas.listarPaginado} com credencial inválida`,
    }),
  );

export const criarSemAuth = (payload) =>
  apiRequest({
    method: "POST",
    path: rotas.criar,
    body: payload,
    autenticado: false,
    failOnError: false,
    nome: `POST ${rotas.criar} sem autenticação`,
  });

export const RecursoApi = Object.freeze({
  criar,
  buscarPorId,
  buscarPorChaveDeterministica,
  atualizar,
  excluir,
  listarPaginado,
  listarPaginadoSemAuth,
  listarPaginadoCredencialInvalida,
  criarSemAuth,
});
