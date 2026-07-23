/**
 * Valida autenticação, autorização diferencial e preservação do recurso após negações.
 */
import { RecursoApi } from "./_support/api.js";
import { RecursoAssert } from "./_support/asserts.js";
import { criarRecursoDeTeste, setupHooks, tokenDeSeguranca } from "./_support/helpers.js";
import { RecursoFactory } from "./_support/factories.js";

describe("API Recurso", () => {
  setupHooks();

  context("GET /recursos/:id — autenticação e autorização", () => {
    // @endpoint GET /recursos/:id  @cat CAT-08  @alvo sem-autenticacao
    it("deve rejeitar consulta sem autenticação com o erro contratual", () => {
      // Arrange: cria o recurso no mesmo escopo usado pelos cenários diferenciais.
      const tokenPreparacao = tokenDeSeguranca("preparacao");
      criarRecursoDeTeste({}, { token: tokenPreparacao, cleanup: { token: tokenPreparacao } }).then(
        ({ id }) => {
          // Act: consulta o recurso sem enviar credencial.
          RecursoApi.buscarPorId(id, { autenticado: false, failOnStatusCode: false }).then(
            (resposta) => {
              // Assert: exige o erro de autenticação confirmado.
              RecursoAssert.semAutenticacao(resposta, "consulta sem autenticação");
            },
          );
        },
      );
    });

    // @endpoint GET /recursos/:id  @cat CAT-08  @alvo leitura-diferencial
    it("deve aceitar consulta com permissão de leitura e rejeitar o perfil somente escrita", () => {
      // Arrange: usa perfis do mesmo principal/tenant que variam somente nas permissões.
      const tokenPreparacao = tokenDeSeguranca("preparacao");
      const tokenLeitura = tokenDeSeguranca("leitura");
      const tokenEscrita = tokenDeSeguranca("escrita");
      criarRecursoDeTeste({}, { token: tokenPreparacao, cleanup: { token: tokenPreparacao } }).then(
        ({ id }) => {
          // Act (leitura): consulta usando o perfil que possui leitura.
          RecursoApi.buscarPorId(id, { token: tokenLeitura }).then((permitida) => {
            // Assert: a permissão de leitura alcança o recurso exato.
            RecursoAssert.consultaAutorizada({ resposta: permitida, id });
          });

          // Act (escrita): repete a consulta no mesmo escopo com o perfil somente escrita.
          RecursoApi.buscarPorId(id, { token: tokenEscrita, failOnStatusCode: false }).then(
            (negada) => {
              // Assert: escrita não satisfaz a permissão de leitura.
              RecursoAssert.semPermissao(negada, "consulta pelo perfil sem leitura");
            },
          );
        },
      );
    });
  });

  context("PATCH /recursos/:id — autorização diferencial", () => {
    // @endpoint PATCH /recursos/:id  @cat CAT-08  @alvo escrita-negada
    it("deve rejeitar atualização pelo perfil somente leitura e preservar os dados", () => {
      // Arrange: cria o estado no mesmo escopo e seleciona o perfil sem escrita.
      const tokenPreparacao = tokenDeSeguranca("preparacao");
      const tokenLeitura = tokenDeSeguranca("leitura");
      criarRecursoDeTeste({}, { token: tokenPreparacao, cleanup: { token: tokenPreparacao } }).then(
        ({ id, payload: original }) => {
          const alteracao = RecursoFactory.valido();

          // Act: tenta alterar com a permissão errada.
          RecursoApi.atualizar(id, alteracao, {
            token: tokenLeitura,
            failOnStatusCode: false,
          }).then((resposta) => {
            // Assert (erro): valida a negação exata.
            RecursoAssert.semPermissao(resposta, "atualização pelo perfil sem escrita");
          });

          // Assert (estado): relê com o perfil autorizado para provar preservação.
          RecursoApi.buscarPorId(id, { token: tokenPreparacao }).then((consulta) => {
            RecursoAssert.preservouOriginal({ consulta, original, id });
          });
        },
      );
    });

    // @endpoint PATCH /recursos/:id  @cat CAT-08  @alvo escrita-permitida
    it("deve permitir atualização ao perfil com permissão de escrita e persistir os dados", () => {
      // Arrange: prepara massa no mesmo escopo e seleciona o perfil com escrita.
      const tokenPreparacao = tokenDeSeguranca("preparacao");
      const tokenEscrita = tokenDeSeguranca("escrita");
      criarRecursoDeTeste({}, { token: tokenPreparacao, cleanup: { token: tokenPreparacao } }).then(
        ({ id }) => {
          const alteracao = RecursoFactory.valido();

          // Act: atualiza com a permissão exata; a releitura roda em seguida pela fila do Cypress.
          let resposta;
          RecursoApi.atualizar(id, alteracao, { token: tokenEscrita }).then((respostaAtualizacao) => {
            resposta = respostaAtualizacao;
          });

          // Assert: relê com o perfil de preparação e comprova a persistência.
          RecursoApi.buscarPorId(id, { token: tokenPreparacao }).then((consulta) => {
            RecursoAssert.atualizacaoPersistida({ resposta, consulta, enviado: alteracao, id });
          });
        },
      );
    });
  });
});
