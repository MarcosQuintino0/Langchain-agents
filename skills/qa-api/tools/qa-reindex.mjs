#!/usr/bin/env node

// Compatibilidade temporária para projetos que ainda apontam para tools/.
// Use scripts/qa-reindex.mjs em novas integrações.
import { main } from "../scripts/qa-reindex.mjs";

try {
  const exitCode = await main();
  if (Number.isInteger(exitCode)) process.exitCode = exitCode;
} catch (error) {
  console.error(`Erro no qa-reindex: ${error.message}`);
  process.exitCode = 1;
}
