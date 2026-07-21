// Adapte o perfil e os schemas ao envelope real; estas funções não presumem status possíveis.

import { apiProfile, campoConfirmado, statusConfirmado } from "../api/profile.js";

const temCorpo = (body) => body !== undefined && body !== null && body !== "";
const corpoComoTexto = (body) =>
  !temCorpo(body) ? "" : typeof body === "string" ? body : JSON.stringify(body);

const afirmarSeguro = (condicao, descricao) => {
  // O valor observado pelo Chai é sempre booleano. Assim, uma falha não serializa
  // body, headers, tokens ou stacks no command log/report do runner.
  expect(Boolean(condicao), descricao).to.be.true;
};

const rotuloSeguro = (valor, fallback = "campo configurado") => {
  const texto = String(valor || "").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80);
  return texto || fallback;
};

const lerCaminho = (objeto, caminho) =>
  String(caminho)
    .split(".")
    .reduce((atual, parte) => atual?.[parte], objeto);

export const normalizarChaveInterna = (valor) =>
  String(valor)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toLowerCase();

export const contemChaveNormalizada = (valor, chavesProibidas) => {
  const proibidas = new Set(
    (Array.isArray(chavesProibidas) ? chavesProibidas : [chavesProibidas]).map(
      normalizarChaveInterna,
    ),
  );
  const visitar = (atual) => {
    if (!atual || typeof atual !== "object") return false;
    if (Array.isArray(atual)) return atual.some(visitar);
    return Object.entries(atual).some(
      ([chave, conteudo]) => proibidas.has(normalizarChaveInterna(chave)) || visitar(conteudo),
    );
  };
  return visitar(valor);
};

export const ehMediaTypeJson = (contentType) =>
  /^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|$)/i.test(String(contentType || ""));

export const validarNaoVazaInterno = (response) => {
  const headers = response?.headers && typeof response.headers === "object" ? response.headers : {};
  const headersNormalizados = Object.fromEntries(
    Object.entries(headers).map(([nome, valor]) => [String(nome).toLowerCase(), valor]),
  );

  afirmarSeguro(
    !contemChaveNormalizada(headersNormalizados, [
      ...apiProfile.vazamento.headersProibidos,
      ...apiProfile.vazamento.chavesSensiveis,
    ]),
    "erro não deve expor header interno ou credencial",
  );

  const headersComoTexto = corpoComoTexto(headersNormalizados);
  apiProfile.vazamento.padroesSegredos.forEach((padrao, indice) => {
    afirmarSeguro(
      !padrao.test(headersComoTexto),
      `headers de erro não devem conter segredo (padrão ${indice + 1})`,
    );
  });

  if (!temCorpo(response?.body)) return response;

  const contentType = Object.entries(headers).find(
    ([chave]) => chave.toLowerCase() === "content-type",
  )?.[1];
  const mediaTypeJson = ehMediaTypeJson(contentType);
  afirmarSeguro(mediaTypeJson, "erro com corpo deve usar media type JSON ou +json");
  afirmarSeguro(
    typeof response.body === "object" && !Array.isArray(response.body),
    "erro deve ser objeto JSON, não HTML, texto, array ou stack",
  );

  afirmarSeguro(
    !contemChaveNormalizada(response.body, apiProfile.vazamento.chavesProibidas),
    "erro não deve expor chave de implementação interna",
  );
  afirmarSeguro(
    !contemChaveNormalizada(response.body, apiProfile.vazamento.chavesSensiveis),
    "erro não deve expor chave de credencial ou segredo",
  );

  const corpo = corpoComoTexto(response.body);
  apiProfile.vazamento.padroesProibidos.forEach((padrao, indice) => {
    afirmarSeguro(
      !padrao.test(corpo),
      `erro não deve vazar detalhe interno (padrão ${indice + 1})`,
    );
  });
  apiProfile.vazamento.padroesSegredos.forEach((padrao, indice) => {
    afirmarSeguro(
      !padrao.test(corpo),
      `erro não deve conter segredo (padrão ${indice + 1})`,
    );
  });
  return response;
};

export const validarErroPadrao = (response, statusEsperado, mensagemEsperada) => {
  afirmarSeguro(response.status === statusEsperado, `status do erro deve ser ${statusEsperado}`);
  afirmarSeguro(
    response.body && typeof response.body === "object" && !Array.isArray(response.body),
    "erro contratual deve possuir objeto JSON",
  );
  validarNaoVazaInterno(response);

  const campoStatus = campoConfirmado("erro", "statusField");
  const campoMensagem = campoConfirmado("erro", "messageField");
  afirmarSeguro(
    lerCaminho(response.body, campoStatus) === statusEsperado,
    `${rotuloSeguro(campoStatus)} deve refletir o status HTTP`,
  );
  const mensagemRecebida = lerCaminho(response.body, campoMensagem);
  afirmarSeguro(
    typeof mensagemRecebida === "string" && mensagemRecebida.length > 0,
    `${rotuloSeguro(campoMensagem)} deve ser texto não vazio`,
  );
  if (mensagemEsperada !== undefined) {
    afirmarSeguro(
      mensagemRecebida === mensagemEsperada,
      `${rotuloSeguro(campoMensagem)} deve corresponder ao contrato`,
    );
  }
  return response;
};

export const validarErroDeCampo = (response, campo, mensagemEsperada) => {
  validarErroPadrao(response, statusConfirmado("validacao"));
  const errorsField = campoConfirmado("erro", "errorsField");
  const errorField = campoConfirmado("erro", "errorField");
  const errorMessageField = campoConfirmado("erro", "errorMessageField");
  const erros = lerCaminho(response.body, errorsField);

  afirmarSeguro(
    Array.isArray(erros) && erros.length > 0,
    `${rotuloSeguro(errorsField)} deve identificar os campos inválidos`,
  );
  const erro = Array.isArray(erros)
    ? erros.find((item) => lerCaminho(item, errorField) === campo)
    : undefined;
  afirmarSeguro(Boolean(erro), `erro deve identificar ${rotuloSeguro(campo)}`);
  if (mensagemEsperada !== undefined) {
    afirmarSeguro(
      lerCaminho(erro, errorMessageField) === mensagemEsperada,
      `mensagem de ${rotuloSeguro(campo)} deve corresponder ao contrato`,
    );
  }
  return response;
};

const validarBloqueio = (response, operacao, descricao) => {
  afirmarSeguro(response.status === statusConfirmado(operacao), descricao);
  validarNaoVazaInterno(response);
  return response;
};

export const validarSemAutenticacao = (response) =>
  validarBloqueio(response, "semAutenticacao", "requisição sem autenticação deve ser bloqueada");

export const validarCredencialInvalida = (response) =>
  validarBloqueio(response, "credencialInvalida", "credencial inválida deve ser bloqueada");

export const validarSemPermissao = (response, operacao = "operação") =>
  validarBloqueio(response, "semPermissao", `${operacao} sem permissão deve ser bloqueada`);

export const validarMensagemExata = (response, texto) => {
  validarNaoVazaInterno(response);
  const campoMensagem = campoConfirmado("erro", "messageField");
  afirmarSeguro(
    lerCaminho(response.body, campoMensagem) === texto,
    `${rotuloSeguro(campoMensagem)} deve corresponder ao contrato`,
  );
  return response;
};

export const ErroAssert = Object.freeze({
  padrao: validarErroPadrao,
  deCampo: validarErroDeCampo,
  naoVazaInterno: validarNaoVazaInterno,
  semAutenticacao: validarSemAutenticacao,
  credencialInvalida: validarCredencialInvalida,
  semPermissao: validarSemPermissao,
  mensagemExata: validarMensagemExata,
  validarNaoVazaInterno,
  validarErroPadrao,
  validarErroDeCampo,
  validarSemAutenticacao,
  validarCredencialInvalida,
  validarSemPermissao,
  validarMensagemExata,
});
