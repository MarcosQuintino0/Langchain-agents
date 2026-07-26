import { readFileSync } from "node:fs";

const caminho = "C:/automacao-crm/crm-backend-e2e-cypress/.agents/state/qa-api/backends/crm/graphify-out/graph.json";
const g = JSON.parse(readFileSync(caminho, "utf8"));

const porExtensao = new Map();
const porTipo = new Map();
for (const no of g.nodes ?? []) {
  const arquivo = no.source_file ?? "";
  const ext = (arquivo.match(/\.[a-z0-9]+$/i) ?? ["(sem)"])[0].toLowerCase();
  porExtensao.set(ext, (porExtensao.get(ext) ?? 0) + 1);
  porTipo.set(no.type ?? "(sem tipo)", (porTipo.get(no.type ?? "(sem tipo)") ?? 0) + 1);
}

console.log(`nos: ${g.nodes?.length ?? 0} | links: ${g.links?.length ?? 0} | hyperedges: ${g.hyperedges?.length ?? 0}`);
console.log(`chaves de topo: ${Object.keys(g).join(", ")}`);
console.log("\n=== nos por extensao do arquivo de origem ===");
for (const [ext, n] of [...porExtensao].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`  ${ext.padEnd(10)} ${String(n).padStart(6)}`);
}
console.log("\n=== nos por tipo ===");
for (const [tipo, n] of [...porTipo].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
  console.log(`  ${String(tipo).padEnd(18)} ${String(n).padStart(6)}`);
}

const sql = (g.nodes ?? []).filter((n) => /\.sql$/i.test(n.source_file ?? ""));
console.log(`\n=== VEREDITO SQL: ${sql.length} nos vindos de arquivos .sql ===`);
if (sql.length > 0) {
  for (const n of sql.slice(0, 5)) console.log(`  ${n.label} (${n.type}) <- ${n.source_file}`);
} else {
  console.log("  O grafo esta CEGO para as 743 migracoes: o extra [sql] nao foi instalado.");
}

// Anotacoes JAX-RS/JPA aparecem como no?
const anotacoes = (g.nodes ?? []).filter((n) => /^(Path|Table|Column|Entity|Component)$/i.test(n.label ?? ""));
console.log(`\n=== nos de anotacao (Path/Table/Column/Entity): ${anotacoes.length} ===`);
for (const n of anotacoes.slice(0, 6)) console.log(`  ${n.label} (${n.type}) id=${n.id}`);
