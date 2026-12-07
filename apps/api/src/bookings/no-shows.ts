import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { bookingWork } from "../board/work.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { bayClaim, booking, payment, walkInEntry } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import type { Writer } from "../jobs/change.js";
import type { Outbox } from "../messages/outbox.js";
import { MINUTE } from "../time.js";
import { pullWalkInQueue } from "../walk-ins/queue.js";

const GRACE_MIN = { wash: 15, other: 30 };

type Deps = { outbox: Outbox; audit: AuditWriter };
// runs one change in its own transaction, or straight on a connection already inside one
export type InTx = <T>(work: (tx: Writer) => Promise<T>) => Promise<T>;

async function markNoShow(tx: Writer, audit: AuditWriter, id: string, now: Date) {
  const [deposit] = await tx
    .select({ id: payment.id })
    .from(payment)
    .where(and(eq(payment.bookingId, id), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")))
    .limit(1);
  // a no-show is always inside the cut-off, so the Booking Terms keep the Deposit
  const depositOutcome = deposit ? ("kept" as const) : null;
  const [missed] = await tx
    .update(booking)
    .set({ status: "no_show", depositOutcome })
    .where(and(eq(booking.id, id), eq(booking.status, "confirmed")))
    .returning();
  if (!missed) return;
  await tx.delete(bayClaim).where(eq(bayClaim.bookingId, id));
  await audit.write(
    {
      action: "booking.no_show",
      actorLoginId: null,
      branchId: missed.branchId,
      customerId: missed.customerId,
      targetType: "booking",
      targetId: id,
      before: { status: "confirmed" },
      after: { status: "no_show", depositOutcome, at: now.toISOString() },
    },
    {},
    tx,
  );
}

// confirmed Bookings not checked in by the end of their grace period, then any Bay free now to the queue
export async function sweepNoShows(inTx: InTx, reader: Pick<Db, "select" | "selectDistinct">, deps: Deps, now: Date) {
  const candidates = await reader
    .select({ id: booking.id, start: sql<string>`lower(${booking.timeRange})` })
    .from(booking)
    .where(
      and(
        eq(booking.status, "confirmed"),
        isNull(booking.noShowUndoneAt),
        lte(sql`lower(${booking.timeRange})`, new Date(now.getTime() - GRACE_MIN.wash * MINUTE)),
      ),
    );
  for (const c of candidates) {
    const { bayType } = await bookingWork(reader, c.id);
    const grace = bayType === "wash" ? GRACE_MIN.wash : GRACE_MIN.other;
    if (new Date(c.start).getTime() + grace * MINUTE > now.getTime()) continue;
    await inTx((tx) => markNoShow(tx, deps.audit, c.id, now));
  }
  // Bay time also frees up as earlier work ends, not only on a no-show
  const queues = await reader
    .selectDistinct({ branchId: walkInEntry.branchId })
    .from(walkInEntry)
    .where(eq(walkInEntry.status, "waiting"));
  for (const { branchId } of queues) {
    await inTx((tx) => pullWalkInQueue(tx, deps, { branchId, now, byLoginId: null }));
  }
}

export function noShowSweep(deps: { db: Db; clock: Clock } & Deps): DueJob {
  const { db, clock } = deps;
  return {
    name: "no-shows and the Walk-in Queue",
    async run() {
      await sweepNoShows((work) => db.transaction(work), db, deps, await clock.now());
    },
  };
}
