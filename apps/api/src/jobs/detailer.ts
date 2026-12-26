import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { jobAdvanceRoute, jobProblemHandledRoute, jobProblemRoute, myJobRoute, myJobsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { bayClaim, job, jobEvent, photo } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { pullWalkInQueue } from "../walk-ins/queue.js";
import { addDays, iso, mytAt, mytDay } from "../time.js";
import { jobLookup, jobTarget, refuseAtStep } from "./access.js";
import { endedAt } from "./bay-time.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import { detailerJobViews } from "./detailer-view.js";
import { sendProblemReported } from "./messages.js";
import { openProblems } from "./problems.js";

export function detailerRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, outbox, audit } = deps;
  const jobFor = jobLookup(deps);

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
    return c.json(
      {
        jobs: await detailerJobViews(
          db,
          mine.map((row) => row.id),
        ),
      },
      200,
    );
  });

  app.openapi(myJobRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "job.view");
    if ("refused" in lookup) return lookup.refused;
    if (lookup.row.assignedDetailerId !== lookup.acting.actorId) return problem(c, 403, "forbidden");
    const [view] = await detailerJobViews(db, [lookup.row.id]);
    return c.json(view!, 200);
  });

  // one step only: In Progress to QC. Passing QC is the QC check, never an advance.
  app.openapi(jobAdvanceRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "job.advanceStep");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["in_progress"], past: { status: 403, slug: "forbidden" } });
    if (notNow) return notNow;

    let advanced: { id: string; step: typeof row.step; start: string; end: string } | undefined;
    const conflict = await commitOrConflict(db, async (tx) => {
      // the car leaves the Bay for QC, so the rest of its time goes back
      const [moved] = await tx
        .update(job)
        .set({ step: "qc", occupiedRange: endedAt(job.occupiedRange, acting.now) })
        .where(and(eq(job.id, row.id), eq(job.step, "in_progress")))
        .returning({
          id: job.id,
          step: job.step,
          start: sql<string>`lower(${job.occupiedRange})`,
          end: sql<string>`upper(${job.occupiedRange})`,
        });
      if (!moved) throw new Conflict("job-changed");
      await tx
        .update(bayClaim)
        .set({ timeRange: endedAt(bayClaim.timeRange, acting.now) })
        .where(eq(bayClaim.jobId, row.id));
      await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "step", data: { step: "qc" } }));
      await acting.record(
        {
          action: "job.advance",
          targetType: "job",
          targetId: row.id,
          before: { step: "in_progress" },
          after: { step: "qc", bayTimeEnd: iso(moved.end) },
        },
        tx,
      );
      // an early finish frees the Bay, so the next waiting Walk-in can have it
      await pullWalkInQueue(
        tx,
        { outbox, audit },
        { branchId: row.branchId, now: acting.now, byLoginId: acting.actorId, clientIp: c.get("clientIp") },
      );
      advanced = moved;
    });
    if (conflict) return problem(c, 409, conflict);
    const { id, step, start, end } = advanced!;
    return c.json({ id, step, start: iso(start), end: iso(end) }, 200);
  });

  app.openapi(jobProblemRoute, async (c) => {
    const { note = "", photoIds = [] } = c.req.valid("json");
    const lookup = await jobFor(c, c.req.valid("param").id, "job.reportProblem");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["checked_in", "in_progress", "qc", "ready"] });
    if (notNow) return notNow;
    const ids = [...new Set(photoIds)];
    const problemPhotos = ids.length
      ? await db
          .select({ id: photo.id })
          .from(photo)
          .where(and(inArray(photo.id, ids), eq(photo.ownerId, row.id), eq(photo.purpose, "job_problem")))
      : [];
    if (problemPhotos.length !== ids.length) {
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

  app.openapi(jobProblemHandledRoute, async (c) => {
    const { id, problemId } = c.req.valid("param");
    const lookup = await jobFor(c, id, "job.handleProblem");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["checked_in", "in_progress", "qc", "ready"] });
    if (notNow) return notNow;
    const [reported] = await db
      .select({ id: jobEvent.id })
      .from(jobEvent)
      .where(and(eq(jobEvent.id, problemId), eq(jobEvent.jobId, row.id), eq(jobEvent.kind, "problem")));
    if (!reported) return problem(c, 404, "not-found");

    await db.transaction(async (tx) => {
      // two taps at once: the second waits here, then finds it handled
      await tx.select({ id: job.id }).from(job).where(eq(job.id, row.id)).for("update");
      if (!(await openProblems(tx, row.id)).some((p) => p.id === problemId)) return;
      await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "problem_handled", data: { problemId } }));
      await acting.record(
        { action: "job.problem_handled", targetType: "job", targetId: row.id, after: { problemId } },
        tx,
      );
    });
    return c.json({ id: problemId }, 200);
  });
}
