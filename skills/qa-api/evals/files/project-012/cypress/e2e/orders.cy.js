describe("Orders API", () => {
  it("gets an existing order @contrato", () => {
    cy.request({
      method: "GET",
      url: "/orders/order-42",
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.eq(200);
    });
  });
});
