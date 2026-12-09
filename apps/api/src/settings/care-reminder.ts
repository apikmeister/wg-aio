import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, sql } from "drizzle-orm";
import { careReminderSettingRoute, putCareReminderSettingRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { setting } from "../db/schema/index.js";
import { numberSettings } from "../settings.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

const CARE: Area = { name: "care_reminder", needsPassword: false, refreshes: [] };
const KEY = "care_reminder.months";

export function careReminderRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  app.openapi(careReminderSettingRoute, async (c) => {
    const refused = mayReadArea(c, CARE);
    if (refused) return refused;
    const { [KEY]: months } = await numberSettings(deps.db, [KEY]);
    return c.json({ months }, 200);
  });

  // a reminder already set keeps its due date; the interval is read at each collection
  app.openapi(putCareReminderSettingRoute, async (c) => {
    const { months } = c.req.valid("json");
    const result = await saveArea(c, deps, CARE, async (tx, actorId) => {
      await tx.select({ key: setting.key }).from(setting).where(eq(setting.key, KEY)).for("update");
      const { [KEY]: was } = await numberSettings(tx, [KEY]);
      if (was === months) return { saved: { months }, changed: null };
      await tx
        .insert(setting)
        .values({ key: KEY, value: months, updatedByLoginId: actorId })
        .onConflictDoUpdate({
          target: setting.key,
          set: { value: months, updatedByLoginId: actorId, updatedAt: sql`now()` },
        });
      return { saved: { months }, changed: { before: { months: was }, after: { months } } };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
