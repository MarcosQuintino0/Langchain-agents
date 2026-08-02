// Utilitarios pequenos e sem estado, compartilhados pelos modulos de cobertura.

// Normaliza um endpoint textual ("POST   /recursos/:id ") para forma canonica
// ("POST /recursos/:id"), usada como chave de cruzamento entre tags e manifesto.
export function normalizarEndpoint(valor) {
  return String(valor).trim().replace(/\s+/g, " ");
}

// Escapa texto para insercao segura em HTML.
export function escaparHtml(valor) {
  return String(valor ?? "").replace(
    /[&<>"']/g,
    (caractere) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[caractere],
  );
}
