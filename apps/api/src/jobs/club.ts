import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { agreedWorkDecideRoute, clubAgreedWorkRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { bookingAudit } from "../bookings/audit.js";
import { agreedWork, job, jobEvent } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { agreedWorkView, latestVersion, lockVersion, wasSent } from "./agreed-work.js";

const DECIDED = { agree: "agreed", decline: "declined" } as const;

// the Customer's side of Agreed Work
export function clubJobRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  // someone else's Job looks the same as one that isn't there
  async function ownJob(c: Context<AppEnv>, id: string, permission: Permission) {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    return row && can(c.get("member"), permission, { customerId: row.customerId }).ok ? row : undefined;
  }

  const view = async (row: typeof job.$inferSelect) => ({
    jobId: row.id,
    jobCode: row.code,
    ...(await agreedWorkView(db, row)),
  });

  app.openapi(clubAgreedWorkRoute, async (c) => {
    const row = await ownJob(c, c.req.valid("param").id, "club.view");
    if (!row) return problem(c, 404, "not-found");
    return c.json(await view(row), 200);
  });

  app.openapi(agreedWorkDecideRoute, async (c) => {
    const { id, version } = c.req.valid("param");
    const { decision } = c.req.valid("json");
    const row = await ownJob(c, id, "agreedWork.decide");
    if (!row) return problem(c, 404, "not-found");
    // only the newest version, and only once it has been sent
    const latest = await latestVersion(db, row.id);
    const open = latest?.version === version && latest.status === "proposed" && (await wasSent(db, row.id, version));
    if (!open) return problem(c, 409, "agreed-work-closed");

    const now = await clock.now();
    const memberId = c.get("member").id;
    const record = bookingAudit(c, audit, row);
    const status = DECIDED[decision];
    const decided = await db.transaction(async (tx) => {
      if (!(await lockVersion(tx, latest.id, "proposed"))) return false;
      await tx
        .update(agreedWork)
        .set({ status, approval: decision === "agree" ? "in_app" : null, decidedAt: now })
        .where(eq(agreedWork.id, latest.id));
      await tx.insert(jobEvent).values({
        jobId: row.id,
        kind: "agreed_work",
        byLoginId: memberId,
        at: now,
        data: { action: decision, version },
      });
      await record(
        {
          action: `agreed_work.${decision}`,
          targetType: "job",
          targetId: row.id,
          before: { version, status: "proposed" },
          after: { version, status, totalSen: latest.totalSen },
        },
        tx,
      );
      return true;
    });
    if (!decided) return problem(c, 409, "agreed-work-closed");
    return c.json(await view(row), 200);
  });
}
