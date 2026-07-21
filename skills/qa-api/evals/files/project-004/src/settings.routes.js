export function registerSettingsRoutes(router, settings, requireAuth) {
  router.get("/settings/maintenance-mode", requireAuth, async (_request, response) => {
    response.status(200).json(await settings.getMaintenanceMode());
  });

  router.put("/settings/maintenance-mode", requireAuth, async (request, response) => {
    const value = await settings.setMaintenanceMode(request.body.enabled);
    response.status(200).json(value);
  });
}
