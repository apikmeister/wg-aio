import { and, asc, eq, gt, lt, ne, sql } from "drizzle-orm";
import { sendBookingNotice } from "../scheduling/notices.js";
import { bookingWork } from "../scheduling/work.js";
import { loadBranch } from "../bookings/schedule.js";
import type { BranchSchedule } from "../bookings/schedule.js";
import type { Db } from "../db/client.js";
import { bay, bayClaim, booking, job, jobEvent } from "../db/schema/index.js";
import type { ActorAudit, Subject } from "../http/actor-audit.js";
import type { Outbox } from "../messages/outbox.js";
import { iso, mytIso } from "../time.js";
import { lockJobClaim, stepOn, stretchJob } from "./bay-time.js";
import type { JobClaim } from "./bay-time.js";
import { Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";

type JobRow = typeof job.$inferSelect;
type Reader = Pick<Db, "select">;
const subjectOf = ({ branchId, customerId }: Subject): Subject => ({ branchId, customerId });
// who extends, and their audit rows about whichever Customer a change touches
export type Extending = Omit<Acting, "record"> & { auditFor: (subject: Subject) => ActorAudit };

export type Extension = {
  jobId: string;
  end: string;
  moved: { bookingId: string; bayId: string; bayCode: string }[];
  clash: { bookingId: string } | null;
};

// other claims on the Bay between the Job's end and `to`, earliest first
async function claimsInTheWay(db: Reader, bayId: string, claim: JobClaim, to: Date) {
  return db
    .select({
      bookingId: bayClaim.bookingId,
      jobId: bayClaim.jobId,
      start: sql<string>`lower(${bayClaim.timeRange})`,
      end: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(bayClaim)
    .where(
      and(
        eq(bayClaim.bayId, bayId),
        ne(bayClaim.id, claim.id),
        lt(sql`lower(${bayClaim.timeRange})`, to),
        gt(sql`upper(${bayClaim.timeRange})`, claim.end),
      ),
    )
    .orderBy(asc(sql`lower(${bayClaim.timeRange})`));
}

// what holds the Bay time an extension wanted, after another write took it first
export async function clashFor(db: Reader, jobId: string, steps: number, now: Date) {
  const [row] = await db
    .select({
      bayId: job.bayId,
      branchId: job.branchId,
      claimId: bayClaim.id,
      start: sql<string>`lower(${bayClaim.timeRange})`,
      end: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(job)
    .innerJoin(bayClaim, eq(bayClaim.jobId, job.id))
    .where(eq(job.id, jobId));
  if (!row) return undefined;
  const claim = { id: row.claimId, start: new Date(row.start), end: new Date(row.end) };
  const wanted = stepOn(await loadBranch(db, row.branchId, now), claim.end, (_, n) => n === steps);
  if (!wanted) return undefined;
  const [first] = await claimsInTheWay(db, row.bayId, claim, wanted.to);
  return first && { bookingId: first.bookingId, jobId: first.jobId };
}

// an In Progress Job runs longer; Bookings in the way move to another Bay at the same time, or clash
export async function extendJob(
  tx: Writer,
  outbox: Outbox,
  jobId: string,
  steps: number,
  extending: Extending,
): Promise<Extension> {
  const [row] = await tx.select().from(job).where(eq(job.id, jobId)).for("update");
  if (row?.step !== "in_progress") throw new Conflict("job-not-in-progress");
  const claim = await lockJobClaim(tx, row.id);
  if (!claim) throw new Conflict("job-not-in-progress");

  const acting: Acting = { ...extending, record: extending.auditFor(subjectOf(row)) };
  const schedule = await loadBranch(tx, row.branchId, acting.now);
  const wanted = stepOn(schedule, claim.end, (_, n) => n === steps);
  if (!wanted) throw new Conflict("bay-time-clash");
  let to = wanted.to;

  const inTheWay = await claimsInTheWay(tx, row.bayId, claim, to);

  const moved: Extension["moved"] = [];
  let clash: Extension["clash"] = null;
  for (const other of inTheWay) {
    const start = new Date(other.start);
    if (other.bookingId) {
      const target = await moveAway(tx, {
        outbox,
        row,
        bookingId: other.bookingId,
        schedule,
        slot: { start, end: new Date(other.end) },
        extending,
      });
      if (target) {
        moved.push(target);
        continue;
      }
      clash = { bookingId: other.bookingId };
      await flagClash(tx, outbox, row, other.bookingId, extending);
    }
    // another Job can't be moved, so the extension stops where it starts
    to = start;
    break;
  }

  if (to > claim.end) {
    const stretched = stepOn(schedule, claim.end, (t) => t >= to)!;
    await stretchJob(tx, row.id, claim, to, stretched.steps, acting);
    await acting.record(
      {
        action: "job.extend",
        targetType: "job",
        targetId: row.id,
        before: { end: iso(claim.end) },
        after: { end: iso(to), steps: stretched.steps, askedSteps: steps },
      },
      tx,
    );
  }
  return { jobId: row.id, end: mytIso(to > claim.end ? to : claim.end), moved, clash };
}

type MoveAway = {
  outbox: Outbox;
  row: JobRow;
  bookingId: string;
  schedule: BranchSchedule;
  slot: { start: Date; end: Date };
  extending: Extending;
};

async function moveAway(tx: Writer, { outbox, row, bookingId, schedule, slot, extending }: MoveAway) {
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
    timelineRow(row.id, extending, {
      kind: "extend",
      data: { action: "auto_move", bookingId, fromBayId: b.bayId, toBayId: free.bay.id },
    }),
  );
  await extending.auditFor(subjectOf(b))(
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
async function flagClash(tx: Writer, outbox: Outbox, row: JobRow, bookingId: string, extending: Extending) {
  const [b] = await tx.update(booking).set({ clashJobId: row.id }).where(eq(booking.id, bookingId)).returning();
  await extending.auditFor(subjectOf(b!))(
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
