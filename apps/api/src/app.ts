import { OpenAPIHono } from "@hono/zod-openapi";
import { healthRoute } from "@wg/contract";

export const app = new OpenAPIHono();

app.openapi(healthRoute, (c) => c.json({ status: "ok" as const }, 200));
