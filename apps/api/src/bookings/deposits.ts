import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { branch, payment } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";

type Writer = Pick<Db, "select" | "insert">;
type Payment = typeof payment.$inferSelect;

export const paidDeposits = (db: Pick<Db, "select">, bookingId: string) =>
  db
    .select()
    .from(payment)
    .where(and(eq(payment.bookingId, bookingId), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")));

type Refunding = {
  reason: string;
  recordedByLoginId: string | null;
  // once the Booking is a Job, the refund belongs to the Job
  jobId?: string;
};

type GivingBack = {
  amountSen: number;
  belongsTo: { bookingId: string } | { jobId: string } | { carSaleId: string };
  sourceKey: string;
  recordedByLoginId: string | null;
  now: Date;
  reason: string;
  // anything else the audit should say
  also?: Record<string, unknown>;
};

// money back by the channel and method it came in on; a repeat key refunds nothing twice
export async function refundPayment(tx: Writer, record: ActorAudit, original: Payment, g: GivingBack) {
  const [refund] = await tx
    .insert(payment)
    .values({
      ...g.belongsTo,
      companyId: original.companyId,
      branchId: original.branchId,
      kind: "refund",
      channel: original.channel,
      method: original.method,
      amountSen: g.amountSen,
      refundsPaymentId: original.id,
      status: "succeeded",
      recordedByLoginId: g.recordedByLoginId,
      paidAt: g.now,
      sourceKey: g.sourceKey,
    })
    .onConflictDoNothing({ target: payment.sourceKey })
    .returning();
  if (!refund) return;
  await record(
    {
      action: "payment.refund",
      targetType: "payment",
      targetId: refund.id,
      after: {
        kind: "refund",
        method: refund.method,
        amountSen: refund.amountSen,
        refundsPaymentId: original.id,
        ...g.belongsTo,
        ...g.also,
      },
      reason: g.reason,
    },
    tx,
  );
}

// each Deposit goes back whole
export async function refundDeposits(
  tx: Writer,
  record: ActorAudit,
  bookingId: string,
  now: Date,
  { reason, recordedByLoginId, jobId }: Refunding,
) {
  const belongsTo = jobId ? { jobId } : { bookingId };
  for (const deposit of await paidDeposits(tx, bookingId)) {
    await refundPayment(tx, record, deposit, {
      amountSen: deposit.amountSen,
      belongsTo,
      sourceKey: `refund:${deposit.id}`,
      recordedByLoginId,
      now,
      reason,
    });
  }
}

type AtCounter = {
  booking: { id: string; branchId: string };
  method: "duitnow_qr" | "debit_card" | "credit_card";
  amountSen: number;
  recordedByLoginId: string;
  paidAt: Date;
};

// a Deposit Front Desk takes in person, kept by the Company the Branch belongs to
export async function takeCounterDeposit(tx: Writer, record: ActorAudit, paid: AtCounter) {
  const { booking, method, amountSen } = paid;
  const [place] = await tx.select({ companyId: branch.companyId }).from(branch).where(eq(branch.id, booking.branchId));
  const [deposit] = await tx
    .insert(payment)
    .values({
      bookingId: booking.id,
      companyId: place!.companyId,
      branchId: booking.branchId,
      kind: "deposit",
      channel: "counter",
      method,
      amountSen,
      status: "succeeded",
      recordedByLoginId: paid.recordedByLoginId,
      paidAt: paid.paidAt,
      sourceKey: `counter-deposit:${booking.id}`,
    })
    .returning();
  await record(
    {
      action: "payment.create",
      targetType: "payment",
      targetId: deposit!.id,
      after: { kind: "deposit", method, amountSen, bookingId: booking.id },
    },
    tx,
  );
}
