import { and, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { payment } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";

type Writer = Pick<Db, "select" | "insert">;

export const paidDeposits = (db: Pick<Db, "select">, bookingId: string) =>
  db
    .select()
    .from(payment)
    .where(and(eq(payment.bookingId, bookingId), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")));

// each Deposit goes back by the channel and method it came in on; a repeat refunds nothing twice
export async function refundDeposits(
  tx: Writer,
  record: ActorAudit,
  bookingId: string,
  now: Date,
  { reason, recordedByLoginId }: { reason: string; recordedByLoginId: string | null },
) {
  for (const deposit of await paidDeposits(tx, bookingId)) {
    const [refund] = await tx
      .insert(payment)
      .values({
        bookingId,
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
        after: { kind: "refund", amountSen: refund.amountSen, refundsPaymentId: deposit.id, bookingId },
        reason,
      },
      tx,
    );
  }
}
