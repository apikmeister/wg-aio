import type { OpenAPIHono } from "@hono/zod-openapi";
import { inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { clubSettingsRoute, putClubSettingsRoute } from "@wg/contract";
import type { ClubSettings } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { setting } from "../db/schema/index.js";
import { numberSettings } from "../settings.js";
import type { SettingKey } from "../settings.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Club = z.infer<typeof ClubSettings>;

// nothing on the public site shows these numbers
const CLUB: Area = { name: "club", needsPassword: true, refreshes: [] };

const CLUB_KEYS = [
  "earn.detailing_points_per_rm",
  "earn.car_rm_per_point",
  ...(["silver", "gold", "platinum", "black"] as const).flatMap(
    (t) => [`tier.${t}.threshold`, `tier.${t}.discount_pct`, `tier.${t}.multiplier`] as const,
  ),
  "lock.job_days",
  "lock.car_days",
  "expiry.months",
  "deposit.fixed_sen",
  "deposit.min_booking_sen",
  "deposit.quotation_pct",
  "car_discount.cap_sen",
  "referral.points",
  "voucher.months",
  "voucher_return.days",
] satisfies SettingKey[];

type ClubKey = (typeof CLUB_KEYS)[number];
type Values = Record<ClubKey, number>;

const keyed = (c: Club): Values => ({
  "earn.detailing_points_per_rm": c.earn.detailingPointsPerRm,
  "earn.car_rm_per_point": c.earn.carRmPerPoint,
  "tier.silver.threshold": c.tiers.silver.threshold,
  "tier.silver.discount_pct": c.tiers.silver.discountPct,
  "tier.silver.multiplier": c.tiers.silver.multiplier,
  "tier.gold.threshold": c.tiers.gold.threshold,
  "tier.gold.discount_pct": c.tiers.gold.discountPct,
  "tier.gold.multiplier": c.tiers.gold.multiplier,
  "tier.platinum.threshold": c.tiers.platinum.threshold,
  "tier.platinum.discount_pct": c.tiers.platinum.discountPct,
  "tier.platinum.multiplier": c.tiers.platinum.multiplier,
  "tier.black.threshold": c.tiers.black.threshold,
  "tier.black.discount_pct": c.tiers.black.discountPct,
  "tier.black.multiplier": c.tiers.black.multiplier,
  "lock.job_days": c.pendingDays.job,
  "lock.car_days": c.pendingDays.car,
  "expiry.months": c.expiryMonths,
  "deposit.fixed_sen": c.deposits.bookingFixedSen,
  "deposit.min_booking_sen": c.deposits.bookingMinSen,
  "deposit.quotation_pct": c.deposits.quotationPct,
  "car_discount.cap_sen": c.carDiscountCapSen,
  "referral.points": c.referralPoints,
  "voucher.months": c.vouchers.months,
  "voucher_return.days": c.vouchers.cancelledReturnDays,
});

const tier = (v: Values, t: "silver" | "gold" | "platinum" | "black") => ({
  threshold: v[`tier.${t}.threshold`],
  discountPct: v[`tier.${t}.discount_pct`],
  multiplier: v[`tier.${t}.multiplier`],
});

const nested = (v: Values): Club => ({
  earn: { detailingPointsPerRm: v["earn.detailing_points_per_rm"], carRmPerPoint: v["earn.car_rm_per_point"] },
  tiers: {
    silver: tier(v, "silver"),
    gold: tier(v, "gold"),
    platinum: tier(v, "platinum"),
    black: tier(v, "black"),
  },
  pendingDays: { job: v["lock.job_days"], car: v["lock.car_days"] },
  expiryMonths: v["expiry.months"],
  deposits: {
    bookingFixedSen: v["deposit.fixed_sen"],
    bookingMinSen: v["deposit.min_booking_sen"],
    quotationPct: v["deposit.quotation_pct"],
  },
  carDiscountCapSen: v["car_discount.cap_sen"],
  referralPoints: v["referral.points"],
  vouchers: { months: v["voucher.months"], cancelledReturnDays: v["voucher_return.days"] },
});

const current = (db: Pick<Db, "select">) => numberSettings(db, CLUB_KEYS);

export function clubSettingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(clubSettingsRoute, async (c) => {
    const refused = mayReadArea(c, CLUB);
    if (refused) return refused;
    return c.json(nested(await current(deps.db)), 200);
  });

  // Lots, Vouchers and Bookings carry their own dates and amounts, so only what comes next follows these
  app.openapi(putClubSettingsRoute, async (c) => {
    const wanted = keyed(c.req.valid("json"));
    const result = await saveArea(c, deps, CLUB, async (tx, actorId) => {
      await tx.select({ key: setting.key }).from(setting).where(inArray(setting.key, CLUB_KEYS)).for("update");
      const was = await current(tx);
      const moved = CLUB_KEYS.filter((key) => was[key] !== wanted[key]);
      for (const key of moved) {
        await tx
          .insert(setting)
          .values({ key, value: wanted[key], updatedByLoginId: actorId })
          .onConflictDoUpdate({
            target: setting.key,
            set: { value: wanted[key], updatedByLoginId: actorId, updatedAt: sql`now()` },
          });
      }
      const pick = (values: Values) => Object.fromEntries(moved.map((key) => [key, values[key]]));
      return {
        saved: nested({ ...was, ...wanted }),
        changed: moved.length ? { before: pick(was), after: pick(wanted) } : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
