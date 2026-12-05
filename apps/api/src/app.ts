// The backend app (ADR 0006). Ticket 02 adds the API-key middleware, site binding, errors and the audit writer.
import { OpenAPIHono } from "@hono/zod-openapi";
import { healthRoute } from "@wg/contract";

export const app = new OpenAPIHono();

app.openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200));
