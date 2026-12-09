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
import type { Target } from "../auth/permissions.js";
import { problem } from "../http/problem.js";
import { mytDay } from "../time.js";
import { readDashboard } from "./dashboard.js";
import { readNoShowsReport } from "./no-shows.js";
import { readPaymentsReport } from "./payments.js";
import { readCrossCompany, readPointsDebt, readPointsLiability, readPointsMonthly } from "./points.js";
import { readTakings } from "./takings.js";

// each Report's one name, for the permission check and the export's audit entry alike
export type ReportName =
  "payments" | "no-shows" | "cross-company" | "points-monthly" | "points-liability" | "points-debt";

// no Branch in the target means every Branch, which only the Owner holds
export const reportTarget = (report: ReportName | "dashboard", branchId?: string): Target =>
  branchId ? { report, branchId } : { report };

export function reportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock">) {
  const allowed = (c: Context<AppEnv>, target: Target) => {
    const { actor } = c.get("auth");
    return !!actor && can(actor, "reports.view", target).ok;
  };

  app.openapi(dashboardRoute, async (c) => {
    if (!allowed(c, reportTarget("dashboard"))) return problem(c, 403, "forbidden");
    return c.json(await readDashboard(deps.db, await deps.clock.now()), 200);
  });

  app.openapi(takingsRoute, async (c) => {
    const now = await deps.clock.now();
    const { branchId, date = mytDay(now) } = c.req.valid("query");
    if (!allowed(c, { branchId, report: "todaysTakings", isToday: date === mytDay(now) })) {
      return problem(c, 403, "forbidden");
    }
    const takings = await readTakings(deps.db, branchId, date, now);
    if (!takings) return problem(c, 404, "not-found");
    return c.json(takings, 200);
  });

  app.openapi(paymentsReportRoute, async (c) => {
    const { from, to, branchId } = c.req.valid("query");
    if (!allowed(c, reportTarget("payments", branchId))) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    const report = await readPaymentsReport(deps.db, { from, to, today: mytDay(now) }, branchId, now);
    if (!report) return problem(c, 404, "not-found");
    return c.json(report, 200);
  });

  app.openapi(noShowsReportRoute, async (c) => {
    const { from, to, branchId } = c.req.valid("query");
    if (!allowed(c, reportTarget("no-shows", branchId))) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    const report = await readNoShowsReport(deps.db, { from, to, today: mytDay(now) }, branchId, now);
    if (!report) return problem(c, 404, "not-found");
    return c.json(report, 200);
  });

  // Points are owed by a Company, not a Branch, so these are the Owner's
  app.openapi(crossCompanyReportRoute, async (c) => {
    if (!allowed(c, reportTarget("cross-company"))) return problem(c, 403, "forbidden");
    const { from, to } = c.req.valid("query");
    const now = await deps.clock.now();
    return c.json(await readCrossCompany(deps.db, { from, to, today: mytDay(now) }, now), 200);
  });

  app.openapi(pointsMonthlyReportRoute, async (c) => {
    if (!allowed(c, reportTarget("points-monthly"))) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    return c.json(await readPointsMonthly(deps.db, c.req.valid("query"), mytDay(now), now), 200);
  });

  app.openapi(pointsLiabilityReportRoute, async (c) => {
    if (!allowed(c, reportTarget("points-liability"))) return problem(c, 403, "forbidden");
    return c.json(await readPointsLiability(deps.db, await deps.clock.now()), 200);
  });

  app.openapi(pointsDebtReportRoute, async (c) => {
    if (!allowed(c, reportTarget("points-debt"))) return problem(c, 403, "forbidden");
    return c.json(await readPointsDebt(deps.db, await deps.clock.now()), 200);
  });
}
