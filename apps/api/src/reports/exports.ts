import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import {
  crossCompanyExportRoute,
  noShowsExportRoute,
  paymentsExportRoute,
  pointsMonthlyExportRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { mytDay } from "../time.js";
import { crossCompanyCsv, noShowsCsv, paymentsCsv, pointsMonthlyCsv } from "./csv.js";
import { readNoShowsReport } from "./no-shows.js";
import { readPaymentsReport } from "./payments.js";
import { lastDayOf, readCrossCompany, readPointsMonthly } from "./points.js";

type Made = { csv: string; rows: number };
type Query = { from: string; to: string; branchId?: string | undefined };

// the Owner's, finished days only so it all comes from the rollups, and every one audited
export function reportExportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock" | "audit">) {
  async function exported(
    c: Context<AppEnv>,
    report: string,
    query: Query,
    lastDay: string,
    make: (now: Date, today: string) => Promise<Made | null>,
  ) {
    const { actor } = c.get("auth");
    if (!actor || !can(actor, "reports.export", {}).ok) return problem(c, 403, "forbidden");
    const now = await deps.clock.now();
    const today = mytDay(now);
    if (lastDay >= today) return problem(c, 422, "not-rolled-up");
    const made = await make(now, today);
    if (!made) return problem(c, 404, "not-found");

    const record = actorAudit(c, deps.audit, { branchId: query.branchId ?? null, customerId: null });
    await record(
      { action: "report.export", targetType: "report", targetId: null, after: { report, ...query, rows: made.rows } },
      deps.db,
    );
    return c.body(made.csv, 200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="wg-${report}-${query.from}-to-${query.to}.csv"`,
    });
  }

  app.openapi(paymentsExportRoute, (c) => {
    const q = c.req.valid("query");
    return exported(c, "payments", q, q.to, async (now, today) => {
      const r = await readPaymentsReport(deps.db, { from: q.from, to: q.to, today }, q.branchId, now);
      return r && paymentsCsv(r);
    });
  });

  app.openapi(noShowsExportRoute, (c) => {
    const q = c.req.valid("query");
    return exported(c, "no-shows", q, q.to, async (now, today) => {
      const r = await readNoShowsReport(deps.db, { from: q.from, to: q.to, today }, q.branchId, now);
      return r && noShowsCsv(r);
    });
  });

  app.openapi(crossCompanyExportRoute, (c) => {
    const q = c.req.valid("query");
    return exported(c, "cross-company", q, q.to, async (now, today) =>
      crossCompanyCsv(await readCrossCompany(deps.db, { from: q.from, to: q.to, today }, now)),
    );
  });

  app.openapi(pointsMonthlyExportRoute, (c) => {
    const q = c.req.valid("query");
    return exported(c, "points-monthly", q, lastDayOf(q.to), async (now, today) =>
      pointsMonthlyCsv(await readPointsMonthly(deps.db, q, today, now)),
    );
  });
}
