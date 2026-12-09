import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { durationsSettingRoute, pricesSettingViewRoute, putDurationsSettingRoute } from "@wg/contract";
import type { DurationRate, Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { service, serviceRate } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Duration = z.infer<typeof DurationRate>;

export const PRICES: Area = { name: "prices", needsPassword: true, refreshes: ["prices"] };
// the public price list shows each duration too
const DURATIONS: Area = { name: "durations", needsPassword: false, refreshes: ["prices"] };

// the Services priced by Size Class, in menu order, with every rate
async function sizeClassRates(db: Pick<Db, "select">) {
  const rows = await db
    .select({ svc: service, rate: serviceRate })
    .from(serviceRate)
    .innerJoin(service, eq(service.id, serviceRate.serviceId))
    .where(eq(service.pricing, "size_class"))
    .orderBy(asc(service.sort), asc(service.code), asc(serviceRate.sizeClass));
  const services = [...new Map(rows.map(({ svc }) => [svc.id, svc])).values()].map((svc) => ({
    id: svc.id,
    code: svc.code,
    name: svc.name as z.infer<typeof Translated>,
  }));
  return { services, rates: rows.map(({ rate }) => rate) };
}

export function rateSettingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(pricesSettingViewRoute, async (c) => {
    const refused = mayReadArea(c, PRICES);
    if (refused) return refused;
    const { services, rates } = await sizeClassRates(deps.db);
    return c.json(
      { services, rates: rates.map(({ serviceId, sizeClass, priceSen }) => ({ serviceId, sizeClass, priceSen })) },
      200,
    );
  });

  app.openapi(durationsSettingRoute, async (c) => {
    const refused = mayReadArea(c, DURATIONS);
    if (refused) return refused;
    const { services, rates } = await sizeClassRates(deps.db);
    return c.json(
      {
        services,
        rates: rates.map(({ serviceId, sizeClass, durationMin }) => ({ serviceId, sizeClass, durationMin })),
      },
      200,
    );
  });

  // Booking lines carry their own duration, and their Bay time is already claimed
  app.openapi(putDurationsSettingRoute, async (c) => {
    const { rates } = c.req.valid("json");
    const result = await saveArea(c, deps, DURATIONS, async (tx) => {
      const stored = await tx
        .select({
          serviceId: serviceRate.serviceId,
          sizeClass: serviceRate.sizeClass,
          durationMin: serviceRate.durationMin,
          code: service.code,
          pricing: service.pricing,
        })
        .from(serviceRate)
        .innerJoin(service, eq(service.id, serviceRate.serviceId))
        .where(inArray(serviceRate.serviceId, [...new Set(rates.map((r) => r.serviceId))]))
        .for("update", { of: serviceRate });
      const storedRate = (r: Duration) =>
        stored.find((s) => s.serviceId === r.serviceId && s.sizeClass === r.sizeClass && s.pricing === "size_class");
      if (rates.some((r) => !storedRate(r))) throw new Conflict("unknown-rate");

      const moved = rates.flatMap((rate) => {
        const old = storedRate(rate)!;
        return old.durationMin === rate.durationMin ? [] : [{ rate, code: old.code, was: old.durationMin }];
      });
      for (const { rate } of moved) {
        await tx
          .update(serviceRate)
          .set({ durationMin: rate.durationMin })
          .where(and(eq(serviceRate.serviceId, rate.serviceId), eq(serviceRate.sizeClass, rate.sizeClass)));
      }
      const line = (m: (typeof moved)[number], durationMin: number) => ({
        service: m.code,
        sizeClass: m.rate.sizeClass,
        durationMin,
      });
      return {
        saved: { rates },
        changed: moved.length
          ? {
              before: { rates: moved.map((m) => line(m, m.was)) },
              after: { rates: moved.map((m) => line(m, m.rate.durationMin)) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
