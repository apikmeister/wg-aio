import { OpenAPIHono } from "@hono/zod-openapi";
import type { RouteConfig } from "@hono/zod-openapi";
import * as contractExports from "./routes/index.js";

export * from "./routes/index.js";
export * from "./problem.js";
export * from "./enums.js";
export * from "./cache.js";
export * from "./limits.js";

const isRoute = (value: unknown): value is RouteConfig =>
  typeof value === "object" && value !== null && "method" in value && "path" in value && "responses" in value;

// collected automatically so a route can't be left out
export const routes: readonly RouteConfig[] = (Object.values(contractExports) as unknown[]).filter(isRoute);

export type OpenApiDocument = ReturnType<OpenAPIHono["getOpenAPI31Document"]>;

export function buildOpenApiDocument(): OpenApiDocument {
  const registry = new OpenAPIHono();
  for (const route of routes) registry.openAPIRegistry.registerPath(route);
  registry.openAPIRegistry.registerComponent("securitySchemes", "apiKey", {
    type: "apiKey",
    in: "header",
    name: "X-WG-Key",
  });
  registry.openAPIRegistry.registerComponent("securitySchemes", "schedulerKey", { type: "http", scheme: "bearer" });
  return registry.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "WG API", version: "0.0.0" },
  });
}
