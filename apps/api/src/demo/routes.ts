import type { OpenAPIHono } from "@hono/zod-openapi";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import type { Config, DemoConfig } from "../config.js";
import { removeUnusedPhotos } from "../uploads/cleanup.js";
import { accessRoutes } from "./access.js";
import { panelRoutes } from "./panel.js";
import { createDemoReset } from "./reset.js";
import type { DemoReset } from "./reset.js";

export function demoRoutes(app: OpenAPIHono<AppEnv>, config: Config, demo: DemoConfig, deps: Deps) {
  const kit = createAuthKit(config, deps);
  const rebuild =
    deps.demoReset ??
    createDemoReset({
      databaseUrl: demo.resetDatabaseUrl,
      personaPassword: demo.personaPassword,
      authSecret: config.authSecret,
      ipSalt: config.ipHashSalt,
      realNow: deps.clock.realNow,
    });
  const reset: DemoReset = async (ctx) => {
    const started = deps.clock.realNow();
    const outcome = await rebuild(ctx);
    // leftover files only cost space, so a failed sweep doesn't fail the reset
    if (outcome.ok) {
      await removeUnusedPhotos(deps, started).catch((err: unknown) =>
        console.error(`photo sweep failed: ${err instanceof Error ? err.name : "unknown error"}`),
      );
    }
    return outcome;
  };
  accessRoutes(app, kit, demo);
  panelRoutes(app, kit, demo, reset);
}
