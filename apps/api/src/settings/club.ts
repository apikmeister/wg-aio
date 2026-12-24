import type { OpenAPIHono } from "@hono/zod-openapi";
import { inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { clubSettingsRoute, putClubSettingsRoute, TIERS } from "@wg/contract";
import type { ClubSettings } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { setting } from "../db/schema/index.js";
import { numberSettings } from "../settings.js";
import type { SettingKey } from "../settings.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Club = z.infer<typeof ClubSettings>;
type Branch = Record<string, unknown>;

// nothing on the public site shows these numbers
// the Deposit amounts show on the public Booking Terms
const CLUB: Area = { name: "club", needsPassword: true, refreshes: ["booking-terms"] };

// each stored setting and where it sits in the Owner's form
const FIELDS = [
  ["earn.detailing_points_per_rm", ["earn", "detailingPointsPerRm"]],
  ["earn.car_rm_per_point", ["earn", "carRmPerPoint"]],
  ...TIERS.flatMap(
    (t) =>
      [
        [`tier.${t}.threshold`, ["tiers", t, "threshold"]],
        [`tier.${t}.discount_pct`, ["tiers", t, "discountPct"]],
        [`tier.${t}.multiplier`, ["tiers", t, "multiplier"]],
      ] as const,
  ),
  ["lock.job_days", ["pendingDays", "job"]],
  ["lock.car_days", ["pendingDays", "car"]],
  ["expiry.months", ["expiryMonths"]],
  ["deposit.fixed_sen", ["deposits", "bookingFixedSen"]],
  ["deposit.min_booking_sen", ["deposits", "bookingMinSen"]],
  ["deposit.quotation_pct", ["deposits", "quotationPct"]],
  ["car_discount.cap_sen", ["carDiscountCapSen"]],
  ["referral.points", ["referralPoints"]],
  ["voucher.months", ["vouchers", "months"]],
  ["voucher_return.days", ["vouchers", "cancelledReturnDays"]],
] as const satisfies readonly (readonly [SettingKey, readonly string[]])[];

type ClubKey = (typeof FIELDS)[number][0];
type Values = Record<ClubKey, number>;

const CLUB_KEYS: ClubKey[] = FIELDS.map(([key]) => key);

function settingsFromForm(form: Club): Values {
  const valueAt = (path: readonly string[]) => path.reduce<unknown>((at, step) => (at as Branch)[step], form);
  return Object.fromEntries(FIELDS.map(([key, path]) => [key, valueAt(path)])) as Values;
}

function formFromSettings(values: Values): Club {
  const form: Branch = {};
  for (const [key, path] of FIELDS) {
    const parent = path.slice(0, -1).reduce<Branch>((at, step) => (at[step] ??= {}) as Branch, form);
    parent[path.at(-1)!] = values[key];
  }
  return form as Club;
}

const current = (db: Pick<Db, "select">) => numberSettings(db, CLUB_KEYS);

export function clubSettingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(clubSettingsRoute, async (c) => {
    const refused = mayReadArea(c, CLUB);
    if (refused) return refused;
    return c.json(formFromSettings(await current(deps.db)), 200);
  });

  // Lots, Vouchers and Bookings carry their own dates and amounts, so only what comes next follows these
  app.openapi(putClubSettingsRoute, async (c) => {
    const wanted = settingsFromForm(c.req.valid("json"));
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
        saved: formFromSettings(wanted),
        changed: moved.length ? { before: pick(was), after: pick(wanted) } : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
