export function registerCatalogRoutes(router, catalog) {
  router.get("/catalog/items", async (request, response) => {
    response.status(200).json(await catalog.list({ limit: request.query.limit }));
  });

  router.get("/catalog/items/:id", async (request, response) => {
    const item = await catalog.findById(request.params.id);
    response.status(item ? 200 : 404).json(item ?? { code: "ITEM_NOT_FOUND", message: "Item not found" });
  });
}
