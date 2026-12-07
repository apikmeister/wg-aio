import { and, eq, isNull, lte, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { bayClaim, booking } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import type { ActorAudit } from "../http/actor-audit.js";
import type { Writer } from "../jobs/change.js";
import { bookingWork } from "../scheduling/work.js";
import { MINUTE } from "../time.js";
import { paidDeposits, refundDeposits } from "./deposits.js";
import { bookingTerms } from "./terms.js";

const GRACE_MIN = { wash: 15, other: 30 };

type Deps = { audit: AuditWriter };
// runs one change in its own transaction, or straight on a connection already inside one
export type InTx = <T>(work: (tx: Writer) => Promise<T>) => Promise<T>;

// written by the system, about one Booking's Customer and Branch
const systemAudit =
  (audit: AuditWriter, { branchId, customerId }: { branchId: string; customerId: string }): ActorAudit =>
  (entry, via) =>
    audit.write({ actorLoginId: null, branchId, customerId, ...entry }, {}, via);

async function markNoShow(tx: Writer, audit: AuditWriter, id: string, now: Date) {
  const [deposit] = await paidDeposits(tx, id);
  const [found] = await tx.select({ termsVersionId: booking.termsVersionId }).from(booking).where(eq(booking.id, id));
  // the Booking Terms it was made under decide the Deposit
  const keep = deposit ? (await bookingTerms(tx, found?.termsVersionId ?? null, now)).keepsOnNoShow : false;
  const depositOutcome = deposit ? (keep ? ("kept" as const) : ("refunded" as const)) : null;
  const [missed] = await tx
    .update(booking)
    .set({ status: "no_show", depositOutcome })
    .where(and(eq(booking.id, id), eq(booking.status, "confirmed")))
    .returning();
  if (!missed) return;
  await tx.delete(bayClaim).where(eq(bayClaim.bookingId, id));
  if (depositOutcome === "refunded") {
    await refundDeposits(tx, systemAudit(audit, missed), id, now, { reason: "no_show_terms", recordedByLoginId: null });
  }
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

// confirmed Bookings not checked in by the end of their grace period
export async function sweepNoShows(inTx: InTx, reader: Pick<Db, "select">, deps: Deps, now: Date) {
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
}

export function noShowSweep(deps: { db: Db; clock: Clock } & Deps): DueJob {
  const { db, clock } = deps;
  return {
    name: "no-shows",
    async run() {
      await sweepNoShows((work) => db.transaction(work), db, deps, await clock.now());
    },
  };
}
