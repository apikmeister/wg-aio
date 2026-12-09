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
import { reportTarget } from "./routes.js";
import type { ReportName } from "./routes.js";

type Export = {
  report: ReportName;
  query: { from: string; to: string; branchId?: string | undefined };
  // the range's last MYT day, which has to be rolled up already
  lastDay: string;
  make: (now: Date, today: string) => Promise<{ csv: string; rows: number } | null>;
};

// the Owner's, finished days only so it all comes from the rollups, and every one audited
export function reportExportRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db" | "clock" | "audit">) {
  async function exported(c: Context<AppEnv>, { report, query, lastDay, make }: Export) {
    const { actor } = c.get("auth");
    if (!actor || !can(actor, "reports.export", reportTarget(report, query.branchId)).ok) {
      return problem(c, 403, "forbidden");
    }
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
    const query = c.req.valid("query");
    return exported(c, {
      report: "payments",
      query,
      lastDay: query.to,
      make: async (now, today) => {
        const r = await readPaymentsReport(deps.db, { ...query, today }, query.branchId, now);
        return r && paymentsCsv(r);
      },
    });
  });

  app.openapi(noShowsExportRoute, (c) => {
    const query = c.req.valid("query");
    return exported(c, {
      report: "no-shows",
      query,
      lastDay: query.to,
      make: async (now, today) => {
        const r = await readNoShowsReport(deps.db, { ...query, today }, query.branchId, now);
        return r && noShowsCsv(r);
      },
    });
  });

  app.openapi(crossCompanyExportRoute, (c) => {
    const query = c.req.valid("query");
    return exported(c, {
      report: "cross-company",
      query,
      lastDay: query.to,
      make: async (now, today) => crossCompanyCsv(await readCrossCompany(deps.db, { ...query, today }, now)),
    });
  });

  app.openapi(pointsMonthlyExportRoute, (c) => {
    const query = c.req.valid("query");
    return exported(c, {
      report: "points-monthly",
      query,
      lastDay: lastDayOf(query.to),
      make: async (now, today) => pointsMonthlyCsv(await readPointsMonthly(deps.db, query, today, now)),
    });
  });
}
