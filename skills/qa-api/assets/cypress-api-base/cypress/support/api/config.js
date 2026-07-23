// Configuração compartilhada do exemplo. Adaptar nomes de env e sinais ao produto real.
export const apiConfig = Object.freeze({
  tokenPadraoEnv: "apiToken",
  tokensPorPerfilEnv: "apiTokens",
  destinosPermitidosEnv: "apiAllowedBaseUrls",
  chavesInternasProibidas: ["stack", "trace", "exception", "stackTrace"],
  padroesInternosProibidos: [
    /\b(?:select|insert|update|delete)\b[\s\S]+\bfrom\b/i,
    /\b(?:NullPointerException|System\.[A-Za-z.]+Exception|Traceback)\b/i,
  ],
});
