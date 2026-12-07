import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, inArray, sql } from "drizzle-orm";
import { bookingMoveRoute, undoNoShowRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { loadBranch, suits } from "../bookings/schedule.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import { bay, bayClaim, booking } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import type { ProblemSlug } from "../http/problem.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import { iso, mytDay, mytIso } from "../time.js";
import { pullWalkInQueue } from "../walk-ins/queue.js";
import { bookingWork } from "./work.js";

type Ctx = Context<AppEnv>;
const ON_THE_BOARD = ["tentative", "confirmed"] as const;

export function bookingMoveRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  async function bookingFor(c: Ctx, id: string) {
    const [found] = await db
      .select({
        row: booking,
        start: sql<string>`lower(${booking.timeRange})`,
        end: sql<string>`upper(${booking.timeRange})`,
      })
      .from(booking)
      .where(eq(booking.id, id));
    if (!found) return { refused: problem(c, 404, "not-found") };
    const { row } = found;
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "board.move", { branchId: row.branchId, customerId: row.customerId }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const record = actorAudit(c, audit, row);
    return { row, actorId: actor.id, start: new Date(found.start), end: new Date(found.end), record };
  }

  async function commit(change: (tx: Writer) => Promise<void>, raced: ProblemSlug) {
    try {
      await db.transaction(change);
      return undefined;
    } catch (e) {
      if (e instanceof Conflict) return e.slug;
      if (isExclusionViolation(e) || isDeadlock(e)) return raced;
      throw e;
    }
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
    const { row, actorId, record } = found;
    if (!(ON_THE_BOARD as readonly string[]).includes(row.status)) return problem(c, 409, "booking-not-movable");

    const now = await clock.now();
    const schedule = await loadBranch(db, row.branchId, now);
    const work = await bookingWork(db, row.id);
    const target = schedule.bays.find((b) => b.id === bayId);
    if (!target || !suits(target.type, work.bayType)) return problem(c, 422, "bay-unsuitable");
    const start = new Date(startAt);
    const slot = schedule.slotsOn(mytDay(start), work.workMin, 0).find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");

    const timeRange = `[${slot.start.toISOString()},${slot.end.toISOString()})`;
    const conflict = await commit(async (tx) => {
      const [moved] = await tx
        .update(booking)
        .set({ bayId: target.id, timeRange, clashJobId: null })
        .where(and(eq(booking.id, row.id), inArray(booking.status, ON_THE_BOARD)))
        .returning({ id: booking.id });
      if (!moved) throw new Conflict("booking-not-movable");
      await tx.update(bayClaim).set({ bayId: target.id, timeRange }).where(eq(bayClaim.bookingId, row.id));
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
    }, "just-taken");
    if (conflict) return problem(c, 409, conflict);

    // the time it left may suit a car in the Walk-in Queue; a race lost here waits for the next pull
    const at = { branchId: row.branchId, now, byLoginId: actorId, clientIp: c.get("clientIp") };
    await commit((tx) => pullWalkInQueue(tx, { outbox, audit }, at).then(() => undefined), "just-taken");
    return c.json(answer(row.id, target, slot.start, slot.end), 200);
  });

  app.openapi(undoNoShowRoute, async (c) => {
    const found = await bookingFor(c, c.req.valid("param").id);
    if ("refused" in found) return found.refused;
    const { row, start, end, record } = found;
    if (row.status !== "no_show") return problem(c, 409, "not-a-no-show");
    const now = await clock.now();

    const conflict = await commit(async (tx) => {
      const [back] = await tx
        .update(booking)
        .set({ status: "confirmed", depositOutcome: null, noShowUndoneAt: now })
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
          after: { status: "confirmed", depositOutcome: null },
        },
        tx,
      );
    }, "bay-time-clash");
    if (conflict) return problem(c, 409, conflict);
    const [onBay] = await db.select({ id: bay.id, code: bay.code }).from(bay).where(eq(bay.id, row.bayId));
    return c.json(answer(row.id, onBay!, start, end), 200);
  });
}
