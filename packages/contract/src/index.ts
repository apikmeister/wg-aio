// The REST contract between apps/api and apps/web (ADR 0006).
// Every route is declared here once; the backend implements it, and the OpenAPI document and typed client are generated from it.
import { OpenAPIHono } from "@hono/zod-openapi";
import type { RouteConfig } from "@hono/zod-openapi";
import * as contractExports from "./routes/index.js";

export * from "./routes/index.js";

const isRoute = (value: unknown): value is RouteConfig =>
  typeof value === "object" && value !== null && "method" in value && "path" in value && "responses" in value;

/** Every route the contract exports, collected automatically so none can be left out of the document. */
export const routes: readonly RouteConfig[] = (Object.values(contractExports) as unknown[]).filter(isRoute);

export type OpenApiDocument = ReturnType<OpenAPIHono["getOpenAPI31Document"]>;

export function buildOpenApiDocument(): OpenApiDocument {
  const registry = new OpenAPIHono();
  for (const route of routes) registry.openAPIRegistry.registerPath(route);
  return registry.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "WG API", version: "0.0.0" },
  });
}
