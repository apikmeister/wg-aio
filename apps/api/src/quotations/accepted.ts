import { and, eq, inArray } from "drizzle-orm";
import type { ActorAudit } from "../http/actor-audit.js";
import type { Db } from "../db/client.js";
import { quotation, quotationRequest } from "../db/schema/index.js";

// once the Deposit is in; an expiry that passed while the Customer was paying doesn't undo it
export async function acceptQuotation(
  tx: Pick<Db, "update" | "insert" | "select">,
  quotationId: string,
  record: ActorAudit,
) {
  const [accepted] = await tx
    .update(quotation)
    .set({ status: "accepted" })
    .where(and(eq(quotation.id, quotationId), inArray(quotation.status, ["issued", "expired"])))
    .returning();
  if (!accepted) return;
  await tx.update(quotationRequest).set({ status: "closed" }).where(eq(quotationRequest.id, accepted.requestId));
  await record(
    {
      action: "quotation.accept",
      targetType: "quotation",
      targetId: accepted.id,
      after: { status: "accepted", totalSen: accepted.totalSen },
    },
    tx,
  );
}
