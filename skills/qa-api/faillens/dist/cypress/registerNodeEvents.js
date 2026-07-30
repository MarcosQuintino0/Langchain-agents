"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.generateReportArtifacts = generateReportArtifacts;
exports.loadPartialSpecs = loadPartialSpecs;
exports.registerNodeEvents = registerNodeEvents;
const node_fs_1 = require("node:fs");
const node_path_1 = __importDefault(require("node:path"));
const requestStore_1 = require("../collector/requestStore");
const buildReportModel_1 = require("../reporter/buildReportModel");
const generateHtml_1 = require("../reporter/generateHtml");
const generateJson_1 = require("../reporter/generateJson");
const fs_1 = require("../utils/fs");
function resultFileName(specPath) {
    let hash = 5381;
    for (const character of specPath)
        hash = ((hash << 5) + hash) ^ character.charCodeAt(0);
    return `spec-${(hash >>> 0).toString(36)}.json`;
}
async function generateReportArtifacts(specs, outputDir, config = {}) {
    const report = (0, buildReportModel_1.buildReportModel)(specs, { config });
    await (0, fs_1.ensureDir)(outputDir);
    await Promise.all([(0, generateJson_1.generateJson)(report, outputDir), (0, generateHtml_1.generateHtml)(report, outputDir)]);
    return report;
}
async function loadPartialSpecs(resultsDir) {
    if (!(await (0, fs_1.pathExists)(resultsDir)))
        return [];
    const names = (await node_fs_1.promises.readdir(resultsDir)).filter((name) => name.endsWith(".json")).sort();
    const byPath = new Map();
    for (const name of names) {
        try {
            const spec = await (0, fs_1.readJsonFile)(node_path_1.default.join(resultsDir, name));
            if (spec?.specPath && Array.isArray(spec.tests))
                byPath.set(spec.specPath, spec);
        }
        catch {
            // Um parcial corrompido não impede que os demais specs gerem relatório.
        }
    }
    return Array.from(byPath.values());
}
function registerNodeEvents(on, cypressConfig, options) {
    const store = new requestStore_1.RequestStore(options.config.maskFields, options.config.maskPatterns);
    on("task", {
        "faillens:setTest": (payload) => store.setTest(payload),
        "faillens:addRequest": (payload) => store.addRequest(payload),
        "faillens:finishRequest": (payload) => store.finishRequest(payload),
        "faillens:setTestResult": (payload) => store.setTestResult(payload),
    });
    on("after:spec", async (spec, results) => {
        const partial = store.mergeAfterSpec(spec, results);
        const enriched = store.snapshotSpec(partial.specPath);
        await (0, fs_1.writeJsonFile)(node_path_1.default.join(options.resultsDir, resultFileName(enriched.specPath)), enriched);
    });
    on("after:run", async () => {
        if (options.generateOnAfterRun === false)
            return;
        const specs = store.snapshot();
        await generateReportArtifacts(specs, options.outputDir, options.config);
        console.log(`[FailLens] Relatório gerado em ${node_path_1.default.join(options.outputDir, "index.html")}`);
    });
    return cypressConfig;
}
//# sourceMappingURL=registerNodeEvents.js.map