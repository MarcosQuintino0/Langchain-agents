"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.main = main;
const generate_1 = require("./generate");
const open_1 = require("./open");
const run_1 = require("./run");
function printHelp() {
    console.log(`FailLens Replay 0.1.0-replay.1 — replay local de requests capturadas no Cypress

Uso:
  faillens run [-- argumentos do Cypress]
  faillens run --open [-- argumentos do Cypress]
  faillens generate --input caminho.json --output caminho.html
  faillens open [--report diretório] [--port número] [--no-browser]
  faillens --help`);
}
function optionValue(args, name) {
    const index = args.indexOf(name);
    if (index >= 0)
        return args[index + 1];
    const inline = args.find((argument) => argument.startsWith(`${name}=`));
    return inline?.slice(name.length + 1);
}
async function main(args = process.argv.slice(2)) {
    const command = args[0];
    if (!command || command === "--help" || command === "-h" || command === "help") {
        printHelp();
        return 0;
    }
    if (command === "open") {
        const port = optionValue(args, "--port");
        const parsedPort = port ? Number(port) : undefined;
        if (parsedPort !== undefined && (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535)) {
            throw new Error("--port deve ser um número inteiro entre 1 e 65535.");
        }
        return (0, open_1.openCommand)({
            report: optionValue(args, "--report") || (args[1] && !args[1].startsWith("--") ? args[1] : undefined),
            port: parsedPort,
            browser: !args.includes("--no-browser"),
        });
    }
    if (command === "generate") {
        return (0, generate_1.generateCommand)({
            input: optionValue(args, "--input"),
            output: optionValue(args, "--output"),
            open: args.includes("--open"),
        });
    }
    if (command === "run") {
        const separator = args.indexOf("--");
        const faillensArgs = separator >= 0 ? args.slice(1, separator) : args.slice(1);
        const forwarded = separator >= 0
            ? args.slice(separator + 1)
            : faillensArgs.filter((argument) => argument !== "--open" && argument !== "--no-open");
        return (0, run_1.runCommand)(forwarded, process.cwd(), { open: faillensArgs.includes("--open") });
    }
    throw new Error(`Comando desconhecido: ${command}. Use "faillens --help".`);
}
void main().then((code) => { process.exitCode = code; }, (error) => {
    console.error(`[FailLens] ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
});
//# sourceMappingURL=index.js.map