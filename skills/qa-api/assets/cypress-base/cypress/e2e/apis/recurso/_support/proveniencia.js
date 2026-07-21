// Estado puro e testável de proveniência. Nenhum ID observado autoriza DELETE sem
// uma consulta que correlacione a mesma chave exclusiva da tentativa.

const idValido = (id) =>
  (typeof id === "string" && id.trim() !== "") ||
  (typeof id === "number" && Number.isFinite(id));

export const criarRastreadorDeTentativas = ({ chaveValida }) => {
  if (typeof chaveValida !== "function") {
    throw new TypeError("[qa-api] chaveValida deve ser uma função.");
  }

  const pendentes = new Set();
  const candidatosPorTentativa = new Map();
  const comprovadosPorId = new Map();

  const exigirPendente = (tentativa) => {
    if (!tentativa || !pendentes.has(tentativa)) {
      throw new Error("[qa-api] Tentativa de criação sem proveniência desta execução.");
    }
    return tentativa;
  };

  const preparar = (chave) => {
    if (!chaveValida(chave)) {
      throw new Error(
        "[qa-api] A criação deve usar chave única gerada para esta execução antes de habilitar cleanup.",
      );
    }
    const tentativa = Object.freeze({ chave });
    pendentes.add(tentativa);
    candidatosPorTentativa.set(tentativa, new Set());
    return tentativa;
  };

  const observar = (tentativa, id) => {
    exigirPendente(tentativa);
    if (idValido(id)) candidatosPorTentativa.get(tentativa).add(id);
    return id;
  };

  const comprovar = (tentativa, { id, chave }) => {
    exigirPendente(tentativa);
    if (!idValido(id) || chave !== tentativa.chave) return false;
    const comprovadoExistente = comprovadosPorId.get(id);
    if (comprovadoExistente && comprovadoExistente.tentativa !== tentativa) {
      throw new Error("[qa-api] O mesmo ID foi correlacionado a tentativas diferentes.");
    }
    const comprovado = Object.freeze({ id, tentativa });
    comprovadosPorId.set(id, comprovado);
    // A consulta por chave é a fonte de verdade: descarte ID ausente ou errado do POST.
    candidatosPorTentativa.set(tentativa, new Set([id]));
    return true;
  };

  const concluirAusente = (tentativa) => {
    exigirPendente(tentativa);
    for (const [id, comprovado] of comprovadosPorId) {
      if (comprovado.tentativa === tentativa) comprovadosPorId.delete(id);
    }
    candidatosPorTentativa.delete(tentativa);
    pendentes.delete(tentativa);
  };

  const removerComprovado = (tentativa, id) => {
    exigirPendente(tentativa);
    if (comprovadosPorId.get(id)?.tentativa !== tentativa) {
      throw new Error("[qa-api] Tentativa não corresponde ao recurso removido.");
    }
    comprovadosPorId.delete(id);
    candidatosPorTentativa.delete(tentativa);
    pendentes.delete(tentativa);
  };

  return Object.freeze({
    preparar,
    exigirPendente,
    observar,
    comprovar,
    concluirAusente,
    removerComprovado,
    tentativasPendentes: () => [...pendentes],
    recursosComprovados: () => [...comprovadosPorId.values()],
    candidatosDaTentativa: (tentativa) => [...(candidatosPorTentativa.get(tentativa) || [])],
  });
};
