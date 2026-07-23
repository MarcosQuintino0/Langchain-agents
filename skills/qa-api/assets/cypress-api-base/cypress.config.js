// Configuração mínima do projeto de exemplo. Adaptar a URL e os nomes das envs ao consumidor.
import { defineConfig } from "cypress";

const BASE_URL_LOCAL = "http://127.0.0.1:3000";
const baseUrl = process.env.API_BASE_URL ?? BASE_URL_LOCAL;
const destinosPermitidos = (process.env.API_ALLOWED_BASE_URLS ?? BASE_URL_LOCAL)
  .split(",")
  .map((destino) => destino.trim())
  .filter(Boolean);

export default defineConfig({
  video: false,
  retries: 0,
  e2e: {
    baseUrl,
    specPattern: "cypress/e2e/apis/**/*.cy.js",
    supportFile: "cypress/support/e2e.js",
    env: {
      apiAllowedBaseUrls: destinosPermitidos,
    },
  },
});
