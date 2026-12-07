import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { jobAdvanceRoute, jobProblemRoute, myJobRoute, myJobsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { job, jobEvent, photo } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { addDays, iso, mytAt, mytDay } from "../time.js";
import { jobLookup, jobTarget } from "./access.js";
import { freeBayTime } from "./bay-time.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import { detailerJobView } from "./detailer-view.js";
import { sendProblemReported } from "./messages.js";

export function detailerRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, outbox } = deps;
  const jobFor = jobLookup(deps);

  const show = async (c: Context<AppEnv>, id: string) => {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    return c.json(await detailerJobView(db, row!), 200);
  };

  app.openapi(myJobsRoute, async (c) => {
    const actor = c.get("auth").actor;
    if (!actor || !holdsPermission(actor, "job.view")) return problem(c, 403, "forbidden");
    const today = mytDay(await clock.now());
    const rows = await db
      .select()
      .from(job)
      .where(
        and(
          eq(job.assignedDetailerId, actor.id),
          ne(job.step, "cancelled"),
          sql`${job.occupiedRange} && tstzrange(${mytAt(today).toISOString()}::timestamptz, ${mytAt(addDays(today, 1)).toISOString()}::timestamptz)`,
        ),
      )
      .orderBy(sql`lower(${job.occupiedRange})`, job.id);
    const mine = rows.filter((row) => can(actor, "job.view", jobTarget(row)).ok);
    return c.json({ jobs: await Promise.all(mine.map((row) => detailerJobView(db, row))) }, 200);
  });

  app.openapi(myJobRoute, async (c) => {
    const found = await jobFor(c, c.req.valid("param").id, "job.view");
    if ("refused" in found) return found.refused;
    if (found.row.assignedDetailerId !== found.actor.id) return problem(c, 403, "forbidden");
    return c.json(await detailerJobView(db, found.row), 200);
  });

  // one step only: In Progress to QC. Passing QC is the QC check, never an advance.
  app.openapi(jobAdvanceRoute, async (c) => {
    const found = await jobFor(c, c.req.valid("param").id, "job.advanceStep");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    if (row.step === "checked_in") return problem(c, 409, "job-not-started");
    if (row.step === "cancelled") return problem(c, 409, "job-closed");
    if (row.step !== "in_progress") return problem(c, 403, "forbidden");

    const conflict = await commitOrConflict(db, async (tx) => {
      const [moved] = await tx
        .update(job)
        .set({ step: "qc" })
        .where(and(eq(job.id, row.id), eq(job.step, "in_progress")))
        .returning({ id: job.id });
      if (!moved) throw new Conflict("job-changed");
      const freed = await freeBayTime(tx, row.id, acting.now);
      await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "step", data: { step: "qc" } }));
      await acting.record(
        {
          action: "job.advance",
          targetType: "job",
          targetId: row.id,
          before: { step: "in_progress" },
          after: { step: "qc", ...(freed ? { bayFreedAt: iso(acting.now) } : {}) },
        },
        tx,
      );
    });
    if (conflict) return problem(c, 409, conflict);
    return show(c, row.id);
  });

  app.openapi(jobProblemRoute, async (c) => {
    const { note, photoIds = [] } = c.req.valid("json");
    const found = await jobFor(c, c.req.valid("param").id, "job.reportProblem");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    if (row.step === "collected" || row.step === "cancelled") return problem(c, 409, "job-closed");
    const ids = [...new Set(photoIds)];
    const known = ids.length
      ? await db
          .select({ id: photo.id })
          .from(photo)
          .where(and(inArray(photo.id, ids), eq(photo.ownerId, row.id), eq(photo.purpose, "job_problem")))
      : [];
    if (known.length !== ids.length) {
      return problem(c, 422, "unknown-photo", {
        errors: [{ path: "photoIds", message: "Not a Problem photo of this Job" }],
      });
    }

    const reported = await db.transaction(async (tx) => {
      const [event] = await tx
        .insert(jobEvent)
        .values(timelineRow(row.id, acting, { kind: "problem", data: { note, photoIds: ids } }))
        .returning();
      await acting.record(
        { action: "job.problem", targetType: "job", targetId: row.id, after: { step: row.step, note, photoIds: ids } },
        tx,
      );
      await sendProblemReported(tx, outbox, { job: row, byLoginId: acting.actorId, note });
      return event!;
    });
    return c.json({ id: reported.id, note, photoIds: ids, at: iso(reported.at) }, 201);
  });
}
