import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, eq, inArray } from "drizzle-orm";
import { v7 } from "uuid";
import type { z } from "zod";
import { putRewardsSettingRoute, rewardsSettingRoute } from "@wg/contract";
import type { RewardRow } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { company, reward } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import { settingsServices } from "./branch-services.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Row = z.infer<typeof RewardRow>;

const REWARDS: Area = { name: "rewards", needsPassword: false, refreshes: ["rewards"] };

const rowOf = (r: typeof reward.$inferSelect, companyCode: Row["company"]): Row => ({
  id: r.id,
  company: companyCode,
  name: r.name as Row["name"],
  description: r.description as Row["description"],
  pointsCost: r.pointsCost,
  covers: r.voucherValueSen !== null ? { valueSen: r.voucherValueSen } : { serviceId: r.serviceId! },
  active: r.active,
});

// jsonb keeps its own key order, so compare with the keys sorted
const canonical = (value: unknown): unknown =>
  value && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([k, v]) => [k, canonical(v)]),
      )
    : value;
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

async function rewardRows(db: Pick<Db, "select">, ids?: string[]) {
  const query = db
    .select({ r: reward, code: company.code })
    .from(reward)
    .innerJoin(company, eq(company.id, reward.companyId))
    .where(ids ? inArray(reward.id, ids) : undefined)
    .orderBy(asc(reward.pointsCost), asc(reward.id));
  return (await query).map(({ r, code }) => rowOf(r, code));
}

export function rewardSettingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(rewardsSettingRoute, async (c) => {
    const refused = mayReadArea(c, REWARDS);
    if (refused) return refused;
    const [services, rewards] = await Promise.all([settingsServices(deps.db), rewardRows(deps.db)]);
    return c.json({ services, rewards }, 200);
  });

  // never deleted; a Voucher keeps the value or Service and the Points it was got with
  app.openapi(putRewardsSettingRoute, async (c) => {
    const { rewards } = c.req.valid("json");
    const result = await saveArea(c, deps, REWARDS, async (tx) => {
      const companies = await tx.select({ id: company.id, code: company.code }).from(company);
      const services = await settingsServices(tx);
      const covered = rewards.flatMap((r) => ("serviceId" in r.covers ? [r.covers.serviceId] : []));
      if (covered.some((id) => !services.some((s) => s.id === id))) throw new Conflict("unknown-service");

      const ids = rewards.flatMap((r) => (r.id ? [r.id] : []));
      if (ids.length) await tx.select({ id: reward.id }).from(reward).where(inArray(reward.id, ids)).for("update");
      const stored = ids.length ? await rewardRows(tx, ids) : [];

      const moved: { was: Row | undefined; now: Row }[] = [];
      const saved: Row[] = [];
      for (const wanted of rewards) {
        const was = wanted.id ? stored.find((s) => s.id === wanted.id) : undefined;
        if (wanted.id && !was) throw new Conflict("unknown-reward");
        const row: Row = { ...wanted, id: wanted.id ?? v7() };
        saved.push(row);
        if (was && same(was, row)) continue;
        const companyId = companies.find((co) => co.code === row.company)?.id;
        if (!companyId) throw new Conflict("conflict");
        const values = {
          companyId,
          name: row.name,
          description: row.description,
          pointsCost: row.pointsCost,
          voucherValueSen: "valueSen" in row.covers ? row.covers.valueSen : null,
          serviceId: "serviceId" in row.covers ? row.covers.serviceId : null,
          active: row.active,
        };
        if (was) await tx.update(reward).set(values).where(eq(reward.id, row.id));
        else await tx.insert(reward).values({ id: row.id, ...values });
        moved.push({ was, now: row });
      }
      return {
        saved: { rewards: saved },
        changed: moved.length
          ? {
              before: { rewards: moved.flatMap((m) => (m.was ? [m.was] : [])) },
              after: { rewards: moved.map((m) => m.now) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
