"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.captureReplayVariables = captureReplayVariables;
exports.applyReplayVariables = applyReplayVariables;
function captureReplayVariables(request, responseBody, state) {
    const captured = [];
    const paths = request.generatedVariablePaths || {};
    for (const [ref, path] of Object.entries(paths)) {
        if (ref === "$TOKEN")
            continue;
        let value = responseBody;
        for (const part of path.split(".")) {
            if (!value || typeof value !== "object") {
                value = undefined;
                break;
            }
            value = value[part];
        }
        if (!["string", "number", "boolean"].includes(typeof value))
            continue;
        state[ref] = { value: value, sourceRequestId: request.id, path };
        captured.push(ref);
    }
    return captured;
}
function applyReplayVariables(test, request, payload, state) {
    const substitutions = [];
    let next = { ...payload };
    const replace = (input, original, current) => {
        if (input === original)
            return current;
        if (typeof input === "string") {
            const from = String(original);
            const to = String(current);
            let output = input.split(from).join(to);
            const encodedFrom = encodeURIComponent(from);
            if (encodedFrom !== from)
                output = output.split(encodedFrom).join(encodeURIComponent(to));
            return output;
        }
        if (Array.isArray(input))
            return input.map((item) => replace(item, original, current));
        if (input && typeof input === "object") {
            const output = Object.create(null);
            for (const [key, value] of Object.entries(input))
                output[key] = replace(value, original, current);
            return output;
        }
        return input;
    };
    for (const ref of request.usedVariables || []) {
        if (ref === "$TOKEN")
            continue;
        const binding = state[ref];
        if (!binding)
            continue;
        const generator = test.requests.find((candidate) => candidate.generatedVariablePaths?.[ref]);
        const path = generator?.generatedVariablePaths?.[ref];
        if (!generator || !path)
            continue;
        let original = generator.responseBody;
        for (const part of path.split(".")) {
            if (!original || typeof original !== "object") {
                original = undefined;
                break;
            }
            original = original[part];
        }
        if (!["string", "number", "boolean"].includes(typeof original))
            continue;
        next = {
            ...next,
            url: replace(next.url, original, binding.value),
            headers: replace(next.headers, original, binding.value),
            body: replace(next.body, original, binding.value),
        };
        // `from` e `to` viajam junto porque a legenda da tela promete os dois:
        // "<novo> · era <antigo> no teste · veio de <origem>". Sem eles a caixa
        // saía vazia e o antigo virava "?" — o aviso aparecia em todo replay
        // encadeado sem dizer o que, afinal, foi trocado.
        substitutions.push({
            ref,
            sourceRequestId: binding.sourceRequestId,
            from: original,
            to: binding.value,
        });
    }
    return { payload: next, substitutions };
}
//# sourceMappingURL=replayVariables.js.map