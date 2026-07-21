// Perfil contratual do produto. Confirme cada valor nulo com uma fonte normativa aprovada.
// Não substitua valores desconhecidos por listas de status possíveis ou mensagens genéricas.

export const apiProfile = Object.freeze({
  produto: "__CONFIRMAR_NOME_PRODUTO__",
  env: Object.freeze({
    apiBaseUrl: "QA_API_BASE_URL",
    loginUrl: "QA_API_LOGIN_URL",
    tokenInvalido: "QA_API_INVALID_TOKEN",
    usuario: "QA_API_USER",
    senha: "QA_API_PASSWORD",
    usuarioSemPermissao: "QA_API_RESTRICTED_USER",
    senhaSemPermissao: "QA_API_RESTRICTED_PASSWORD",
  }),
  auth: Object.freeze({
    enabled: null,
    loginPath: null,
    loginMethod: null,
    userField: null,
    passwordField: null,
    headerName: null,
    scheme: null,
    tokenBodyPath: null,
  }),
  status: Object.freeze({
    login: null,
    criar: null,
    buscar: null,
    atualizar: null,
    excluir: null,
    listar: null,
    validacao: null,
    recursoInexistente: null,
    semAutenticacao: null,
    credencialInvalida: null,
    semPermissao: null,
  }),
  erro: Object.freeze({
    statusField: null,
    messageField: null,
    errorsField: null,
    errorField: null,
    errorMessageField: null,
  }),
  recurso: Object.freeze({
    idField: null,
    businessField: null,
    validationField: null,
  }),
  paginacao: Object.freeze({
    tipo: null,
    itemsKey: null,
    totalKey: null,
    sizeKey: null,
    pageKey: null,
  }),
  vazamento: Object.freeze({
    // Adapte esta política ao produto. Estes headers carregam credenciais ou revelam
    // detalhes de framework e não devem aparecer em respostas de erro públicas.
    headersProibidos: Object.freeze([
      "authorization",
      "proxy-authorization",
      "cookie",
      "set-cookie",
      "x-powered-by",
      "x-aspnet-version",
      "x-runtime",
    ]),
    chavesSensiveis: Object.freeze([
      "authorization",
      "proxyAuthorization",
      "cookie",
      "setCookie",
      "password",
      "senha",
      "secret",
      "clientSecret",
      "accessToken",
      "refreshToken",
      "idToken",
      "token",
      "apiKey",
      "xApiKey",
      "credential",
      "jwt",
    ]),
    chavesProibidas: Object.freeze([
      "stack",
      "stackTrace",
      "trace",
      "exception",
      "innerException",
      "sqlState",
    ]),
    padroesProibidos: Object.freeze([
      /Traceback/i,
      /NullPointerException/i,
      /SQLException/i,
      /System\.NullReferenceException/i,
    ]),
    padroesSegredos: Object.freeze([
      /\bBearer\s+[^\s,'"}]+/i,
      /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/,
      /(?:password|senha|secret|token|api[_-]?key)\s*[=:]\s*[^\s,;"'}]+/i,
    ]),
  }),
});

const naoConfirmado = (valor) =>
  valor === null ||
  valor === undefined ||
  (typeof valor === "string" &&
    (valor.trim() === "" || valor.includes("__CONFIRMAR_")));

const falharPerfil = (caminho, requisito) => {
  throw new Error(`[qa-api] Confirme ${caminho}: ${requisito}.`);
};

export const exigirConfirmado = (valor, caminho) => {
  if (naoConfirmado(valor)) {
    falharPerfil(caminho, "valor obrigatório não configurado");
  }
  return valor;
};

export const exigirTextoConfirmado = (valor, caminho) => {
  const confirmado = exigirConfirmado(valor, caminho);
  if (typeof confirmado !== "string" || confirmado.trim() === "") {
    falharPerfil(caminho, "texto não vazio");
  }
  return confirmado;
};

export const booleanConfirmado = (valor, caminho) => {
  const confirmado = exigirConfirmado(valor, caminho);
  if (typeof confirmado !== "boolean") falharPerfil(caminho, "booleano true ou false");
  return confirmado;
};

export const statusHttpConfirmado = (valor, caminho) => {
  const status = exigirConfirmado(valor, caminho);
  if (!Number.isInteger(status) || status < 100 || status > 599) {
    falharPerfil(caminho, "inteiro HTTP entre 100 e 599");
  }
  return status;
};

export const statusConfirmado = (operacao) =>
  statusHttpConfirmado(apiProfile.status[operacao], `status.${operacao}`);

export const metodoHttpConfirmado = (valor, caminho) => {
  const metodo = exigirTextoConfirmado(valor, caminho).toUpperCase();
  if (!new Set(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]).has(metodo)) {
    falharPerfil(caminho, "método HTTP reconhecido");
  }
  return metodo;
};

export const nomeHeaderConfirmado = (valor, caminho) => {
  const header = exigirTextoConfirmado(valor, caminho);
  if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(header)) {
    falharPerfil(caminho, "nome de header HTTP válido");
  }
  return header;
};

export const urlAbsolutaConfirmada = (valor, caminho) => {
  const url = exigirTextoConfirmado(valor, caminho);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    falharPerfil(caminho, "URL absoluta HTTP(S)");
  }
  if (!new Set(["http:", "https:"]).has(parsed.protocol)) {
    falharPerfil(caminho, "URL absoluta HTTP(S)");
  }
  return url;
};

export const rotaConfirmada = (valor, caminho) => {
  const rota = exigirTextoConfirmado(valor, caminho);
  if (!rota.startsWith("/")) falharPerfil(caminho, "path relativo iniciado por /");
  return rota;
};

export const campoConfirmado = (grupo, campo) =>
  exigirTextoConfirmado(apiProfile[grupo]?.[campo], `${grupo}.${campo}`);

export const paginacaoPorPaginaNumericaConfirmada = () => {
  const tipo = exigirTextoConfirmado(apiProfile.paginacao.tipo, "paginacao.tipo");
  if (tipo !== "pagina-numerica") {
    falharPerfil(
      "paginacao.tipo",
      'valor "pagina-numerica" para usar este helper; escolha outro asset para cursor/links',
    );
  }
  return tipo;
};
