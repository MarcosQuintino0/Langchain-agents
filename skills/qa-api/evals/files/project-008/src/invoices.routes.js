export function registerInvoiceRoutes(router, invoices) {
  router.post("/invoices", async (request, response) => {
    const created = await invoices.create(request.body);
    response.status(200).json(created);
  });
}
