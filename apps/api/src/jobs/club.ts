import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { agreedWorkDecideRoute, clubAgreedWorkRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import { agreedWork, job, jobEvent } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { agreedWorkView, latestVersion, lockVersion, namedBookedLines, wasSent } from "./agreed-work.js";
import { fitBayTime } from "./bay-time.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import type { Acting } from "./change.js";

const DECIDED = { agree: "agreed", decline: "declined" } as const;

// someone else's Job looks the same as one that isn't there
export async function ownJob(db: Pick<Db, "select">, c: Context<AppEnv>, id: string, permission: Permission) {
  const [row] = await db.select().from(job).where(eq(job.id, id));
  return row && can(c.get("member"), permission, { customerId: row.customerId }).ok ? row : undefined;
}

// the Customer's side of Agreed Work
export function clubJobRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  const view = async (row: typeof job.$inferSelect) => ({
    jobId: row.id,
    jobCode: row.code,
    ...(await agreedWorkView(db, row)),
    bookedLines: await namedBookedLines(db, row.bookingId),
    damageNotes: row.damageNotes,
  });

  app.openapi(clubAgreedWorkRoute, async (c) => {
    const row = await ownJob(db, c, c.req.valid("param").id, "club.view");
    if (!row) return problem(c, 404, "not-found");
    return c.json(await view(row), 200);
  });

  app.openapi(agreedWorkDecideRoute, async (c) => {
    const { id, version } = c.req.valid("param");
    const { decision } = c.req.valid("json");
    const row = await ownJob(db, c, id, "agreedWork.decide");
    if (!row) return problem(c, 404, "not-found");
    // only the newest version, and only once it has been sent
    const latest = await latestVersion(db, row.id);
    const open = latest?.version === version && latest.status === "proposed" && (await wasSent(db, row.id, version));
    if (!open) return problem(c, 409, "agreed-work-closed");

    const acting: Acting = { actorId: c.get("member").id, record: actorAudit(c, audit, row), now: await clock.now() };
    const status = DECIDED[decision];
    const conflict = await commitOrConflict(db, async (tx) => {
      if (!(await lockVersion(tx, latest.id, "proposed"))) throw new Conflict("agreed-work-closed");
      await tx
        .update(agreedWork)
        .set({ status, approval: decision === "agree" ? "in_app" : null, decidedAt: acting.now })
        .where(eq(agreedWork.id, latest.id));
      await tx
        .insert(jobEvent)
        .values(timelineRow(row.id, acting, { kind: "agreed_work", data: { action: decision, version } }));
      await acting.record(
        {
          action: `agreed_work.${decision}`,
          targetType: "job",
          targetId: row.id,
          before: { version, status: "proposed" },
          after: { version, status, totalSen: latest.totalSen },
        },
        tx,
      );
      if (decision === "agree") await fitBayTime(tx, row, latest.id, acting);
    });
    if (conflict) return problem(c, 409, conflict);
    return c.json(await view(row), 200);
  });
}
