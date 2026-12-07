import { and, asc, eq, gt, lt, ne, sql } from "drizzle-orm";
import { sendBookingNotice } from "../board/notices.js";
import { bookingWork } from "../board/work.js";
import { loadBranch } from "../bookings/schedule.js";
import { bay, bayClaim, booking, job, jobEvent } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import type { Outbox } from "../messages/outbox.js";
import { iso, mytIso } from "../time.js";
import { lockJobClaim, stepOn, stretchJob } from "./bay-time.js";
import { Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";

type JobRow = typeof job.$inferSelect;
export type AuditFor = (subject: { branchId: string; customerId: string }) => ActorAudit;

export type Extension = {
  jobId: string;
  end: string;
  moved: { bookingId: string; bayId: string; bayCode: string }[];
  clash: { bookingId: string } | null;
};

// an In Progress Job runs longer; Bookings in the way move to another Bay at the same time, or clash
export async function extendJob(
  tx: Writer,
  outbox: Outbox,
  jobId: string,
  steps: number,
  acting: Acting & { auditFor: AuditFor },
): Promise<Extension> {
  const [row] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
  if (row?.step !== "in_progress") throw new Conflict("job-not-in-progress");
  const claim = await lockJobClaim(tx, row.id);
  if (!claim) throw new Conflict("job-not-in-progress");

  const schedule = await loadBranch(tx, row.branchId, acting.now);
  const wanted = stepOn(schedule, claim.end, (_, n) => n === steps);
  if (!wanted) throw new Conflict("bay-time-clash");
  let to = wanted.to;

  const inTheWay = await tx
    .select({
      bookingId: bayClaim.bookingId,
      start: sql<string>`lower(${bayClaim.timeRange})`,
      end: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(bayClaim)
    .where(
      and(
        eq(bayClaim.bayId, row.bayId),
        ne(bayClaim.id, claim.id),
        lt(sql`lower(${bayClaim.timeRange})`, to),
        gt(sql`upper(${bayClaim.timeRange})`, claim.end),
      ),
    )
    .orderBy(asc(sql`lower(${bayClaim.timeRange})`));

  const moved: Extension["moved"] = [];
  let clash: Extension["clash"] = null;
  for (const other of inTheWay) {
    const start = new Date(other.start);
    if (other.bookingId) {
      const target = await moveAway(
        tx,
        outbox,
        row,
        other.bookingId,
        schedule,
        { start, end: new Date(other.end) },
        acting,
      );
      if (target) {
        moved.push(target);
        continue;
      }
      clash = { bookingId: other.bookingId };
      await flagClash(tx, outbox, row, other.bookingId, acting);
    }
    // another Job can't be moved, so the extension stops where it starts
    to = start;
    break;
  }

  if (to > claim.end) {
    const done = stepOn(schedule, claim.end, (t) => t >= to)!;
    await stretchJob(tx, row.id, claim, to, done.steps, acting);
    await acting.record(
      {
        action: "job.extend",
        targetType: "job",
        targetId: row.id,
        before: { end: iso(claim.end) },
        after: { end: iso(to), steps: done.steps, askedSteps: steps },
      },
      tx,
    );
  }
  return { jobId: row.id, end: mytIso(to > claim.end ? to : claim.end), moved, clash };
}

async function moveAway(
  tx: Writer,
  outbox: Outbox,
  row: JobRow,
  bookingId: string,
  schedule: Awaited<ReturnType<typeof loadBranch>>,
  slot: { start: Date; end: Date },
  acting: Acting & { auditFor: AuditFor },
) {
  const { bayType } = await bookingWork(tx, bookingId);
  const [free] = await schedule.withFreeBays(tx, [slot], bayType);
  if (!free) return undefined;
  const [before] = await tx
    .select({ booking, bayCode: bay.code })
    .from(booking)
    .innerJoin(bay, eq(bay.id, booking.bayId))
    .where(eq(booking.id, bookingId));
  const b = before!.booking;
  await tx.update(bayClaim).set({ bayId: free.bay.id }).where(eq(bayClaim.bookingId, bookingId));
  await tx.update(booking).set({ bayId: free.bay.id, clashJobId: null }).where(eq(booking.id, bookingId));
  await tx.insert(jobEvent).values(
    timelineRow(row.id, acting, {
      kind: "extend",
      data: { action: "auto_move", bookingId, fromBayId: b.bayId, toBayId: free.bay.id },
    }),
  );
  await acting.auditFor({ branchId: b.branchId, customerId: b.customerId })(
    {
      action: "booking.auto_move",
      targetType: "booking",
      targetId: bookingId,
      before: { bayId: b.bayId, bayCode: before!.bayCode },
      after: { bayId: free.bay.id, bayCode: free.bay.code, jobId: row.id, start: iso(slot.start), end: iso(slot.end) },
    },
    tx,
  );
  await sendBookingNotice(tx, outbox, bookingId, "moved");
  return { bookingId, bayId: free.bay.id, bayCode: free.bay.code };
}

// no Bay could take it: flagged red on the board with the Job, and the Customer told
async function flagClash(
  tx: Writer,
  outbox: Outbox,
  row: JobRow,
  bookingId: string,
  acting: Acting & { auditFor: AuditFor },
) {
  const [b] = await tx.update(booking).set({ clashJobId: row.id }).where(eq(booking.id, bookingId)).returning();
  await acting.auditFor({ branchId: b!.branchId, customerId: b!.customerId })(
    {
      action: "booking.clash",
      targetType: "booking",
      targetId: bookingId,
      after: { jobId: row.id, bayId: b!.bayId },
    },
    tx,
  );
  await sendBookingNotice(tx, outbox, bookingId, "delay");
}
