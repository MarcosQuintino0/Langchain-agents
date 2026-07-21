// O Material for MkDocs troca o conteúdo das páginas sem recarregar o site.
// Por isso, os diagramas precisam ser renderizados toda vez que uma página abre.
document$.subscribe(async () => {
  const temaEscuro = document.body.getAttribute("data-md-color-scheme") === "slate";

  mermaid.initialize({
    startOnLoad: false,
    theme: temaEscuro ? "dark" : "default",
    securityLevel: "strict",
    gitGraph: {
      mainBranchName: "master",
      rotateCommitLabel: false,
      showBranches: true,
      showCommitLabel: true
    },
    themeCSS: `
      .branch-label1,
      .branch-label1 text,
      .branch-label1 tspan,
      .branch-label2,
      .branch-label2 text,
      .branch-label2 tspan {
        color: #18212f !important;
        fill: #18212f !important;
      }
    `,
    themeVariables: {
      // Mantém a identidade colorida do GitGraph, mas garante contraste AA nos rótulos.
      git0: "#3137c9",
      git1: "#f4df3b",
      git2: "#91dc3f",
      git3: "#2563c7",
      gitBranchLabel0: "#ffffff",
      gitBranchLabel1: "#18212f",
      gitBranchLabel2: "#18212f",
      gitBranchLabel3: "#ffffff",
      commitLabelColor: "#111827",
      commitLabelBackground: "#f8fafc",
      commitLabelFontSize: "14px",
      tagLabelColor: "#111827",
      tagLabelBackground: "#fef3c7",
      tagLabelBorder: "#d97706",
      tagLabelFontSize: "13px"
    }
  });

  await mermaid.run({
    nodes: document.querySelectorAll(".mermaid")
  });
});
