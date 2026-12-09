import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { pricesSettingRoute } from "@wg/contract";
import type { PriceRate } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { service, serviceRate } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import { baySettingsRoutes } from "./bays.js";
import { bookingTermsRoutes } from "./booking-terms.js";
import { branchHoursRoutes } from "./branch-hours.js";
import { branchServicesRoutes } from "./branch-services.js";
import { careReminderRoutes } from "./care-reminder.js";
import { closedDatesRoutes } from "./closed-dates.js";
import { clubSettingsRoutes } from "./club.js";
import { PRICES, rateSettingsRoutes } from "./rates.js";
import { rewardSettingsRoutes } from "./rewards.js";
import { saveArea } from "./save-area.js";

type Rate = z.infer<typeof PriceRate>;

export function settingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  bookingTermsRoutes(app, deps);
  clubSettingsRoutes(app, deps);
  rateSettingsRoutes(app, deps);
  branchHoursRoutes(app, deps);
  closedDatesRoutes(app, deps);
  baySettingsRoutes(app, deps);
  branchServicesRoutes(app, deps);
  careReminderRoutes(app, deps);
  rewardSettingsRoutes(app, deps);

  // Bookings carry their own line prices, so they keep what they were made at
  app.openapi(pricesSettingRoute, async (c) => {
    const { rates } = c.req.valid("json");
    const result = await saveArea(c, deps, PRICES, async (tx) => {
      const stored = await tx
        .select({
          serviceId: serviceRate.serviceId,
          sizeClass: serviceRate.sizeClass,
          priceSen: serviceRate.priceSen,
          code: service.code,
          pricing: service.pricing,
        })
        .from(serviceRate)
        .innerJoin(service, eq(service.id, serviceRate.serviceId))
        .where(inArray(serviceRate.serviceId, [...new Set(rates.map((r) => r.serviceId))]))
        .for("update", { of: serviceRate });
      const storedRate = (r: Rate) =>
        stored.find((s) => s.serviceId === r.serviceId && s.sizeClass === r.sizeClass && s.pricing === "size_class");
      if (rates.some((r) => !storedRate(r))) throw new Conflict("unknown-rate");

      const moved = rates.flatMap((rate) => {
        const old = storedRate(rate)!;
        return old.priceSen === rate.priceSen ? [] : [{ rate, code: old.code, oldPriceSen: old.priceSen }];
      });
      for (const { rate } of moved) {
        await tx
          .update(serviceRate)
          .set({ priceSen: rate.priceSen })
          .where(and(eq(serviceRate.serviceId, rate.serviceId), eq(serviceRate.sizeClass, rate.sizeClass)));
      }
      const auditLine = (m: (typeof moved)[number], priceSen: number) => ({
        service: m.code,
        sizeClass: m.rate.sizeClass,
        priceSen,
      });
      return {
        saved: { rates },
        changed: moved.length
          ? {
              before: { rates: moved.map((m) => auditLine(m, m.oldPriceSen)) },
              after: { rates: moved.map((m) => auditLine(m, m.rate.priceSen)) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
