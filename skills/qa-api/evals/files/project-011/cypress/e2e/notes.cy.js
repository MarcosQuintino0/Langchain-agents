describe("Notes API", () => {
  afterEach(() => {
    cy.request({
      method: "DELETE",
      url: "/notes?prefix=qa-eval-",
      failOnStatusCode: false,
    });
  });

  it("creates a note", () => {
    const payload = {
      title: "Evaluation note",
      externalKey: `qa-eval-${Date.now()}`,
    };

    cy.request({
      method: "POST",
      url: "/notes",
      body: payload,
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.be.oneOf([200, 201]);
    });
  });

  it("rejects a note without title", () => {
    cy.request({
      method: "POST",
      url: "/notes",
      body: { externalKey: `qa-eval-${Date.now()}` },
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.eq(400);
    });
  });
});
