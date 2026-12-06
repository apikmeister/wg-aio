import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import type { Config } from "../config.js";
import { accessRoutes } from "./access.js";
import { panelRoutes } from "./panel.js";

export function demoRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  // registered either way; with Demo Mode off the area answers 404 first
  const kit = createAuthKit(config, deps);
  accessRoutes(app, kit, config.demo);
  panelRoutes(app, kit, config.demo);
}
