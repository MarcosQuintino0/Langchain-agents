// O Material for MkDocs troca o conteúdo das páginas sem recarregar o site.
// Por isso, os diagramas precisam ser renderizados toda vez que uma página abre.
document$.subscribe(async () => {
  mermaid.initialize({
    startOnLoad: false,
    theme: document.body.getAttribute("data-md-color-scheme") === "slate"
      ? "dark"
      : "default",
    securityLevel: "strict"
  });

  await mermaid.run({
    nodes: document.querySelectorAll(".mermaid")
  });
});
