"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CYPRESS_NOT_FOUND_MESSAGE = exports.CONVENCAO_DE_SUPORTE = void 0;
exports.lerSupportFileDeclarado = lerSupportFileDeclarado;
exports.detectCypress = detectCypress;
const node_path_1 = __importDefault(require("node:path"));
const fs_1 = require("../utils/fs");
exports.CYPRESS_NOT_FOUND_MESSAGE = "Não foi possível detectar um projeto Cypress. Nesta versão, FailLens suporta apenas Cypress E2E com cypress.config.js.";
// A convenção do próprio Cypress — `cypress/support/e2e.{js,jsx,ts,tsx}`, com
// `index.*` herdado da versão 9. Ela só decide quando o projeto NÃO declara
// `supportFile`; quando declara, quem manda é o config.
exports.CONVENCAO_DE_SUPORTE = [
    "support/e2e.js",
    "support/e2e.jsx",
    "support/e2e.ts",
    "support/e2e.tsx",
    "support/e2e.mjs",
    "support/e2e.cjs",
    "support/index.js",
    "support/index.jsx",
    "support/index.ts",
    "support/index.tsx",
];
/**
 * Lê o `e2e.supportFile` declarado pelo projeto.
 *
 * A instrumentação substitui o `supportFile` pelo arquivo gerado, e o gerado
 * carrega o do projeto antes de instalar os hooks. Se essa leitura errar, o
 * support do projeto simplesmente não entra na execução: comandos customizados,
 * plugins e hooks globais desaparecem, a suíte inteira fica vermelha e nada
 * explica o motivo. É a diferença entre "o FailLens não rodou" e "a API está
 * quebrada" — por isso a fonte é o config, não um palpite de nome de arquivo.
 */
function lerSupportFileDeclarado(configPath) {
    try {
        delete require.cache[require.resolve(configPath)];
        const carregado = require(configPath);
        const original = carregado && carregado.default ? carregado.default : carregado;
        const declarado = original?.e2e?.supportFile;
        // `false` é escolha explícita do projeto: não existe support para carregar.
        if (declarado === false)
            return { estado: "desabilitado" };
        if (typeof declarado === "string" && declarado.trim())
            return { estado: "declarado", valor: declarado.trim() };
        return { estado: "ausente" };
    }
    catch {
        // Config em TypeScript ou ESM que este Node não consegue exigir. O Cypress
        // ainda o carrega com o bundler dele; aqui a única saída honesta é cair na
        // convenção e dizer que foi isso que aconteceu.
        return { estado: "ilegivel" };
    }
}
async function primeiroExistente(cypressDir, candidatos) {
    for (const relativo of candidatos) {
        const caminho = node_path_1.default.join(cypressDir, ...relativo.split("/"));
        if (await (0, fs_1.pathExists)(caminho))
            return caminho;
    }
    return undefined;
}
async function resolverSupport(root, cypressDir, configPath) {
    const declarado = lerSupportFileDeclarado(configPath);
    if (declarado.estado === "desabilitado")
        return { origem: "desabilitado" };
    if (declarado.estado === "declarado") {
        const alvo = node_path_1.default.resolve(root, declarado.valor);
        if (await (0, fs_1.pathExists)(alvo))
            return { supportPath: alvo, origem: "config" };
        // Declarado e ausente: o Cypress reprovaria a execução normal do mesmo
        // jeito. Cair na convenção aqui carregaria um arquivo que o projeto não
        // usa — trocar um erro claro por um comportamento silenciosamente
        // diferente é justamente o que se quer evitar.
        return {
            origem: "declarado-ausente",
            aviso: `o cypress.config declara supportFile "${declarado.valor}", que não existe. Nenhum support do projeto será carregado nesta execução.`,
        };
    }
    const supportPath = await primeiroExistente(cypressDir, exports.CONVENCAO_DE_SUPORTE);
    if (declarado.estado === "ilegivel") {
        const arquivo = node_path_1.default.basename(configPath);
        return {
            supportPath,
            origem: supportPath ? "convencao" : "ausente",
            aviso: supportPath
                ? `não consegui ler ${arquivo} neste Node para descobrir o supportFile; carregando ${node_path_1.default.relative(root, supportPath).replaceAll("\\", "/")} pela convenção do Cypress. Se o projeto usa outro arquivo, os comandos customizados dele não vão existir na execução.`
                : `não consegui ler ${arquivo} neste Node e nenhum support está na convenção do Cypress. Se o projeto tem support próprio, ele não será carregado e os comandos customizados vão faltar.`,
        };
    }
    // Sem declaração e sem arquivo na convenção o projeto não tem support: o
    // Cypress também não carregaria nada. Silêncio é a resposta correta.
    return { supportPath, origem: supportPath ? "convencao" : "ausente" };
}
async function detectCypress(projectRoot = process.cwd(), configuredFile) {
    const root = node_path_1.default.resolve(projectRoot);
    const packageJsonPath = node_path_1.default.join(root, "package.json");
    if (!(await (0, fs_1.pathExists)(packageJsonPath)))
        throw new Error(exports.CYPRESS_NOT_FOUND_MESSAGE);
    const manifest = await (0, fs_1.readJsonFile)(packageJsonPath);
    const hasDependency = [
        manifest.dependencies,
        manifest.devDependencies,
        manifest.optionalDependencies,
        manifest.peerDependencies,
    ].some((dependencies) => Boolean(dependencies?.cypress));
    const configPath = node_path_1.default.resolve(root, configuredFile || "cypress.config.js");
    const cypressDir = node_path_1.default.join(root, "cypress");
    if (!hasDependency || !(await (0, fs_1.pathExists)(configPath)) || !(await (0, fs_1.pathExists)(cypressDir))) {
        throw new Error(exports.CYPRESS_NOT_FOUND_MESSAGE);
    }
    const suporte = await resolverSupport(root, cypressDir, configPath);
    return {
        projectRoot: root,
        packageJsonPath,
        configPath,
        cypressDir,
        supportPath: suporte.supportPath,
        supportOrigem: suporte.origem,
        supportAviso: suporte.aviso,
        outputDir: node_path_1.default.join(root, "reports", "faillens"),
    };
}
//# sourceMappingURL=detectCypress.js.map
