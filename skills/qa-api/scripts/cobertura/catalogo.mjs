// Catalogo das 12 categorias de teste (CAT-01..12).
//
// Fonte canonica: skills/qa-api/references/catalogo-de-testes.md. Aqui ficam apenas
// os identificadores estaveis e um nome/descricao curtos para o relatorio; a definicao
// completa de cada categoria (quando aplicar, cenarios obrigatorios) vive na referencia.
//
// Este modulo e importado tanto pelo gerador de relatorio (qa-cobertura) quanto pelo
// gate do manifesto (validar-suite-gerada), garantindo uma unica fonte das 12 categorias.

export const CATS = Object.freeze(
  Array.from({ length: 12 }, (_, index) => `CAT-${String(index + 1).padStart(2, "0")}`),
);

// Conjunto para checagem rapida de validade (usado pelo gate e pelo parser de tags).
export const CATS_SET = Object.freeze(new Set(CATS));

// id -> [nome, descricaoCurta]. Alimenta o glossario "O que e cada categoria" e o
// atributo title das colunas da matriz.
export const CAT_INFO = Object.freeze({
  "CAT-01": ["Fluxo principal e resposta", "O caminho válido de cada endpoint: status, corpo, tipos, valores e estado esperados."],
  "CAT-02": ["Ausência, nulidade e campos opcionais", "Remover campo obrigatório, enviar null, omitir opcional e confirmar o default."],
  "CAT-03": ["Tipo, formato e valores permitidos", "Tipo incompatível, formato inválido (UUID, data), valor fora de enum ou padrão."],
  "CAT-04": ["Limites", "Fronteiras de mínimo, máximo, comprimento e tamanho — dentro e fora."],
  "CAT-05": ["Entrada e transporte inválidos", "Body malformado, escalar, array, Content-Type/método incorreto, campo desconhecido."],
  "CAT-06": ["Recurso ou relacionamento inexistente", "Identificador ausente do recurso alvo ou de uma entidade referenciada."],
  "CAT-07": ["Regras de negócio e transições", "Transições permitidas e proibidas, unicidade, cálculos e tabelas de decisão."],
  "CAT-08": ["Autenticação, autorização e isolamento", "Sem ou com credencial, permissões, ownership, tenant e não vazamento."],
  "CAT-09": ["Campos controlados pelo servidor", "Tentar sobrescrever id, status, papel, dono, auditoria ou valor calculado."],
  "CAT-10": ["Listagem, filtros, ordenação e paginação", "Coleção, filtros, ordem, página ou cursor, metadados e isolamento."],
  "CAT-11": ["Repetição, idempotência e concorrência", "Repetir a operação ou a chave e confirmar que não surgiu efeito duplicado."],
  "CAT-12": ["Upload e download", "Arquivo válido ou inválido, tamanho na fronteira, bytes e headers do download."],
});

// Nome curto de uma categoria (ou o proprio id se desconhecida).
export function nomeCategoria(cat) {
  return CAT_INFO[cat] ? CAT_INFO[cat][0] : cat;
}
