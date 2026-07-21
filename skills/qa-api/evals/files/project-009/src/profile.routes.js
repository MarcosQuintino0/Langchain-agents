export function registerProfileRoutes(router, profiles, requireAuth) {
  router.get("/profile", requireAuth, async (request, response) => {
    response.status(200).json(await profiles.forUser(request.user.id));
  });
}
