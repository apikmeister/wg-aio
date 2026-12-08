import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { buyerRoutes } from "./buyers.js";
import { enquiryRoutes } from "./enquiries.js";
import { listingRoutes } from "./listings.js";
import { saleRoutes } from "./sales.js";

// Listings, Enquiries and recording a car sale
export function showroomRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  listingRoutes(app, deps);
  enquiryRoutes(app, config, deps);
  buyerRoutes(app, deps);
  saleRoutes(app, config, deps);
}
