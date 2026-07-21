#!/usr/bin/env node

// Compatibilidade temporária para projetos que ainda apontam para tools/.
// Use scripts/qa-report.mjs em novas integrações.
import { main } from "../scripts/qa-report.mjs";

try {
  const result = await main();
  if (Number.isInteger(result?.exitCode)) process.exitCode = result.exitCode;
} catch (error) {
  console.error(`Erro ao gerar relatório QA API: ${error.message}`);
  process.exitCode = 2;
}
