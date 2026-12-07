import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { bayClaim, booking, bookingTermsVersion, payment } from "../db/schema/index.js";
import type { DueJob } from "../due/runner.js";
import type { Writer } from "../jobs/change.js";
import { bookingWork } from "../scheduling/work.js";
import { MINUTE } from "../time.js";

const GRACE_MIN = { wash: 15, other: 30 };

type Deps = { audit: AuditWriter };
// runs one change in its own transaction, or straight on a connection already inside one
export type InTx = <T>(work: (tx: Writer) => Promise<T>) => Promise<T>;

type DepositRule = { keepOnNoShow?: boolean; keepInsideCutoff?: boolean };

// a no-show is always inside the cut-off, so the Booking Terms it was made under decide the Deposit
async function noShowKeepsDeposit(tx: Writer, termsVersionId: string | null, now: Date) {
  const [terms] = await tx
    .select({ rule: bookingTermsVersion.depositRule })
    .from(bookingTermsVersion)
    .where(termsVersionId ? eq(bookingTermsVersion.id, termsVersionId) : lte(bookingTermsVersion.publishedAt, now))
    .orderBy(desc(bookingTermsVersion.publishedAt))
    .limit(1);
  const rule = (terms?.rule ?? {}) as DepositRule;
  return rule.keepOnNoShow ?? rule.keepInsideCutoff ?? true;
}

async function refundDeposits(tx: Writer, audit: AuditWriter, missed: typeof booking.$inferSelect, now: Date) {
  const deposits = await tx
    .select()
    .from(payment)
    .where(and(eq(payment.bookingId, missed.id), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")));
  for (const deposit of deposits) {
    const [refund] = await tx
      .insert(payment)
      .values({
        bookingId: missed.id,
        companyId: deposit.companyId,
        branchId: deposit.branchId,
        kind: "refund",
        channel: deposit.channel,
        method: deposit.method,
        amountSen: deposit.amountSen,
        refundsPaymentId: deposit.id,
        status: "succeeded",
        recordedByLoginId: null,
        paidAt: now,
        sourceKey: `refund:${deposit.id}`,
      })
      .onConflictDoNothing({ target: payment.sourceKey })
      .returning();
    if (!refund) continue;
    await audit.write(
      {
        action: "payment.refund",
        actorLoginId: null,
        branchId: missed.branchId,
        customerId: missed.customerId,
        targetType: "payment",
        targetId: refund.id,
        after: { kind: "refund", amountSen: refund.amountSen, refundsPaymentId: deposit.id, bookingId: missed.id },
        reason: "no_show_terms",
      },
      {},
      tx,
    );
  }
}

async function markNoShow(tx: Writer, audit: AuditWriter, id: string, now: Date) {
  const [deposit] = await tx
    .select({ id: payment.id })
    .from(payment)
    .where(and(eq(payment.bookingId, id), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")))
    .limit(1);
  const [found] = await tx.select({ termsVersionId: booking.termsVersionId }).from(booking).where(eq(booking.id, id));
  const keep = deposit ? await noShowKeepsDeposit(tx, found?.termsVersionId ?? null, now) : false;
  const depositOutcome = deposit ? (keep ? ("kept" as const) : ("refunded" as const)) : null;
  const [missed] = await tx
    .update(booking)
    .set({ status: "no_show", depositOutcome })
    .where(and(eq(booking.id, id), eq(booking.status, "confirmed")))
    .returning();
  if (!missed) return;
  await tx.delete(bayClaim).where(eq(bayClaim.bookingId, id));
  if (depositOutcome === "refunded") await refundDeposits(tx, audit, missed, now);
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
