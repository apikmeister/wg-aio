import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import type { z } from "zod";
import { pricesSettingRoute } from "@wg/contract";
import type { PriceRate } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { recentlyReauthed } from "../auth/sessions.js";
import type { DataSet } from "../cache.js";
import { service, serviceRate } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse, Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";

type Snapshot = Record<string, unknown>;
type Area = { name: string; needsPassword: boolean; refreshes: DataSet[] };
type Change<T> = (tx: Writer) => Promise<{ saved: T; changed: { before: Snapshot; after: Snapshot } | null }>;
type Rate = z.infer<typeof PriceRate>;

async function saveArea<T>(c: Context<AppEnv>, deps: Deps, area: Area, change: Change<T>) {
  const who = permittedActor(c, "settings.edit", { setting: area.name });
  if ("refused" in who) return { refused: who.refused };
  if (area.needsPassword && !recentlyReauthed(c.get("auth").reauthAt, deps.clock.realNow())) {
    return { refused: problem(c, 403, "reauth-required") };
  }
  const record = actorAudit(c, deps.audit, { branchId: null, customerId: null });
  const result = await commitOrRefuse(
    deps.db,
    async (tx) => {
      const { saved, changed } = await change(tx);
      if (changed) await record({ action: `settings.${area.name}`, targetType: "settings", ...changed }, tx);
      return { saved, changed: changed !== null };
    },
    "conflict",
  );
  if ("refused" in result) return { refused: problem(c, 422, result.refused) };
  if (result.done.changed) await deps.cache.refresh(area.refreshes);
  return { saved: result.done.saved };
}

const PRICES: Area = { name: "prices", needsPassword: true, refreshes: ["prices"] };

export function settingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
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
