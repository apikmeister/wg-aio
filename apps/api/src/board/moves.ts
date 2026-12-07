import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, gt, isNull, lt, ne, or, sql } from "drizzle-orm";
import { bookingMoveRoute, undoNoShowRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { loadBooking, moveBayTime } from "../bookings/bay-time.js";
import { loadBranch, ON_THE_BOARD, suits } from "../bookings/schedule.js";
import type { Slot } from "../bookings/schedule.js";
import { bay, bayClaim, booking } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { bookingWork } from "../scheduling/work.js";
import { iso, mytDay, mytIso } from "../time.js";

type Ctx = Context<AppEnv>;

export function bookingMoveRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  async function bookingFor(c: Ctx, id: string) {
    const found = await loadBooking(db, id);
    if (!found) return { refused: problem(c, 404, "not-found") };
    const { row } = found;
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "board.move", { branchId: row.branchId, customerId: row.customerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const record = actorAudit(c, audit, row);
    return { ...found, record };
  }

  // a retry goes to the Bay it was dropped on, so only that Bay's free starts are any use
  async function startsOn(bayId: string, slots: Slot[], after: Date, bookingId: string) {
    const later = slots.filter((s) => s.start > after);
    if (later.length === 0) return [];
    const taken = await db
      .select({ from: sql<string>`lower(${bayClaim.timeRange})`, to: sql<string>`upper(${bayClaim.timeRange})` })
      .from(bayClaim)
      .where(
        and(
          eq(bayClaim.bayId, bayId),
          or(isNull(bayClaim.bookingId), ne(bayClaim.bookingId, bookingId)),
          lt(sql`lower(${bayClaim.timeRange})`, later.at(-1)!.end),
          gt(sql`upper(${bayClaim.timeRange})`, later[0]!.start),
        ),
      );
    const claims = taken.map((c) => ({ from: new Date(c.from), to: new Date(c.to) }));
    return later
      .filter((s) => !claims.some((c) => c.from < s.end && c.to > s.start))
      .slice(0, 3)
      .map((s) => s.start.toISOString());
  }

  const answer = (id: string, target: { id: string; code: string }, start: Date, end: Date) => ({
    id,
    bayId: target.id,
    bayCode: target.code,
    start: mytIso(start),
    end: mytIso(end),
  });

  app.openapi(bookingMoveRoute, async (c) => {
    const { bayId, start: startAt } = c.req.valid("json");
    const found = await bookingFor(c, c.req.valid("param").id);
    if ("refused" in found) return found.refused;
    const { row, record } = found;
    if (!(ON_THE_BOARD as readonly string[]).includes(row.status)) return problem(c, 409, "booking-not-movable");

    const now = await clock.now();
    const schedule = await loadBranch(db, row.branchId, now);
    const work = await bookingWork(db, row.id);
    const target = schedule.bays.find((b) => b.id === bayId);
    if (!target || !suits(target.type, work.bayType)) return problem(c, 422, "bay-unsuitable");
    const start = new Date(startAt);
    const daySlots = schedule.slotsOn(mytDay(start), work.workMin, 0);
    const slot = daySlots.find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");

    const conflict = await commitOrConflict(
      db,
      async (tx) => {
        if (!(await moveBayTime(tx, row.id, { bayId: target.id, slot }, ON_THE_BOARD))) {
          throw new Conflict("booking-not-movable");
        }
        const [from] = await tx.select({ code: bay.code }).from(bay).where(eq(bay.id, row.bayId));
        await record(
          {
            action: "booking.move",
            targetType: "booking",
            targetId: row.id,
            before: { bayId: row.bayId, bayCode: from?.code, start: iso(found.start), end: iso(found.end) },
            after: { bayId: target.id, bayCode: target.code, start: iso(slot.start), end: iso(slot.end) },
          },
          tx,
        );
      },
      "just-taken",
    );
    if (conflict === "just-taken") {
      return problem(c, 409, conflict, {
        nextStarts: await startsOn(target.id, daySlots, slot.start, row.id),
      });
    }
    if (conflict) return problem(c, 409, conflict);
    return c.json(answer(row.id, target, slot.start, slot.end), 200);
  });

  app.openapi(undoNoShowRoute, async (c) => {
    const found = await bookingFor(c, c.req.valid("param").id);
    if ("refused" in found) return found.refused;
    const { row, start, end, record } = found;
    if (row.status !== "no_show") return problem(c, 409, "not-a-no-show");
    const now = await clock.now();
    // a kept Deposit is held again; a refund already made stands
    const kept = row.depositOutcome === "kept";

    const conflict = await commitOrConflict(db, async (tx) => {
      const [back] = await tx
        .update(booking)
        .set({ status: "confirmed", depositOutcome: kept ? null : row.depositOutcome, noShowUndoneAt: now })
        .where(and(eq(booking.id, row.id), eq(booking.status, "no_show")))
        .returning({ id: booking.id });
      if (!back) throw new Conflict("not-a-no-show");
      // the Bay's exclusion constraint refuses it once someone else has the time
      await tx.insert(bayClaim).values({ bayId: row.bayId, timeRange: row.timeRange, bookingId: row.id });
      await record(
        {
          action: "booking.undo_no_show",
          targetType: "booking",
          targetId: row.id,
          before: { status: "no_show", depositOutcome: row.depositOutcome },
          after: { status: "confirmed", depositOutcome: kept ? null : row.depositOutcome },
        },
        tx,
      );
    });
    if (conflict) return problem(c, 409, conflict);
    const [onBay] = await db.select({ id: bay.id, code: bay.code }).from(bay).where(eq(bay.id, row.bayId));
    return c.json(answer(row.id, onBay!, start, end), 200);
  });
}
