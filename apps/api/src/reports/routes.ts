import type { OpenAPIHono } from "@hono/zod-openapi";
import { dashboardRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { problem } from "../http/problem.js";
import { readDashboard } from "./dashboard.js";

export function reportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock">) {
  app.openapi(dashboardRoute, async (c) => {
    const { actor } = c.get("auth");
    // no Branch in the target means every Branch, which only the Owner holds
    if (!actor || !can(actor, "reports.view", { report: "dashboard" }).ok) return problem(c, 403, "forbidden");
    return c.json(await readDashboard(deps.db, await deps.clock.now()), 200);
  });
}
