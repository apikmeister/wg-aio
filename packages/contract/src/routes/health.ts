import { createRoute, z } from "@hono/zod-openapi";

export const HealthResponse = z.strictObject({ status: z.enum(["ok"]) }).openapi("HealthResponse");

export const healthRoute = createRoute({
  method: "get",
  path: "/api/internal/health",
  summary: "Backend liveness check",
  responses: {
    200: { description: "The backend is up", content: { "application/json": { schema: HealthResponse } } },
  },
});
