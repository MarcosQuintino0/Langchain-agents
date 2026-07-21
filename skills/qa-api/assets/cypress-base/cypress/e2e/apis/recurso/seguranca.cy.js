import { CatalogoTags } from "../../../support/tags";
import { autenticarUsuarioSemPermissaoApi } from "../../../support/api/auth.api";
import { campoConfirmado } from "../../../support/api/profile";
import { BaseAssert } from "../../../support/api/asserts.base";
import { RecursoApi } from "./_support/api";
import { RecursoPayload } from "./_support/payload";
import { RecursoAssert } from "./_support/asserts";
import {
  criarRegistroDeTeste,
  confirmarNaoPersistiuPorChave,
  prepararTentativaDeCriacao,
  registrarParaLimpeza,
  setupHooks,
} from "./_support/helpers";

describe("API Recurso", () => {
  setupHooks();

  context("Autenticação", () => {
    it(
      "deve bloquear listagem sem autenticação",
      { tags: [CatalogoTags.SEM_AUTENTICACAO, "@seguranca"] },
      () => {
        RecursoApi.listarPaginadoSemAuth().then((response) =>
          BaseAssert.erro.semAutenticacao(response),
        );
      },
    );

    it(
      "deve bloquear listagem com credencial inválida",
      { tags: [CatalogoTags.CREDENCIAL_INVALIDA, "@seguranca"] },
      () => {
        RecursoApi.listarPaginadoCredencialInvalida().then((response) =>
          BaseAssert.erro.credencialInvalida(response),
        );
      },
    );

    it(
      "deve bloquear criação sem autenticação e não persistir o payload",
      { tags: [CatalogoTags.SEM_AUTENTICACAO, "@seguranca"] },
      () => {
        const payload = RecursoPayload.valido();
        const tentativa = prepararTentativaDeCriacao(payload);
        RecursoApi.criarSemAuth(payload).then((responseNegada) => {
          registrarParaLimpeza(tentativa, responseNegada);
          confirmarNaoPersistiuPorChave(
            tentativa,
            "__CONFIRMAR_MENSAGEM_RECURSO_INEXISTENTE__",
          ).then(() => BaseAssert.erro.semAutenticacao(responseNegada));
        });
      },
    );
  });

  context("Autorização", () => {
    it(
      "deve bloquear consulta com usuário sem permissão",
      { tags: [CatalogoTags.PERMISSAO_INSUFICIENTE, "@seguranca"] },
      () => {
        criarRegistroDeTeste().then(({ id }) => {
          autenticarUsuarioSemPermissaoApi().then((tokenSemPermissao) => {
            RecursoApi.buscarPorId(id, { token: tokenSemPermissao, failOnError: false }).then(
              (response) => BaseAssert.erro.semPermissao(response, "GET por id"),
            );
          });
        });
      },
    );

    it(
      "deve bloquear criação sem permissão e não persistir o payload",
      { tags: [CatalogoTags.PERMISSAO_INSUFICIENTE, "@seguranca"] },
      () => {
        const payload = RecursoPayload.valido();
        const tentativa = prepararTentativaDeCriacao(payload);
        autenticarUsuarioSemPermissaoApi().then((tokenSemPermissao) => {
          RecursoApi.criar(payload, { token: tokenSemPermissao, failOnError: false }).then(
            (responseNegada) => {
              registrarParaLimpeza(tentativa, responseNegada);
              confirmarNaoPersistiuPorChave(
                tentativa,
                "__CONFIRMAR_MENSAGEM_RECURSO_INEXISTENTE__",
              ).then(() => BaseAssert.erro.semPermissao(responseNegada, "POST"));
            },
          );
        });
      },
    );

    it(
      "deve bloquear atualização sem permissão e preservar o registro original",
      { tags: [CatalogoTags.PERMISSAO_INSUFICIENTE, "@seguranca"] },
      () => {
        criarRegistroDeTeste().then(({ id, payload }) => {
          const campoId = campoConfirmado("recurso", "idField");
          autenticarUsuarioSemPermissaoApi().then((tokenSemPermissao) => {
            RecursoApi.atualizar(id, RecursoPayload.valido(), {
              token: tokenSemPermissao,
              failOnError: false,
            }).then((responseNegada) => {
              RecursoApi.buscarPorId(id).then((consulta) => {
                RecursoAssert.preservouOriginal({
                  consulta,
                  original: { ...payload, [campoId]: id },
                }).then(
                  () => BaseAssert.erro.semPermissao(responseNegada, "PUT"),
                );
              });
            });
          });
        });
      },
    );

    it(
      "deve bloquear exclusão sem permissão e preservar o registro original",
      { tags: [CatalogoTags.PERMISSAO_INSUFICIENTE, "@seguranca"] },
      () => {
        criarRegistroDeTeste().then(({ id, payload }) => {
          const campoId = campoConfirmado("recurso", "idField");
          autenticarUsuarioSemPermissaoApi().then((tokenSemPermissao) => {
            RecursoApi.excluir(id, { token: tokenSemPermissao, failOnError: false }).then(
              (responseNegada) => {
                RecursoApi.buscarPorId(id).then((consulta) => {
                  RecursoAssert.preservouOriginal({
                    consulta,
                    original: { ...payload, [campoId]: id },
                  }).then(
                    () => BaseAssert.erro.semPermissao(responseNegada, "DELETE"),
                  );
                });
              },
            );
          });
        });
      },
    );
  });
});
