import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq } from "drizzle-orm";
import { v7 } from "uuid";
import { clubRewardRedeemRoute, clubRewardsRoute, clubVouchersRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { lockCustomer } from "../customers.js";
import type { Db } from "../db/client.js";
import { company, customer, reward, service, voucher } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { freeLots } from "../jobs/bill.js";
import { commitOrRefuse, Conflict } from "../jobs/change.js";
import { numberSettings } from "../settings.js";
import { addMonths } from "../time.js";
import { pickLots, spendFromLots } from "./ledger.js";
import { memberCustomerId } from "./member.js";
import {
  asCompanyRef,
  companyRef,
  coversView,
  selectVouchers,
  voucherTokenHash,
  voucherView,
  wallet,
} from "./vouchers.js";
import type { Text } from "./vouchers.js";

type Reader = Pick<Db, "select">;

const NOTICE: Text = {
  en: "An unused Voucher returns nothing when it expires: the Points spent on it don't come back.",
  ms: "Baucar yang tidak digunakan tidak memulangkan apa-apa apabila tamat tempoh: Mata yang dibelanjakan tidak dikembalikan.",
  "zh-CN": "优惠券过期未使用将不予退还：兑换时所用的积分不会返还。",
};

// nothing is spendable while in Points Debt, and never what's on hold
export async function spendableOf(db: Reader, customerId: string, now: Date) {
  const [me] = await db.select({ balance: customer.pointsBalance }).from(customer).where(eq(customer.id, customerId));
  const debt = Math.max(0, -me!.balance);
  const spendable = debt ? 0 : (await freeLots(db, customerId, now)).reduce((sum, l) => sum + l.free, 0);
  return { spendable, debt };
}

async function rewardsView(db: Reader, customerId: string, now: Date) {
  const { spendable, debt } = await spendableOf(db, customerId, now);
  const rows = await db
    .select({ r: reward, company: companyRef, serviceName: service.name })
    .from(reward)
    .innerJoin(company, eq(company.id, reward.companyId))
    .leftJoin(service, eq(service.id, reward.serviceId))
    .where(eq(reward.active, true))
    .orderBy(asc(reward.pointsCost), asc(reward.id));
  const { "voucher.months": voucherMonths } = await numberSettings(db, ["voucher.months"]);
  return {
    spendable,
    debt,
    voucherMonths,
    notice: NOTICE,
    rewards: rows.map(({ r, company: c, serviceName }) => ({
      id: r.id,
      company: asCompanyRef(c),
      name: r.name as Text,
      description: r.description as Text,
      pointsCost: r.pointsCost,
      covers: coversView(r.voucherValueSen, { id: r.serviceId, name: serviceName }),
      pointsShort: Math.max(0, r.pointsCost - spendable),
    })),
  };
}

export function rewardRoutes(app: OpenAPIHono<AppEnv>, config: Config, { db, clock, audit }: Deps) {
  app.openapi(clubRewardsRoute, async (c) =>
    c.json(await rewardsView(db, memberCustomerId(c), await clock.now()), 200),
  );

  app.openapi(clubVouchersRoute, async (c) =>
    c.json({ vouchers: await wallet(db, config.authSecret, memberCustomerId(c), await clock.now()) }, 200),
  );

  app.openapi(clubRewardRedeemRoute, async (c) => {
    const customerId = memberCustomerId(c);
    const [r] = await db
      .select()
      .from(reward)
      .where(and(eq(reward.id, c.req.valid("param").id), eq(reward.active, true)));
    if (!r) return problem(c, 404, "not-found");
    const now = await clock.now();
    const record = actorAudit(c, audit, { branchId: null, customerId });

    const result = await commitOrRefuse(db, async (tx) => {
      const me = await lockCustomer(tx, customerId);
      if (me.pointsBalance < 0) throw new Conflict("points-debt");
      const taken = await pickLots(tx, customerId, r.pointsCost, now);
      const voucherId = v7();
      const spent = await spendFromLots(
        tx,
        {
          customerId,
          category: "reward_redemption",
          companyId: r.companyId,
          branchId: null,
          actorLoginId: c.get("auth").login.id,
          linkedType: "voucher",
          linkedId: voucherId,
          at: now,
          sourceKey: `spend:voucher:${voucherId}`,
        },
        taken,
      );
      await record(
        {
          action: "points.spend",
          targetType: "points_movement",
          targetId: spent.movementId,
          after: { rewardId: r.id, voucherId, points: spent.points, balanceAfter: spent.balanceAfter, lots: taken },
        },
        tx,
      );

      const { "voucher.months": months } = await numberSettings(tx, ["voucher.months"]);
      const expiresAt = addMonths(now, months);
      await tx.insert(voucher).values({
        id: voucherId,
        customerId,
        companyId: r.companyId,
        rewardId: r.id,
        kind: "reward",
        covers: r.voucherValueSen !== null ? { valueSen: r.voucherValueSen } : { serviceId: r.serviceId },
        pointsSpent: r.pointsCost,
        tokenHash: voucherTokenHash(config.authSecret, voucherId),
        expiresAt,
        status: "active",
      });
      await record(
        {
          action: "voucher.issue",
          targetType: "voucher",
          targetId: voucherId,
          after: { kind: "reward", rewardId: r.id, pointsSpent: r.pointsCost, expiresAt: expiresAt.toISOString() },
        },
        tx,
      );
      return voucherId;
    });
    if ("refused" in result) return problem(c, 422, result.refused);

    const [row] = await selectVouchers(db, eq(voucher.id, result.done));
    const { spendable } = await spendableOf(db, customerId, now);
    return c.json({ voucher: await voucherView(row!, config.authSecret, now), spendable }, 201);
  });
}
