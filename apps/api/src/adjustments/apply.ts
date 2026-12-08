import { eq } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { creditLot, drawFromLots, pickLots } from "../club/ledger.js";
import { qualifyingAt, raiseTier } from "../club/tiers.js";
import type { TierDeps } from "../club/tiers.js";
import { lockCustomer } from "../customers.js";
import { adjustmentRequest, branch, company, customer, pointsMovement, pointsMovementLot } from "../db/schema/index.js";
import type { Writer } from "../jobs/change.js";
import { numberSettings } from "../settings.js";
import { addMonths } from "../time.js";

export type AdjustmentRow = typeof adjustmentRequest.$inferSelect;

// the Company that issues the Owner's Points, since the Owner has no Branch
export const OWNER_COMPANY = "wg_detailing";

export type Applying = {
  request: AdjustmentRow;
  branchId: string | null;
  approverLoginId: string | null;
  now: Date;
  clientIp?: string | undefined;
};

async function issuingCompany(tx: Writer, branchId: string | null) {
  if (branchId) {
    const [row] = await tx.select({ id: branch.companyId }).from(branch).where(eq(branch.id, branchId));
    return row!.id;
  }
  const [row] = await tx.select({ id: company.id }).from(company).where(eq(company.code, OWNER_COMPANY));
  return row!.id;
}

// the Adjust movement, plus a Lot when it adds Points; the caller's transaction holds it all
export async function applyAdjustment(tx: Writer, deps: TierDeps & { audit: AuditWriter }, a: Applying) {
  const { request: r, now } = a;
  const me = await lockCustomer(tx, r.customerId);
  const companyId = await issuingCompany(tx, a.branchId);
  const fields = {
    category: r.category,
    branchId: a.branchId,
    actorLoginId: r.requestedByLoginId,
    approverLoginId: a.approverLoginId,
    reason: r.reason,
    linkedType: "adjustment_request",
    linkedId: r.id,
    at: now,
  };

  let lot: { id: string; expiresAt: Date } | undefined;
  let movementId: string;
  let balance: number;
  let qualifying: number;
  if (r.points > 0) {
    const { "expiry.months": months } = await numberSettings(tx, ["expiry.months"]);
    ({ lot, movementId, balance, qualifying } = await creditLot(tx, {
      me,
      lot: {
        companyId,
        category: r.category,
        amount: r.points,
        earnedAt: now,
        availableAt: now,
        expiresAt: addMonths(now, months),
        qualifying: r.qualifying,
      },
      spendable: true,
      movement: { ...fields, type: "adjust" },
      key: `adjustment:${r.id}`,
      audit: deps.audit,
      clientIp: a.clientIp,
    }));
  } else {
    const taken = await pickLots(tx, r.customerId, -r.points, now);
    await drawFromLots(tx, taken);
    balance = me.pointsBalance + r.points;
    const [row] = await tx
      .insert(pointsMovement)
      .values({
        ...fields,
        customerId: r.customerId,
        type: "adjust",
        points: r.points,
        balanceAfter: balance,
        companyId,
        sourceKey: `adjust:adjustment:${r.id}`,
      })
      .returning({ id: pointsMovement.id });
    movementId = row!.id;
    await tx.insert(pointsMovementLot).values(taken.map((t) => ({ movementId, lotId: t.lotId, points: -t.points })));
    qualifying = await qualifyingAt(tx, r.customerId, now);
    await tx
      .update(customer)
      .set({ pointsBalance: balance, qualifyingPoints12m: qualifying })
      .where(eq(customer.id, r.customerId));
  }

  await deps.audit.write(
    {
      action: "points.adjust",
      actorLoginId: r.requestedByLoginId,
      approverLoginId: a.approverLoginId,
      branchId: a.branchId,
      customerId: r.customerId,
      targetType: "points_movement",
      targetId: movementId,
      before: { balance: me.pointsBalance },
      after: {
        balance,
        points: r.points,
        category: r.category,
        qualifying: r.qualifying,
        adjustmentRequestId: r.id,
        ...(lot ? { lotId: lot.id, expiresAt: lot.expiresAt.toISOString() } : {}),
      },
      reason: r.reason,
    },
    { clientIp: a.clientIp },
    tx,
  );
  await raiseTier(tx, deps, {
    customerId: r.customerId,
    from: me.tier,
    qualifying,
    at: now,
    actorLoginId: a.approverLoginId ?? r.requestedByLoginId,
  });
  await tx
    .update(adjustmentRequest)
    .set({ status: "applied", decidedByLoginId: a.approverLoginId, decidedAt: a.approverLoginId ? now : null })
    .where(eq(adjustmentRequest.id, r.id));
}
