import { and, eq, sql } from "drizzle-orm";
import { loadBranch } from "../bookings/schedule.js";
import { agreedWorkLine, bayClaim, job, jobEvent } from "../db/schema/index.js";
import { iso } from "../time.js";
import { Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";

const STEP_MIN = 30;

// the car has left the Bay: the rest of its time goes back, unless the Job already overran it
export async function freeBayTime(tx: Writer, jobId: string, at: Date) {
  const cut = (col: typeof bayClaim.timeRange | typeof job.occupiedRange) => ({
    range: sql`tstzrange(lower(${col}), ${at.toISOString()}::timestamptz)`,
    within: sql`lower(${col}) < ${at.toISOString()}::timestamptz AND upper(${col}) > ${at.toISOString()}::timestamptz`,
  });
  const claim = cut(bayClaim.timeRange);
  await tx
    .update(bayClaim)
    .set({ timeRange: claim.range })
    .where(and(eq(bayClaim.jobId, jobId), claim.within));
  const held = cut(job.occupiedRange);
  const [freed] = await tx
    .update(job)
    .set({ occupiedRange: held.range })
    .where(and(eq(job.id, jobId), held.within))
    .returning({ id: job.id });
  return !!freed;
}

// agreed work longer than the Job's Bay time stretches its claim, 30 minutes of opening hours at a time
export async function fitBayTime(tx: Writer, row: typeof job.$inferSelect, versionId: string, acting: Acting) {
  const [work] = await tx
    .select({ min: sql<number>`coalesce(sum(${agreedWorkLine.durationMin}), 0)::int` })
    .from(agreedWorkLine)
    .where(eq(agreedWorkLine.agreedWorkId, versionId));
  const [claim] = await tx
    .select({
      id: bayClaim.id,
      start: sql<string>`lower(${bayClaim.timeRange})`,
      end: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(bayClaim)
    .where(eq(bayClaim.jobId, row.id))
    .for("update");
  if (!claim) return;

  const { finishAfter } = await loadBranch(tx, row.branchId, acting.now);
  const start = new Date(claim.start);
  const from = new Date(claim.end);
  const needed = finishAfter(start, work!.min);
  if (!needed) throw new Conflict("bay-time-clash");
  let to = from;
  let steps = 0;
  while (to < needed) {
    const next = finishAfter(to, STEP_MIN);
    if (!next) throw new Conflict("bay-time-clash");
    to = next;
    steps++;
  }
  if (steps === 0) return;

  // the Bay's exclusion constraint refuses a stretch into another claim
  const range = `[${start.toISOString()},${to.toISOString()})`;
  await tx.update(bayClaim).set({ timeRange: range }).where(eq(bayClaim.id, claim.id));
  await tx.update(job).set({ occupiedRange: range }).where(eq(job.id, row.id));
  await tx
    .insert(jobEvent)
    .values(timelineRow(row.id, acting, { kind: "extend", data: { steps, from: iso(from), to: iso(to) } }));
}
