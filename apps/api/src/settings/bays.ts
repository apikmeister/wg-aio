import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { v7 } from "uuid";
import type { z } from "zod";
import { baysSettingRoute, putBaysSettingRoute } from "@wg/contract";
import type { BayRow } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { isUniqueViolation } from "../db/errors.js";
import { bay, bayClaim } from "../db/schema/index.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { branchRefs, knownBranches } from "./branch-refs.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Row = z.infer<typeof BayRow>;

// no public page lists Bays
const BAYS: Area = { name: "bays", needsPassword: false, refreshes: [] };

const rowOf = ({ id, branchId, code, type, active }: typeof bay.$inferSelect): Row => ({
  id,
  branchId,
  code,
  type,
  active,
});

async function codeFree<T>(write: Promise<T>) {
  try {
    return await write;
  } catch (e) {
    if (isUniqueViolation(e)) throw new Conflict("bay-code-taken");
    throw e;
  }
}

async function stillBooked(tx: Writer, bayIds: string[], now: Date) {
  if (!bayIds.length) return false;
  const [claim] = await tx
    .select({ id: bayClaim.id })
    .from(bayClaim)
    .where(and(inArray(bayClaim.bayId, bayIds), gt(sql`upper(${bayClaim.timeRange})`, now)))
    .limit(1);
  return !!claim;
}

export function baySettingsRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(baysSettingRoute, async (c) => {
    const refused = mayReadArea(c, BAYS);
    if (refused) return refused;
    const rows = await deps.db.select().from(bay).orderBy(asc(bay.branchId), asc(bay.code));
    return c.json({ branches: await branchRefs(deps.db), bays: rows.map(rowOf) }, 200);
  });

  // never deleted, so the Bookings and Jobs that used a Bay keep it
  app.openapi(putBaysSettingRoute, async (c) => {
    const { bays } = c.req.valid("json");
    const now = await deps.clock.now();
    const result = await saveArea(c, deps, BAYS, async (tx) => {
      await knownBranches(
        tx,
        bays.map((b) => b.branchId),
      );
      const ids = bays.flatMap((b) => (b.id ? [b.id] : []));
      const stored = ids.length ? await tx.select().from(bay).where(inArray(bay.id, ids)).for("update") : [];
      const edits = bays.map((wanted) => {
        const old = wanted.id ? stored.find((s) => s.id === wanted.id) : undefined;
        if (wanted.id && old?.branchId !== wanted.branchId) throw new Conflict("unknown-bay");
        return { wanted, was: old && rowOf(old) };
      });
      // a Bay that loses work it takes would strand the Bookings already on it
      const narrowed = edits.flatMap(({ wanted, was }) =>
        was && ((was.active && !wanted.active) || was.type !== wanted.type) ? [was.id] : [],
      );
      if (await stillBooked(tx, narrowed, now)) throw new Conflict("bay-in-use");

      const moved: { was: Row | undefined; now: Row }[] = [];
      const saved: Row[] = [];
      for (const { wanted, was } of edits) {
        const row = { ...wanted, id: wanted.id ?? v7() };
        saved.push(row);
        if (!was) {
          await codeFree(tx.insert(bay).values(row));
        } else if (was.code !== row.code || was.type !== row.type || was.active !== row.active) {
          await codeFree(
            tx.update(bay).set({ code: row.code, type: row.type, active: row.active }).where(eq(bay.id, row.id)),
          );
        } else continue;
        moved.push({ was, now: row });
      }
      return {
        saved: { bays: saved },
        changed: moved.length
          ? {
              before: { bays: moved.flatMap((m) => (m.was ? [m.was] : [])) },
              after: { bays: moved.map((m) => m.now) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
