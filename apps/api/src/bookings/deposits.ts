import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { branch, payment } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";

type Writer = Pick<Db, "select" | "insert">;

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

// each Deposit goes back by the channel and method it came in on; a repeat refunds nothing twice
export async function refundDeposits(
  tx: Writer,
  record: ActorAudit,
  bookingId: string,
  now: Date,
  { reason, recordedByLoginId, jobId }: Refunding,
) {
  const belongsTo = jobId ? { jobId } : { bookingId };
  for (const deposit of await paidDeposits(tx, bookingId)) {
    const [refund] = await tx
      .insert(payment)
      .values({
        ...belongsTo,
        companyId: deposit.companyId,
        branchId: deposit.branchId,
        kind: "refund",
        channel: deposit.channel,
        method: deposit.method,
        amountSen: deposit.amountSen,
        refundsPaymentId: deposit.id,
        status: "succeeded",
        recordedByLoginId,
        paidAt: now,
        sourceKey: `refund:${deposit.id}`,
      })
      .onConflictDoNothing({ target: payment.sourceKey })
      .returning();
    if (!refund) continue;
    await record(
      {
        action: "payment.refund",
        targetType: "payment",
        targetId: refund.id,
        after: {
          kind: "refund",
          method: refund.method,
          amountSen: refund.amountSen,
          refundsPaymentId: deposit.id,
          ...belongsTo,
        },
        reason,
      },
      tx,
    );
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
