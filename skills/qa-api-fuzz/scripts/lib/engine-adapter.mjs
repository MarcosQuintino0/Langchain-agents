import { buildCases } from "./case-generator.mjs";

const localEngine = {
  name: "local",
  version: "1.0.0",
  buildCases(profile, options) {
    return buildCases(profile, options);
  },
};

export function resolveEngine(name = "local") {
  if (name === "local") return localEngine;
  if (["schemathesis", "restler"].includes(name)) {
    throw new Error(`Adapter ${name} ainda nao instalado. Use --engine local.`);
  }
  throw new Error(`Engine desconhecido: ${name}.`);
}
