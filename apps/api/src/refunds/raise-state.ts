import { and, eq } from "drizzle-orm";
import { can } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { refundRequest } from "../db/schema/index.js";
import { paymentsOf, requestsOn } from "./refund-of.js";
import type { RefundOf } from "./refund-of.js";

type Reader = Pick<Db, "select">;

export type Whose = { customerId: string; branchId: string | null };

export const raiseTarget = (of: RefundOf, { customerId, branchId }: Whose) => ({
  refundOf: of.kind,
  customerId,
  ...(branchId ? { branchId } : {}),
});

// what a new request could ask for, for the screens that raise one; null if the actor can't raise one here
export async function raiseState(db: Reader, actor: Actor, of: RefundOf, whose: Whose & { refundable: boolean }) {
  if (!can(actor, "refund.raise", raiseTarget(of, whose)).ok) return null;
  const [money, [open]] = await Promise.all([
    paymentsOf(db, of),
    db
      .select({ id: refundRequest.id, amountSen: refundRequest.amountSen })
      .from(refundRequest)
      .where(and(requestsOn(of), eq(refundRequest.status, "open"))),
  ]);
  const leftSen = money.paidSen - money.refundedSen;
  return { leftSen, open: open ?? null, canRaise: whose.refundable && !open && leftSen > 0 };
}
