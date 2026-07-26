/**
 * Valida entradas inválidas do recurso e comprova que rejeições não alteram o estado.
 */
import { RecursoApi } from "./_support/api.js";
import { RecursoAssert } from "./_support/asserts.js";
import { criarRecursoDeTeste, registrarParaLimpeza, setupHooks } from "./_support/helpers.js";
import { RecursoFactory } from "./_support/factories.js";

describe("API Recurso", () => {
  setupHooks();

  context("POST /recursos — validações de entrada", () => {
    // @endpoint POST /recursos  @cat CAT-02  @campo nome  @alvo nome-ausente
    it("deve rejeitar criação sem nome sem persistir registro", () => {
      // Arrange: monta um payload sem o campo obrigatório.
      const invalido = RecursoFactory.semCampo("nome");

      // Act: tenta criar e registra defensivamente qualquer id que o backend devolva.
      RecursoApi.criar(invalido, { failOnStatusCode: false }).then((resposta) => {
        const idInesperado = resposta.body?.id;
        if (idInesperado) registrarParaLimpeza(idInesperado);

        // Assert: exige o erro de campo obrigatório na criação rejeitada.
        RecursoAssert.nomeObrigatorio(resposta);
      });
    });
  });

  context("PATCH /recursos/:id — validações de entrada", () => {
    // @endpoint PATCH /recursos/:id  @cat CAT-02  @campo nome  @alvo nome-nulo
    it("deve rejeitar nome nulo sem modificar o recurso existente", () => {
      // Arrange: cria o recurso e preserva seu estado original.
      criarRecursoDeTeste().then(({ id, payload: original }) => {
        // Act: tenta atualizar o nome com uma partição inválida confirmada.
        RecursoApi.atualizar(id, { nome: null }, { failOnStatusCode: false }).then((resposta) => {
          // Assert (erro): valida o erro exato de campo.
          RecursoAssert.nomeObrigatorio(resposta);
        });

        // Assert (estado): relê para provar que a rejeição não alterou o recurso.
        RecursoApi.buscarPorId(id).then((consulta) => {
          RecursoAssert.preservouOriginal({ consulta, original, id });
        });
      });
    });

    // Data-driven: lista literal no proprio spec, titulo template e tag interpolada — o
    // resolvedor expande titulo e tag por caso, e o relatorio rastreia cada execucao real.
    [
      { descricao: "body inteiro nulo", body: null, alvo: "body-nulo" },
      { descricao: "body inteiro escalar", body: "nome inválido", alvo: "body-escalar" },
      { descricao: "body inteiro em array", body: [], alvo: "body-array" },
    ].forEach(({ descricao, body, alvo }) => {
      // @endpoint PATCH /recursos/:id  @cat CAT-05  @alvo ${alvo}
      it(`deve rejeitar ${descricao} sem modificar o recurso existente`, () => {
        // Arrange: cria o estado que precisa permanecer intacto após a rejeição.
        criarRecursoDeTeste().then(({ id, payload: original }) => {
          // Act: envia a representação incompatível sem normalizá-la no client.
          RecursoApi.atualizar(id, body, { failOnStatusCode: false }).then((resposta) => {
            // Assert (erro): exige o contrato do body inválido.
            RecursoAssert.corpoInvalido(resposta, descricao);
          });

          // Assert (estado): confirma integridade por releitura.
          RecursoApi.buscarPorId(id).then((consulta) => {
            RecursoAssert.preservouOriginal({ consulta, original, id });
          });
        });
      });
    });
  });
});
