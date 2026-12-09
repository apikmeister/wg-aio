import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { closedDatesSettingRoute, putBranchClosedDatesRoute, putPublicHolidaysRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { isUniqueViolation } from "../db/errors.js";
import { branch, closedDate } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { mytDay } from "../time.js";
import { knownBranches } from "./branch-refs.js";
import { mayReadArea, saveArea } from "./save-area.js";
import type { Area } from "./save-area.js";

type Kind = (typeof closedDate.$inferSelect)["kind"];
type Reason = z.infer<typeof Translated>;
type Day = { branchId: string | null; date: string; reason: Reason };

// each save covers one scope, so it can only ever reach that scope's rows
const HOLIDAYS: Area = { name: "public_holidays", needsPassword: false, refreshes: ["closed-dates"] };
const branchDates = (branchId: string): Area => ({
  name: "closed_dates",
  needsPassword: false,
  refreshes: ["closed-dates"],
  branchId,
});

const keyOf = (d: { branchId: string | null; date: string }) => `${d.branchId ?? "all"}:${d.date}`;
const reasonKey = (r: Reason) => JSON.stringify([r.en, r.ms ?? null, r["zh-CN"] ?? null]);
const byDate = (a: Day, b: Day) => a.date.localeCompare(b.date) || keyOf(a).localeCompare(keyOf(b));

// the scope's days from today on become exactly these; Bookings already made on a newly closed day stay put
async function replaceScope(
  tx: Writer,
  kind: Kind,
  stored: (typeof closedDate.$inferSelect)[],
  wanted: Day[],
  today: string,
) {
  const all = stored.map((r) => ({ id: r.id, branchId: r.branchId, date: r.date, reason: r.reason as Reason }));
  // days gone by are fixed: one sent back must match, one left out is kept
  for (const day of wanted.filter((w) => w.date < today)) {
    const old = all.find((r) => keyOf(r) === keyOf(day));
    if (!old || reasonKey(old.reason) !== reasonKey(day.reason)) throw new Conflict("past-date");
  }
  const was = all.filter((r) => r.date >= today);
  const coming = wanted.filter((w) => w.date >= today);

  const removed = was.filter((r) => !coming.some((w) => keyOf(w) === keyOf(r)));
  const added = coming.filter((w) => !was.some((r) => keyOf(r) === keyOf(w)));
  const reworded = coming.flatMap((w) => {
    const old = was.find((r) => keyOf(r) === keyOf(w));
    return old && reasonKey(old.reason) !== reasonKey(w.reason) ? [{ old, now: w }] : [];
  });
  if (removed.length) {
    await tx.delete(closedDate).where(
      inArray(
        closedDate.id,
        removed.map((r) => r.id),
      ),
    );
  }
  for (const { old, now } of reworded) {
    await tx.update(closedDate).set({ reason: now.reason }).where(eq(closedDate.id, old.id));
  }
  if (added.length) {
    try {
      await tx.insert(closedDate).values(added.map((d) => ({ ...d, kind })));
    } catch (e) {
      if (isUniqueViolation(e)) throw new Conflict("already-closed");
      throw e;
    }
  }
  if (!removed.length && !added.length && !reworded.length) return null;
  const view = ({ branchId, date, reason }: Day) => ({ branchId, date, reason });
  return {
    before: { dates: [...removed, ...reworded.map((r) => r.old)].sort(byDate).map(view) },
    after: { dates: [...added, ...reworded.map((r) => r.now)].sort(byDate).map(view) },
  };
}

export function closedDatesRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;
  const today = async () => mytDay(await clock.now());

  // the Owner gets every row; a Branch Manager the rows that close their Branch, editing only its own
  app.openapi(closedDatesSettingRoute, async (c) => {
    const actor = c.get("auth").actor;
    const isOwner = !!actor && can(actor, "settings.edit", { setting: HOLIDAYS.name }).ok;
    const ownBranch = actor?.branchId ?? null;
    const refused = isOwner ? undefined : mayReadArea(c, ownBranch ? branchDates(ownBranch) : HOLIDAYS);
    if (refused) return refused;
    const from = await today();
    const rows = await db
      .select({ row: closedDate, branch: { id: branch.id, code: branch.code, name: branch.name } })
      .from(closedDate)
      .leftJoin(branch, eq(branch.id, closedDate.branchId))
      .where(isOwner ? undefined : or(isNull(closedDate.branchId), eq(closedDate.branchId, ownBranch!)))
      .orderBy(asc(closedDate.date), sql`${branch.code} NULLS FIRST`);
    const inScope = (row: typeof closedDate.$inferSelect) =>
      isOwner || (row.kind === "branch" && row.branchId === ownBranch);
    return c.json(
      {
        closedDates: rows.map(({ row, branch: b }) => ({
          id: row.id,
          date: row.date,
          kind: row.kind,
          branch: b && { ...b, name: b.name as Reason },
          reason: row.reason as Reason,
          editable: inScope(row) && row.date >= from,
        })),
      },
      200,
    );
  });

  app.openapi(putPublicHolidaysRoute, async (c) => {
    const { holidays } = c.req.valid("json");
    const from = await today();
    const result = await saveArea(c, deps, HOLIDAYS, async (tx) => {
      await knownBranches(
        tx,
        holidays.flatMap((h) => (h.branchId ? [h.branchId] : [])),
      );
      const stored = await tx.select().from(closedDate).where(eq(closedDate.kind, "public_holiday")).for("update");
      return { saved: { holidays }, changed: await replaceScope(tx, "public_holiday", stored, holidays, from) };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });

  app.openapi(putBranchClosedDatesRoute, async (c) => {
    const { branchId } = c.req.valid("param");
    const { dates } = c.req.valid("json");
    const area = branchDates(branchId);
    const refused = mayReadArea(c, area);
    if (refused) return refused;
    const [found] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!found) return problem(c, 404, "not-found");
    const from = await today();
    const result = await saveArea(c, deps, area, async (tx) => {
      const stored = await tx
        .select()
        .from(closedDate)
        .where(and(eq(closedDate.kind, "branch"), eq(closedDate.branchId, branchId)))
        .for("update");
      const wanted = dates.map((d) => ({ branchId, ...d }));
      return { saved: { dates }, changed: await replaceScope(tx, "branch", stored, wanted, from) };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
