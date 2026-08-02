/**
 * Valida criação, consulta, atualização, exclusão e listagem do recurso.
 * Os cenários exercitam a API integrada e confirmam o estado persistido.
 */
import { RecursoApi } from "./_support/api.js";
import { RecursoAssert } from "./_support/asserts.js";
import { criarRecursoDeTeste, criarRecursoRegistrando, setupHooks } from "./_support/helpers.js";
import { RecursoFactory } from "./_support/factories.js";

describe("API Recurso", () => {
  setupHooks();

  context("POST /recursos", () => {
    // @endpoint POST /recursos  @cat CAT-01  @alvo criacao-persistida
    it("deve criar o recurso e persistir os dados enviados", () => {
      // Arrange: monta dados únicos para evitar colisão entre execuções.
      const payload = RecursoFactory.valido();

      // Act: cria o recurso; o helper registra o cleanup sem assertar (o oráculo é do spec).
      criarRecursoRegistrando(payload).then(({ id, response: resposta }) => {
        expect(id, "criação deve retornar o ID do recurso").to.be.a("string").and.not.be.empty;

        // Assert: relê o mesmo ID e comprova resposta e persistência.
        RecursoApi.buscarPorId(id).then((consulta) => {
          RecursoAssert.criacaoPersistida({ resposta, consulta, enviado: payload });
        });
      });
    });
  });

  context("PATCH /recursos/:id", () => {
    // @endpoint PATCH /recursos/:id  @cat CAT-01  @alvo atualizacao-persistida
    it("deve atualizar o recurso e persistir os novos valores", () => {
      // Arrange: cria massa própria e monta valores diferentes dos originais.
      criarRecursoDeTeste().then(({ id }) => {
        const payloadAtualizado = RecursoFactory.valido();

        // Act: atualiza o recurso preparado; a releitura roda em seguida pela fila do Cypress.
        let resposta;
        RecursoApi.atualizar(id, payloadAtualizado).then((respostaAtualizacao) => {
          resposta = respostaAtualizacao;
        });

        // Assert: relê o mesmo ID e comprova os valores persistidos.
        RecursoApi.buscarPorId(id).then((consulta) => {
          RecursoAssert.atualizacaoPersistida({ resposta, consulta, enviado: payloadAtualizado, id });
        });
      });
    });
  });

  context("DELETE /recursos/:id", () => {
    // @endpoint DELETE /recursos/:id  @cat CAT-01  @alvo exclusao-confirmada
    it("deve excluir o recurso e confirmar sua ausência", () => {
      // Arrange: cria massa exclusiva e mantém o ID registrado para cleanup defensivo.
      criarRecursoDeTeste().then(({ id }) => {
        // Act: exclui o recurso existente; a releitura roda em seguida pela fila do Cypress.
        let resposta;
        RecursoApi.excluir(id).then((respostaExclusao) => {
          resposta = respostaExclusao;
        });

        // Assert: consulta novamente e exige o erro contratual de ausência.
        RecursoApi.buscarPorId(id, { failOnStatusCode: false }).then((consulta) => {
          RecursoAssert.exclusaoConfirmada({ resposta, consulta });
        });
      });
    });
  });

  context("GET /recursos", () => {
    // @endpoint GET /recursos  @cat CAT-10  @alvo filtro-exato
    it("deve listar apenas o recurso que casa o filtro exato, excluindo os demais", () => {
      // Arrange: um distrator de nome diferente, que o filtro NÃO deve retornar.
      criarRecursoDeTeste().then(({ id: idDistrator }) => {
        // Arrange: o recurso alvo, com nome único que serve de filtro exato.
        criarRecursoDeTeste().then(({ id: idAlvo, payload: alvo }) => {
          // Act: consulta a coleção filtrando pelo nome exato do alvo.
          RecursoApi.listar({ nome: alvo.nome }).then((resposta) => {
            // Assert: contém o alvo e NÃO contém o distrator — prova que o filtro exclui,
            // em vez de apenas confirmar que o alvo aparece numa lista possivelmente completa.
            RecursoAssert.listaContemRecurso({
              resposta,
              id: idAlvo,
              enviado: alvo,
              ausenteId: idDistrator,
            });
          });
        });
      });
    });
  });
});
