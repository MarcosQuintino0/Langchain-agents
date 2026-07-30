"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.loadFailLensConfig = loadFailLensConfig;
const node_fs_1 = require("node:fs");
const node_path_1 = __importDefault(require("node:path"));
const fs_1 = require("../utils/fs");
// Logo por convencao: um arquivo vale mais que um blob base64 dentro do config.
// Fica versionado, da para abrir e trocar, e o projeto nao precisa de
// faillens.config.js so por causa da marca.
//
// Mora em .agents/config/qa-api/ — a area de configuracao versionada DA SKILL,
// onde ja vive o handlers.json. Nao em .agents/config/faillens/, que sugeriria
// que FailLens e uma skill, e nao uma ferramenta dentro da qa-api.
//
// E nao em .agents/skills/qa-api/, por um motivo mais duro: o sincronizador
// apaga aquele diretorio inteiro antes de recopiar a skill. A logo funcionaria
// ate a proxima atualizacao e sumiria em silencio — alem de furar o hash do
// skills.lock.json, que acusaria a copia como adulterada.
const TIPOS_DE_LOGO = {
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webp": "image/webp",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
};
async function descobrirLogo(projectRoot) {
    const pasta = node_path_1.default.join(projectRoot, ".agents", "config", "qa-api");
    for (const [extensao, mime] of Object.entries(TIPOS_DE_LOGO)) {
        const caminho = node_path_1.default.join(pasta, `faillens-logo${extensao}`);
        if (!(await (0, fs_1.pathExists)(caminho)))
            continue;
        const bytes = await node_fs_1.promises.readFile(caminho);
        // A imagem e embutida no HTML: um arquivo enorme incharia todo relatorio
        // gerado. 512 KB e folgado para uma marca e barra o acidente.
        if (bytes.length > 512 * 1024)
            throw new Error(`A logo em ${caminho} tem ${Math.round(bytes.length / 1024)} KB; o limite para embutir no relatório é 512 KB.`);
        return `data:${mime};base64,${bytes.toString("base64")}`;
    }
    return undefined;
}
async function loadFailLensConfig(projectRoot) {
    const configPath = node_path_1.default.join(projectRoot, "faillens.config.js");
    let userConfig = {};
    if (await (0, fs_1.pathExists)(configPath)) {
        try {
            delete require.cache[require.resolve(configPath)];
            const loaded = require(configPath);
            userConfig = ("default" in loaded && loaded.default ? loaded.default : loaded);
        }
        catch (error) {
            throw new Error(`Não foi possível carregar faillens.config.js: ${error instanceof Error ? error.message : String(error)}`);
        }
    }
    let manifest = {};
    try {
        manifest = await (0, fs_1.readJsonFile)(node_path_1.default.join(projectRoot, "package.json"));
    }
    catch {
        // A detecção do Cypress emitirá a mensagem adequada se package.json não existir.
    }
    const logoDoProjeto = await descobrirLogo(projectRoot);
    const outputDir = node_path_1.default.resolve(projectRoot, userConfig.outputDir || node_path_1.default.join("reports", "faillens"));
    const maskFields = Array.from(new Set(userConfig.maskFields || []));
    const maskPatterns = Array.from(new Set((userConfig.maskPatterns || []).map((pattern) => pattern instanceof RegExp ? `/${pattern.source}/${pattern.flags}` : String(pattern)).filter(Boolean)));
    return {
        outputDir,
        // package.json primeiro; sem "name", o nome da pasta. O ultimo recurso
        // antes disso era o caminho do primeiro spec, que nao diz nada a quem le.
        projectName: userConfig.projectName || manifest.name || node_path_1.default.basename(projectRoot),
        runId: userConfig.runId,
        branch: userConfig.branch,
        // Nao normalizamos para "dark": ausencia significa "siga o sistema".
        theme: userConfig.theme === "light" || userConfig.theme === "dark" ? userConfig.theme : undefined,
        cores: userConfig.cores && typeof userConfig.cores === "object" ? userConfig.cores : undefined,
        // Só data URI de imagem: a logo entra num <img>, que não executa script
        // embutido no SVG, e o CSP do relatório já libera img-src data:.
        // O config vence a convencao: quem escreveu o data URI a mao teve um
        // motivo. Sem ele, vale o arquivo em .agents/config/qa-api/.
        logo: typeof userConfig.logo === "string"
            && /^data:image\/(svg\+xml|png|webp|jpeg);/i.test(userConfig.logo.trim())
            ? userConfig.logo.trim()
            : logoDoProjeto,
        // Saida para projetos cuja autenticacao nao passa por cy.request (token
        // vindo do ambiente, script externo). Sem isso, vale o que foi capturado.
        renovarToken: userConfig.renovarToken && typeof userConfig.renovarToken === "object"
            && typeof userConfig.renovarToken.url === "string"
            ? userConfig.renovarToken
            : undefined,
        maskFields,
        maskPatterns,
        cypressConfigFile: userConfig.cypressConfigFile,
    };
}
//# sourceMappingURL=config.js.map