describe("Jobs API", () => {
  let jobId;

  before(() => {
    cy.request("POST", "/jobs", { name: "job compartilhado" }).then((response) => {
      jobId = response.body.id;
    });
  });

  it("consulta o job criado", () => {
    cy.request("GET", `/jobs/${jobId}`).its("status").should("eq", 200);
  });

  it("inicia o job pendente", () => {
    cy.request("POST", `/jobs/${jobId}/start`).its("status").should("eq", 200);
  });

  it("finaliza o job em execução", () => {
    cy.request("POST", `/jobs/${jobId}/finish`).its("status").should("eq", 200);
  });

  it("rejeita o cancelamento depois da finalização", () => {
    cy.request({ method: "POST", url: `/jobs/${jobId}/cancel`, failOnStatusCode: false })
      .its("status")
      .should("eq", 409);
  });
});
