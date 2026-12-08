import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import { listingRoutes } from "./listings.js";

// Listings, Enquiries and recording a car sale
export function showroomRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  listingRoutes(app, deps);
}
