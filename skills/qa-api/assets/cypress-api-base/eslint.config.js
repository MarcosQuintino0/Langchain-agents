import js from "@eslint/js";
import cypress from "eslint-plugin-cypress";
import globals from "globals";

const proibirSomente = [
  "error",
  { object: "it", property: "only", message: "Remova it.only antes de concluir." },
  { object: "describe", property: "only", message: "Remova describe.only antes de concluir." },
  { object: "context", property: "only", message: "Remova context.only antes de concluir." },
];

const proibirRequestDireto = [
  "error",
  {
    object: "cy",
    property: "request",
    message: "Use o cliente HTTP compartilhado em cypress/support/api/client.js.",
  },
];

const proibirAssertions = [
  "error",
  {
    selector: "CallExpression[callee.name='expect']",
    message: "Mantenha assertions no spec ou em asserts.js.",
  },
  {
    selector: "CallExpression[callee.object.name='assert']",
    message: "Mantenha assertions no spec ou em asserts.js.",
  },
  {
    selector: "CallExpression[callee.property.name='should']",
    message: "Mantenha assertions no spec ou em asserts.js.",
  },
];

export default [
  {
    ignores: [
      "node_modules/",
      // A skill sincronizada não é código do consumidor: lintá-la produz ruído
      // sobre arquivo que ninguém ali pode corrigir, e o autofix adultera a
      // cópia cujo hash o sincronizador confere.
      ".agents/skills/",
      ".agents/state/",
      "cypress/downloads/",
      "cypress/screenshots/",
      "cypress/videos/",
      "coverage/",
    ],
  },
  js.configs.recommended,
  {
    files: ["cypress.config.js"],
    languageOptions: {
      globals: globals.node,
    },
  },
  {
    files: ["cypress/**/*.js"],
    ...cypress.configs.recommended,
    rules: {
      ...cypress.configs.recommended.rules,
      "no-restricted-properties": proibirSomente,
    },
  },
  {
    files: ["cypress/e2e/**/*.js"],
    rules: {
      "no-restricted-properties": [...proibirSomente, ...proibirRequestDireto.slice(1)],
    },
  },
  {
    files: ["cypress/support/api/*.js"],
    ignores: ["cypress/support/api/client.js"],
    rules: {
      "no-restricted-properties": [...proibirSomente, ...proibirRequestDireto.slice(1)],
    },
  },
  {
    files: [
      "cypress/e2e/**/_support/api.js",
      "cypress/e2e/**/_support/factories.js",
      "cypress/e2e/**/_support/helpers.js",
    ],
    rules: {
      "no-restricted-syntax": proibirAssertions,
    },
  },
];
