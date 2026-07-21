describe("Payments API", () => {
  it("returns an internal error for a broken provider", () => {
    cy.request({
      method: "GET",
      url: "/payments/broken-provider",
      failOnStatusCode: false,
    }).then((response) => {
      expect(response.status).to.eq(500);
    });
  });
});
