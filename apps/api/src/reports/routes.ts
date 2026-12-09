import type { OpenAPIHono } from "@hono/zod-openapi";
import { dashboardRoute, takingsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { problem } from "../http/problem.js";
import { mytDay } from "../time.js";
import { readDashboard } from "./dashboard.js";
import { readTakings } from "./takings.js";

export function reportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock">) {
  app.openapi(dashboardRoute, async (c) => {
    const { actor } = c.get("auth");
    // no Branch in the target means every Branch, which only the Owner holds
    if (!actor || !can(actor, "reports.view", { report: "dashboard" }).ok) return problem(c, 403, "forbidden");
    return c.json(await readDashboard(deps.db, await deps.clock.now()), 200);
  });

  app.openapi(takingsRoute, async (c) => {
    const { actor } = c.get("auth");
    const now = await deps.clock.now();
    const { branchId, date = mytDay(now) } = c.req.valid("query");
    const target = { branchId, report: "todaysTakings", isToday: date === mytDay(now) };
    if (!actor || !can(actor, "reports.view", target).ok) return problem(c, 403, "forbidden");
    const takings = await readTakings(deps.db, branchId, date, now);
    if (!takings) return problem(c, 404, "not-found");
    return c.json(takings, 200);
  });
}
