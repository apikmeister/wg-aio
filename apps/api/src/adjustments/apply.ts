import { eq } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { changeTier, qualifiedTier, qualifyingAt, tierOrder, tierRules } from "../club/tiers.js";
import type { TierDeps } from "../club/tiers.js";
import { lockCustomer } from "../customers.js";
import {
  adjustmentRequest,
  branch,
  company,
  customer,
  pointsLot,
  pointsMovement,
  pointsMovementLot,
} from "../db/schema/index.js";
import type { Writer } from "../jobs/change.js";
import { drawFromLots, pickLots } from "../jobs/pay.js";
import { numberSettings } from "../settings.js";
import { addMonths } from "../time.js";

type Request = typeof adjustmentRequest.$inferSelect;

export type Applying = {
  request: Request;
  branchId: string | null;
  approverLoginId: string | null;
  now: Date;
  clientIp?: string | undefined;
};

// a Branch's own Company, or WG Detailing for the Owner, who has no Branch
async function issuingCompany(tx: Writer, branchId: string | null) {
  if (branchId) {
    const [row] = await tx.select({ id: branch.companyId }).from(branch).where(eq(branch.id, branchId));
    return row!.id;
  }
  const [row] = await tx.select({ id: company.id }).from(company).where(eq(company.code, "wg_detailing"));
  return row!.id;
}

// the Adjust movement, plus a Lot when it adds Points; the caller's transaction holds it all
export async function applyAdjustment(tx: Writer, deps: TierDeps & { audit: AuditWriter }, a: Applying) {
  const { request: r, now } = a;
  const me = await lockCustomer(tx, r.customerId);
  const companyId = await issuingCompany(tx, a.branchId);
  const balanceAfter = me.pointsBalance + r.points;

  const movement = async (type: "adjust" | "debt_repayment", points: number, lots: [string, number][]) => {
    const [row] = await tx
      .insert(pointsMovement)
      .values({
        customerId: r.customerId,
        type,
        category: type === "adjust" ? r.category : "debt_repayment",
        points,
        balanceAfter,
        companyId,
        branchId: a.branchId,
        actorLoginId: r.requestedByLoginId,
        approverLoginId: a.approverLoginId,
        reason: r.reason,
        linkedType: "adjustment_request",
        linkedId: r.id,
        at: now,
        sourceKey: `${type}:adjustment:${r.id}`,
      })
      .returning({ id: pointsMovement.id });
    await tx.insert(pointsMovementLot).values(lots.map(([lotId, p]) => ({ movementId: row!.id, lotId, points: p })));
    return row!.id;
  };

  let lot: { id: string; expiresAt: Date } | undefined;
  let movementId: string;
  if (r.points > 0) {
    const { "expiry.months": months } = await numberSettings(tx, ["expiry.months"]);
    // any Points Debt is paid off first, out of the new Lot
    const repaid = Math.min(r.points, Math.max(0, -me.pointsBalance));
    [lot] = await tx
      .insert(pointsLot)
      .values({
        customerId: r.customerId,
        companyId,
        category: r.category,
        amount: r.points,
        remaining: r.points - repaid,
        earnedAt: now,
        availableAt: now,
        expiresAt: addMonths(now, months),
        qualifying: r.qualifying,
        status: r.points > repaid ? "available" : "closed",
        sourceKey: `lot:adjustment:${r.id}`,
      })
      .returning({ id: pointsLot.id, expiresAt: pointsLot.expiresAt });
    movementId = await movement("adjust", r.points, [[lot!.id, r.points]]);
    if (repaid) await movement("debt_repayment", -repaid, [[lot!.id, -repaid]]);
  } else {
    const taken = await pickLots(tx, r.customerId, -r.points, now);
    await drawFromLots(tx, taken);
    movementId = await movement(
      "adjust",
      r.points,
      taken.map((t) => [t.lotId, -t.points]),
    );
  }

  const qualifying = await qualifyingAt(tx, r.customerId, now);
  await tx
    .update(customer)
    .set({ pointsBalance: balanceAfter, qualifyingPoints12m: qualifying })
    .where(eq(customer.id, r.customerId));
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
        balance: balanceAfter,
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

  const reached = qualifiedTier(await tierRules(tx), qualifying);
  if (tierOrder(reached) > tierOrder(me.tier)) {
    await changeTier(tx, deps, {
      customerId: r.customerId,
      from: me.tier,
      to: reached,
      reason: "qualifying_up",
      at: now,
      actorLoginId: a.approverLoginId ?? r.requestedByLoginId,
    });
  }
  await tx
    .update(adjustmentRequest)
    .set({ status: "applied", decidedByLoginId: a.approverLoginId, decidedAt: a.approverLoginId ? now : null })
    .where(eq(adjustmentRequest.id, r.id));
}
