describe("Orders API", () => {
  it("gets an existing order", () => {
    cy.request({
      method: "GET",
      url: "/orders/order-42",
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.eq(200);
    });
  });

  it("returns not found", () => {
    cy.request({
      method: "GET",
      url: "/orders/missing",
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.eq(404);
    });
  });
});
