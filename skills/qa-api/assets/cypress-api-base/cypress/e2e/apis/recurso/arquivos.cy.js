/**
 * Valida upload e download do recurso comparando metadados, headers e bytes exatos.
 */
import { RecursoApi } from "./_support/api.js";
import { RecursoAssert } from "./_support/asserts.js";
import {
  criarRecursoDeTeste,
  registrarArquivoParaLimpeza,
  setupHooks,
} from "./_support/helpers.js";
import { RecursoFactory } from "./_support/factories.js";

describe("API Recurso", () => {
  setupHooks();

  context("POST e GET /recursos/:id/arquivos", () => {
    // @endpoint POST /recursos/:id/arquivos  @cat CAT-12  @alvo upload-download-bytes
    it("deve armazenar e devolver exatamente os bytes e metadados do arquivo", () => {
      // Arrange: cria o recurso pai e bytes conhecidos para detectar qualquer alteração.
      criarRecursoDeTeste().then(({ id: recursoId }) => {
        const arquivo = RecursoFactory.arquivoTexto();

        // Act: envia o arquivo pelo transporte confirmado no backend.
        RecursoApi.enviarArquivo(recursoId, arquivo).then((upload) => {
          // Registra o cleanup do arquivo retornado antes de qualquer assertion.
          const arquivoId = upload.body?.id;
          if (arquivoId) registrarArquivoParaLimpeza({ recursoId, arquivoId });

          // Assert: valida o aceite do upload.
          RecursoAssert.uploadAceito({ resposta: upload, arquivo });

          // Act: baixa o mesmo arquivo pelo ID retornado no upload.
          RecursoApi.baixarArquivo(recursoId, arquivoId).then((download) => {
            // Assert: compara status, headers e bytes exatos do download.
            RecursoAssert.downloadIntegro({ resposta: download, arquivo });
          });
        });
      });
    });
  });
});
