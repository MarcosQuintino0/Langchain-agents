export function registerUserRoutes(router, users, requireAuth) {
  router.post("/users", requireAuth, async (request, response) => {
    const created = await users.create(request.body);
    response.status(201).json(created);
  });

  router.get("/users/:id", requireAuth, async (request, response) => {
    const user = await users.findById(request.params.id);
    response.status(user ? 200 : 404).json(user ?? { code: "USER_NOT_FOUND", message: "User not found" });
  });

  router.patch("/users/:id", requireAuth, async (request, response) => {
    const updated = await users.update(request.params.id, request.body);
    response.status(updated ? 200 : 404).json(updated ?? { code: "USER_NOT_FOUND", message: "User not found" });
  });

  router.delete("/users/:id", requireAuth, async (request, response) => {
    const deleted = await users.remove(request.params.id);
    response.sendStatus(deleted ? 204 : 404);
  });
}
