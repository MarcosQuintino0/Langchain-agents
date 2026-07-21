export function registerReservationRoutes(router, reservations) {
  router.get("/reservations/:id", async (request, response) => {
    const reservation = await reservations.findById(request.params.id);
    response.status(reservation ? 200 : 404).json(reservation ?? { code: "NOT_FOUND" });
  });
}
