import { can } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { earnedLot, refundStanding } from "./refund-of.js";
import type { RefundOf, RefundSubject } from "./refund-of.js";

type Reader = Pick<Db, "select">;

export const raiseTarget = (
  of: RefundOf,
  { customerId, branchId }: Pick<RefundSubject, "customerId" | "branchId">,
) => ({
  refundOf: of.kind,
  customerId,
  ...(branchId ? { branchId } : {}),
});

// what a new request could ask for, for the screens that raise one; null if the actor can't raise one here
export async function raiseState(db: Reader, actor: Actor, of: RefundOf, subject: RefundSubject) {
  if (!can(actor, "refund.raise", raiseTarget(of, subject)).ok) return null;
  const { leftSen, open } = await refundStanding(db, of);
  const lot = open && (await earnedLot(db, of));
  return {
    leftSen,
    open: open ? { ...open, frozenPoints: lot && lot.status === "frozen" ? lot.remaining : null } : null,
    canRaise: subject.refundable && !open && leftSen > 0,
  };
}
