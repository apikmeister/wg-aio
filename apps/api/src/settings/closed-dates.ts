import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { z } from "zod";
import { closedDatesSettingRoute, putBranchClosedDatesRoute, putPublicHolidaysRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { isUniqueViolation } from "../db/errors.js";
import { branch, closedDate } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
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
const canonical = (r: Reason) => JSON.stringify([r.en, r.ms ?? null, r["zh-CN"] ?? null]);
const byDate = (a: Day, b: Day) => a.date.localeCompare(b.date) || keyOf(a).localeCompare(keyOf(b));

// the scope's rows become exactly these; Bookings already made on a newly closed day stay where they are
async function replaceScope(tx: Writer, kind: Kind, stored: (typeof closedDate.$inferSelect)[], wanted: Day[]) {
  const was = stored.map((r) => ({ id: r.id, branchId: r.branchId, date: r.date, reason: r.reason as Reason }));
  const removed = was.filter((r) => !wanted.some((w) => keyOf(w) === keyOf(r)));
  const added = wanted.filter((w) => !was.some((r) => keyOf(r) === keyOf(w)));
  const reworded = wanted.flatMap((w) => {
    const old = was.find((r) => keyOf(r) === keyOf(w));
    return old && canonical(old.reason) !== canonical(w.reason) ? [{ old, now: w }] : [];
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
  const { db } = deps;

  // the Owner gets every row; a Branch Manager the rows that close their Branch, editing only its own
  app.openapi(closedDatesSettingRoute, async (c) => {
    const notOwner = mayReadArea(c, HOLIDAYS);
    const ownBranch = c.get("auth").actor?.branchId ?? null;
    const refused = notOwner && (ownBranch ? mayReadArea(c, branchDates(ownBranch)) : notOwner);
    if (refused) return refused;
    const everything = !notOwner;
    const rows = await db
      .select({ row: closedDate, branch: { id: branch.id, code: branch.code, name: branch.name } })
      .from(closedDate)
      .leftJoin(branch, eq(branch.id, closedDate.branchId))
      .where(everything ? undefined : or(isNull(closedDate.branchId), eq(closedDate.branchId, ownBranch!)))
      .orderBy(asc(closedDate.date), sql`${branch.code} NULLS FIRST`);
    return c.json(
      {
        closedDates: rows.map(({ row, branch: b }) => ({
          id: row.id,
          date: row.date,
          kind: row.kind,
          branch: b && { ...b, name: b.name as Reason },
          reason: row.reason as Reason,
          editable: everything || (row.kind === "branch" && row.branchId === ownBranch),
        })),
      },
      200,
    );
  });

  app.openapi(putPublicHolidaysRoute, async (c) => {
    const { holidays } = c.req.valid("json");
    const result = await saveArea(c, deps, HOLIDAYS, async (tx) => {
      await knownBranches(
        tx,
        holidays.flatMap((h) => (h.branchId ? [h.branchId] : [])),
      );
      const stored = await tx.select().from(closedDate).where(eq(closedDate.kind, "public_holiday")).for("update");
      return { saved: { holidays }, changed: await replaceScope(tx, "public_holiday", stored, holidays) };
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
    const result = await saveArea(c, deps, area, async (tx) => {
      const stored = await tx
        .select()
        .from(closedDate)
        .where(and(eq(closedDate.kind, "branch"), eq(closedDate.branchId, branchId)))
        .for("update");
      const wanted = dates.map((d) => ({ branchId, ...d }));
      return { saved: { dates }, changed: await replaceScope(tx, "branch", stored, wanted) };
    });
    if ("refused" in result) return result.refused;
    return c.json(result.saved, 200);
  });
}
