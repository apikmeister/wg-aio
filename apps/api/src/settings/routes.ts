import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, inArray } from "drizzle-orm";
import { pricesSettingRoute } from "@wg/contract";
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
type Change<T> = (tx: Writer) => Promise<{ before: Snapshot; after: Snapshot; saved: T }>;

// every settings area saves the same way: permission, maybe the password, audited, then the public pages refreshed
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
      const { before, after, saved } = await change(tx);
      await record({ action: `settings.${area.name}`, targetType: "settings", before, after }, tx);
      return saved;
    },
    "conflict",
  );
  if ("refused" in result) return { refused: problem(c, 422, result.refused) };
  await deps.cache.refresh(area.refreshes);
  return { saved: result.done };
}

const PRICES: Area = { name: "prices", needsPassword: true, refreshes: ["prices"] };

export function settingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  // Bookings keep the prices on their own lines, so nothing made before changes
  app.openapi(pricesSettingRoute, async (c) => {
    const { rates } = c.req.valid("json");
    const result = await saveArea(c, deps, PRICES, async (tx) => {
      const current = await tx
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
      const was = (r: (typeof rates)[number]) =>
        current.find((x) => x.serviceId === r.serviceId && x.sizeClass === r.sizeClass && x.pricing === "size_class");
      if (rates.some((r) => !was(r))) throw new Conflict("unknown-rate");

      const changed = rates.filter((r) => was(r)!.priceSen !== r.priceSen);
      for (const r of changed) {
        await tx
          .update(serviceRate)
          .set({ priceSen: r.priceSen })
          .where(and(eq(serviceRate.serviceId, r.serviceId), eq(serviceRate.sizeClass, r.sizeClass)));
      }
      const row = (r: (typeof rates)[number], priceSen: number) => ({
        service: was(r)!.code,
        sizeClass: r.sizeClass,
        priceSen,
      });
      return {
        before: { rates: changed.map((r) => row(r, was(r)!.priceSen)) },
        after: { rates: changed.map((r) => row(r, r.priceSen)) },
        saved: { rates },
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
