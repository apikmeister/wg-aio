import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import type { Config, DemoConfig } from "../config.js";
import { accessRoutes } from "./access.js";
import { panelRoutes } from "./panel.js";
import { createDemoReset } from "./reset.js";

export function demoRoutes(app: OpenAPIHono<AppEnv>, config: Config, demo: DemoConfig, deps: Deps) {
  const kit = createAuthKit(config, deps);
  const reset =
    deps.demoReset ??
    createDemoReset({
      databaseUrl: demo.resetDatabaseUrl,
      personaPassword: demo.personaPassword,
      ipSalt: config.ipHashSalt,
      realNow: deps.clock.realNow,
    });
  accessRoutes(app, kit, demo);
  panelRoutes(app, kit, demo, reset);
}
