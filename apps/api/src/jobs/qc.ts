import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, sql } from "drizzle-orm";
import { jobQcRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { bayClaim, job, jobEvent, photo } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { pullWalkInQueue } from "../walk-ins/queue.js";
import { jobLookup, refuseAtStep } from "./access.js";
import { endedAt } from "./bay-time.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import { sendJobReady } from "./messages.js";
import { adminJobView } from "./view.js";

const OUTCOME = {
  pass: { step: "ready", kind: "qc_pass" },
  send_back: { step: "in_progress", kind: "qc_send_back" },
} as const;

// the Branch Manager, or the Owner anywhere, passes a Job or sends it back
export function qcRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, outbox, audit } = deps;
  const jobFor = jobLookup(deps);

  app.openapi(jobQcRoute, async (c) => {
    const { result, note } = c.req.valid("json");
    const lookup = await jobFor(c, c.req.valid("param").id, "job.qc");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["qc"] });
    if (notNow) return notNow;
    const { step, kind } = OUTCOME[result];

    if (result === "pass") {
      const [after] = await db
        .select({ id: photo.id })
        .from(photo)
        .where(and(eq(photo.ownerId, row.id), eq(photo.purpose, "job_after")))
        .limit(1);
      if (!after) return problem(c, 422, "after-photo-needed");
    }

    const { now, actorId } = acting;
    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        // a send back leaves the Bay as it is
        const [moved] = await tx
          .update(job)
          .set(step === "ready" ? { step, occupiedRange: endedAt(job.occupiedRange, now) } : { step })
          .where(and(eq(job.id, row.id), eq(job.step, "qc")))
          .returning({ end: sql<string>`upper(${job.occupiedRange})` });
        if (!moved) throw new Conflict("job-changed");
        await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind, data: note ? { note } : {} }));
        await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "step", data: { step } }));
        await acting.record(
          {
            action: "job.qc",
            targetType: "job",
            targetId: row.id,
            before: { step: "qc" },
            after: { step, result, ...(note ? { note } : {}) },
          },
          tx,
        );
        if (step !== "ready") return;

        // cut short at this moment, so the rest of the time goes to the Walk-in Queue
        if (new Date(moved.end).getTime() === now.getTime()) {
          await tx
            .update(bayClaim)
            .set({ timeRange: endedAt(bayClaim.timeRange, now) })
            .where(eq(bayClaim.jobId, row.id));
          const clientIp = c.get("clientIp");
          await pullWalkInQueue(tx, { outbox, audit }, { branchId: row.branchId, now, byLoginId: actorId, clientIp });
        }
        await sendJobReady(tx, outbox, row, `${config.origins.club}/jobs/${row.id}`);
      },
      "job-changed",
    );
    if (conflict) return problem(c, 409, conflict);
    const [updated] = await db.select().from(job).where(eq(job.id, row.id));
    return c.json(await adminJobView(db, updated!), 200);
  });
}
