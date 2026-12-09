import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import { branchHoursSettingRoute, putBranchHoursSettingRoute } from "@wg/contract";
import type { BranchDayHours } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { branchHours } from "../db/schema/index.js";
import { hhmm } from "../time.js";
import { branchRefs, knownBranches } from "./branch-refs.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Day = z.infer<typeof BranchDayHours>;

const HOURS: Area = { name: "branch_hours", needsPassword: false, refreshes: ["branches"] };

const dayOf = (row: typeof branchHours.$inferSelect): Day => ({
  branchId: row.branchId,
  weekday: row.weekday,
  opensAt: row.opensAt && hhmm(row.opensAt),
  closesAt: row.closesAt && hhmm(row.closesAt),
});

export function branchHoursRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(branchHoursSettingRoute, async (c) => {
    const refused = mayReadArea(c, HOURS);
    if (refused) return refused;
    const rows = await deps.db.select().from(branchHours).orderBy(asc(branchHours.branchId), asc(branchHours.weekday));
    return c.json({ branches: await branchRefs(deps.db), hours: rows.map(dayOf) }, 200);
  });

  // Bookings already made keep their Bay time; only new ones follow these hours
  app.openapi(putBranchHoursSettingRoute, async (c) => {
    const { hours } = c.req.valid("json");
    const result = await saveArea(c, deps, HOURS, async (tx) => {
      await knownBranches(
        tx,
        hours.map((h) => h.branchId),
      );
      const stored = await tx
        .select()
        .from(branchHours)
        .where(
          inArray(
            branchHours.branchId,
            hours.map((h) => h.branchId),
          ),
        )
        .for("update");
      const moved = hours.flatMap((day) => {
        const old = stored.find((r) => r.branchId === day.branchId && r.weekday === day.weekday);
        const was = old ? dayOf(old) : null;
        return was?.opensAt === day.opensAt && was.closesAt === day.closesAt ? [] : [{ was, day }];
      });
      for (const { day } of moved) {
        await tx
          .insert(branchHours)
          .values(day)
          .onConflictDoUpdate({
            target: [branchHours.branchId, branchHours.weekday],
            set: { opensAt: day.opensAt, closesAt: day.closesAt, updatedAt: sql`now()` },
          });
      }
      return {
        saved: { hours },
        changed: moved.length
          ? {
              before: { hours: moved.flatMap((m) => (m.was ? [m.was] : [])) },
              after: { hours: moved.map((m) => m.day) },
            }
          : null,
      };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
