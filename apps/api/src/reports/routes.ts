import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  crossCompanyReportRoute,
  dashboardRoute,
  noShowsReportRoute,
  paymentsReportRoute,
  pointsDebtReportRoute,
  pointsLiabilityReportRoute,
  pointsMonthlyReportRoute,
  takingsRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { problem } from "../http/problem.js";
import { mytDay } from "../time.js";
import { readDashboard } from "./dashboard.js";
import { readNoShowsReport } from "./no-shows.js";
import { readPaymentsReport } from "./payments.js";
import { readCrossCompany, readPointsDebt, readPointsLiability, readPointsMonthly } from "./points.js";
import { readTakings } from "./takings.js";

export function reportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock">) {
  // no Branch in the target means every Branch, which only the Owner holds
  const allowed = (c: Context<AppEnv>, report: string, branchId?: string) => {
    const { actor } = c.get("auth");
    return !!actor && can(actor, "reports.view", branchId ? { branchId, report } : { report }).ok;
  };

  app.openapi(dashboardRoute, async (c) => {
    if (!allowed(c, "dashboard")) return problem(c, 403, "forbidden");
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

  app.openapi(paymentsReportRoute, async (c) => {
    const { from, to, branchId } = c.req.valid("query");
    if (!allowed(c, "payments", branchId)) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    const report = await readPaymentsReport(deps.db, { from, to, today: mytDay(now) }, branchId, now);
    if (!report) return problem(c, 404, "not-found");
    return c.json(report, 200);
  });

  app.openapi(noShowsReportRoute, async (c) => {
    const { from, to, branchId } = c.req.valid("query");
    if (!allowed(c, "noShows", branchId)) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    const report = await readNoShowsReport(deps.db, { from, to, today: mytDay(now) }, branchId, now);
    if (!report) return problem(c, 404, "not-found");
    return c.json(report, 200);
  });

  // Points are owed by a Company, not a Branch, so these are the Owner's
  app.openapi(crossCompanyReportRoute, async (c) => {
    if (!allowed(c, "crossCompany")) return problem(c, 403, "forbidden");
    const { from, to } = c.req.valid("query");
    const now = await deps.clock.now();
    return c.json(await readCrossCompany(deps.db, { from, to, today: mytDay(now) }, now), 200);
  });

  app.openapi(pointsMonthlyReportRoute, async (c) => {
    if (!allowed(c, "pointsMonthly")) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    return c.json(await readPointsMonthly(deps.db, c.req.valid("query"), mytDay(now), now), 200);
  });

  app.openapi(pointsLiabilityReportRoute, async (c) => {
    if (!allowed(c, "pointsLiability")) return problem(c, 403, "forbidden");
    return c.json(await readPointsLiability(deps.db, await deps.clock.now()), 200);
  });

  app.openapi(pointsDebtReportRoute, async (c) => {
    if (!allowed(c, "pointsDebt")) return problem(c, 403, "forbidden");
    return c.json(await readPointsDebt(deps.db, await deps.clock.now()), 200);
  });
}
