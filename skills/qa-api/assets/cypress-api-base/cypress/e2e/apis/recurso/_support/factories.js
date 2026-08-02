// Factories de entrada do recurso. Não executar requests nem simular entidades persistidas.
const PREFIXO = "qa-api-recurso";

const identificadorUnico = () => `${Date.now()}-${Cypress._.random(100000, 999999)}`;

const valido = (sobrescritas = {}) => ({
  nome: `${PREFIXO}-${identificadorUnico()}`,
  descricao: "massa criada por teste automatizado",
  ...sobrescritas,
});

const semCampo = (campo, sobrescritas = {}) => {
  const payload = valido(sobrescritas);
  delete payload[campo];
  return payload;
};

const comCampo = (campo, valor, sobrescritas = {}) => valido({ ...sobrescritas, [campo]: valor });

const textoComTamanho = (tamanho, caractere = "a") => {
  if (!Number.isInteger(tamanho) || tamanho < 0) {
    throw new Error(`Tamanho inválido para massa de teste: ${String(tamanho)}`);
  }
  return caractere.repeat(tamanho);
};

const arquivoTexto = () => {
  const nome = `${PREFIXO}-${identificadorUnico()}.txt`;
  return {
    nome,
    mediaType: "text/plain",
    bytes: Cypress.Buffer.from(`conteúdo verificável de ${nome}`, "utf8"),
  };
};

export const RecursoFactory = Object.freeze({
  valido,
  semCampo,
  comCampo,
  textoComTamanho,
  arquivoTexto,
});
