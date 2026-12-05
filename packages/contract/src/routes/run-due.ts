import { createRoute, z } from "@hono/zod-openapi";
import { problemResponse } from "../problem.js";

export const RunDueResponse = z.strictObject({ status: z.enum(["done", "alreadyRunning"]) }).openapi("RunDueResponse");

export const runDueRoute = createRoute({
  method: "post",
  path: "/api/internal/run-due",
  summary: "Run every job that's due. Called by the host's scheduler.",
  security: [{ schedulerKey: [] }],
  responses: {
    200: { description: "Ran", content: { "application/json": { schema: RunDueResponse } } },
    202: { description: "Another run holds the lock", content: { "application/json": { schema: RunDueResponse } } },
    401: problemResponse("Missing or wrong scheduler key"),
  },
});
