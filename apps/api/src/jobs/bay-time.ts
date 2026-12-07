import { eq, sql } from "drizzle-orm";
import { loadBranch } from "../bookings/schedule.js";
import type { BranchSchedule } from "../bookings/schedule.js";
import { agreedWorkLine, bayClaim, job, jobEvent } from "../db/schema/index.js";
import { iso } from "../time.js";
import { Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";

const STEP_MIN = 30;

// the range ended at `at` when `at` falls inside it, else as it was: an overrun keeps its time
export function endedAt(range: typeof bayClaim.timeRange | typeof job.occupiedRange, at: Date) {
  const time = sql`${at.toISOString()}::timestamptz`;
  return sql<string>`CASE WHEN lower(${range}) < ${time} AND upper(${range}) > ${time}
    THEN tstzrange(lower(${range}), ${time}) ELSE ${range} END`;
}

export type JobClaim = { id: string; start: Date; end: Date };

// the Job's Bay time, locked so two extensions queue up
export async function lockJobClaim(tx: Writer, jobId: string): Promise<JobClaim | undefined> {
  const [claim] = await tx
    .select({
      id: bayClaim.id,
      start: sql<string>`lower(${bayClaim.timeRange})`,
      end: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(bayClaim)
    .where(eq(bayClaim.jobId, jobId))
    .for("update");
  return claim && { id: claim.id, start: new Date(claim.start), end: new Date(claim.end) };
}

// 30 minutes of opening hours at a time from `from`, until `done` says so
export function stepOn(schedule: BranchSchedule, from: Date, done: (to: Date, steps: number) => boolean) {
  let to = from;
  let steps = 0;
  while (!done(to, steps)) {
    const next = schedule.finishAfter(to, STEP_MIN);
    if (!next) return undefined;
    to = next;
    steps++;
  }
  return { to, steps };
}

// the Bay's exclusion constraint refuses a stretch into another claim
export async function stretchJob(tx: Writer, jobId: string, claim: JobClaim, to: Date, steps: number, acting: Acting) {
  const range = `[${claim.start.toISOString()},${to.toISOString()})`;
  await tx.update(bayClaim).set({ timeRange: range }).where(eq(bayClaim.id, claim.id));
  await tx.update(job).set({ occupiedRange: range }).where(eq(job.id, jobId));
  await tx
    .insert(jobEvent)
    .values(timelineRow(jobId, acting, { kind: "extend", data: { steps, from: iso(claim.end), to: iso(to) } }));
}

// agreed work longer than the Job's Bay time stretches its claim, 30 minutes of opening hours at a time
export async function fitBayTime(tx: Writer, row: typeof job.$inferSelect, versionId: string, acting: Acting) {
  const [work] = await tx
    .select({ min: sql<number>`coalesce(sum(${agreedWorkLine.durationMin}), 0)::int` })
    .from(agreedWorkLine)
    .where(eq(agreedWorkLine.agreedWorkId, versionId));
  const claim = await lockJobClaim(tx, row.id);
  if (!claim) return;

  const schedule = await loadBranch(tx, row.branchId, acting.now);
  const needed = schedule.finishAfter(claim.start, work!.min);
  if (!needed) throw new Conflict("bay-time-clash");
  const stretched = stepOn(schedule, claim.end, (to) => to >= needed);
  if (!stretched) throw new Conflict("bay-time-clash");
  if (stretched.steps === 0) return;
  await stretchJob(tx, row.id, claim, stretched.to, stretched.steps, acting);
}
