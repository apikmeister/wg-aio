import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { loadBranch, suits } from "../bookings/schedule.js";
import type { BranchSchedule } from "../bookings/schedule.js";
import type { Db } from "../db/client.js";
import { bayClaim, branch, job, jobEvent, vehicle, walkInEntry } from "../db/schema/index.js";
import { addVersion } from "../jobs/agreed-work.js";
import { newJobCode } from "../jobs/check-in.js";
import { Conflict } from "../jobs/change.js";
import type { Writer } from "../jobs/change.js";
import type { Outbox } from "../messages/outbox.js";
import { sendYourTurn } from "../scheduling/notices.js";
import { walkInWork } from "../scheduling/work.js";
import type { SizeClass, WalkInWork, Work } from "../scheduling/work.js";
import { MINUTE, mytDay } from "../time.js";

type Reader = Pick<Db, "select">;
export type QueueDeps = { outbox: Outbox; audit: AuditWriter };
// the Branch whose queue changes, when, and who changed it
export type QueueContext = { branchId: string; now: Date; byLoginId: string | null; clientIp?: string | undefined };
type Entry = typeof walkInEntry.$inferSelect;
export type Placed = { bay: { id: string; code: string }; start: Date; end: Date };

// one queue change at a time per Branch; FK inserts still go ahead
export async function lockQueue(tx: Writer, branchId: string) {
  await tx.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId)).for("no key update");
}

// every Bay but this one, so a check can only find this one
export const allBut = (schedule: BranchSchedule, bayId: string) =>
  new Set(schedule.bays.filter((b) => b.id !== bayId).map((b) => b.id));

// a suitable Bay free from `start` for the whole work, finishing by closing time that day
export async function bayFreeAt(
  db: Reader,
  schedule: BranchSchedule,
  start: Date,
  work: Work,
  except?: ReadonlySet<string>,
): Promise<Placed | undefined> {
  const hours = schedule.hoursOn(mytDay(start));
  if (!hours || start < hours.open) return undefined;
  const end = new Date(start.getTime() + work.workMin * MINUTE);
  if (end > hours.close) return undefined;
  const [free] = await schedule.withFreeBays(db, [{ start, end }], work.bayType, { except });
  return free ? { bay: free.bay, start, end } : undefined;
}

// when each car could start today, in queue order, each after the cars ahead of it have taken their Bay time
export async function estimateStarts(db: Reader, schedule: BranchSchedule, now: Date, works: (Work | undefined)[]) {
  const hours = schedule.hoursOn(mytDay(now));
  if (!hours) return works.map(() => null);
  const claims = await db
    .select({
      bayId: bayClaim.bayId,
      from: sql<string>`lower(${bayClaim.timeRange})`,
      to: sql<string>`upper(${bayClaim.timeRange})`,
    })
    .from(bayClaim)
    .where(
      and(
        inArray(
          bayClaim.bayId,
          schedule.bays.map((b) => b.id),
        ),
        lt(sql`lower(${bayClaim.timeRange})`, hours.close),
        gt(sql`upper(${bayClaim.timeRange})`, now),
      ),
    );
  const busy = claims.map((c) => ({ bayId: c.bayId, from: new Date(c.from), to: new Date(c.to) }));
  const first = now > hours.open ? now : hours.open;
  return works.map((work) => {
    if (!work) return null;
    const starts = [first, ...busy.map((c) => c.to).filter((t) => t > first)].sort((a, b) => a.getTime() - b.getTime());
    for (const start of starts) {
      const end = new Date(start.getTime() + work.workMin * MINUTE);
      if (end > hours.close) break;
      const free = schedule
        .baysFor(work.bayType)
        .find((b) => !busy.some((c) => c.bayId === b.id && c.from < end && c.to > start));
      if (free) {
        busy.push({ bayId: free.id, from: start, to: end });
        return start;
      }
    }
    return null;
  });
}

// the waiting cars in queue order, each with its work at the car's Size Class
export async function waitingCars(db: Reader, branchId: string) {
  const rows = await db
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.branchId, branchId), eq(walkInEntry.status, "waiting")))
    .orderBy(asc(walkInEntry.position));
  return Promise.all(rows.map(async (r) => ({ ...r, work: await walkInWork(db, r.entry.serviceIds, r.sizeClass) })));
}

type Assignment = {
  deps: QueueDeps;
  ctx: QueueContext;
  entry: Entry;
  work: WalkInWork;
  placed: Placed;
  sizeClass: SizeClass;
  // tell a car that was waiting that its Bay is ready
  turn: boolean;
};

// the car becomes a Job in that Bay, with Agreed Work v1 proposed from its Services
export async function assignWalkIn(tx: Writer, { deps, ctx, entry, work, placed, sizeClass, turn }: Assignment) {
  const range = `[${placed.start.toISOString()},${placed.end.toISOString()})`;
  const [row] = await tx
    .insert(job)
    .values({
      code: newJobCode(),
      branchId: entry.branchId,
      bayId: placed.bay.id,
      customerId: entry.customerId,
      vehicleId: entry.vehicleId,
      step: "checked_in",
      sizeClass,
      // older entries had no reading taken
      mileageKm: entry.mileageKm ?? 0,
      occupiedRange: range,
    })
    .returning();
  await tx.insert(bayClaim).values({ bayId: placed.bay.id, timeRange: range, jobId: row!.id });
  await addVersion(tx, row!.id, 1, work.lines);
  await tx
    .insert(jobEvent)
    .values({ jobId: row!.id, byLoginId: ctx.byLoginId, at: ctx.now, kind: "step", data: { step: "checked_in" } });
  await tx
    .update(walkInEntry)
    .set({ status: "assigned", jobId: row!.id, estimatedStart: placed.start })
    .where(eq(walkInEntry.id, entry.id));
  await deps.audit.write(
    {
      action: "walk_in.assign",
      actorLoginId: ctx.byLoginId,
      branchId: entry.branchId,
      customerId: entry.customerId,
      targetType: "walk_in_entry",
      targetId: entry.id,
      before: { status: entry.status },
      after: { status: "assigned", jobId: row!.id, bayCode: placed.bay.code, start: placed.start.toISOString() },
    },
    { clientIp: ctx.clientIp },
    tx,
  );
  if (turn) {
    await sendYourTurn(tx, deps.outbox, {
      customerId: entry.customerId,
      branchId: entry.branchId,
      jobId: row!.id,
      bayCode: placed.bay.code,
    });
  }
  return row!;
}

// Front Desk pulls one waiting car into a Bay free now: the one chosen, or the next that suits it
export async function assignFromQueue(
  tx: Writer,
  deps: QueueDeps,
  ctx: QueueContext,
  { entryId, bayId }: { entryId: string; bayId?: string | undefined },
) {
  await lockQueue(tx, ctx.branchId);
  const [fresh] = await tx
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.id, entryId), eq(walkInEntry.branchId, ctx.branchId)))
    .for("update", { of: walkInEntry });
  if (fresh?.entry.status !== "waiting") throw new Conflict("walk-in-not-waiting");
  const work = await walkInWork(tx, fresh.entry.serviceIds, fresh.sizeClass);
  if (!work) throw new Conflict("no-bay-free");
  const schedule = await loadBranch(tx, ctx.branchId, ctx.now);
  if (bayId) {
    const chosen = schedule.bays.find((b) => b.id === bayId);
    if (!chosen || !suits(chosen.type, work.bayType)) throw new Conflict("bay-unsuitable");
  }
  const placed = await bayFreeAt(tx, schedule, ctx.now, work, bayId ? allBut(schedule, bayId) : undefined);
  if (!placed) throw new Conflict("no-bay-free");
  const placedType = schedule.bays.find((b) => b.id === placed.bay.id)!.type;
  const ahead = await tx
    .select({ serviceIds: walkInEntry.serviceIds, sizeClass: vehicle.sizeClass })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(
      and(
        eq(walkInEntry.branchId, ctx.branchId),
        eq(walkInEntry.status, "waiting"),
        lt(walkInEntry.position, fresh.entry.position),
      ),
    );
  for (const car of ahead) {
    const theirs = await walkInWork(tx, car.serviceIds, car.sizeClass);
    if (theirs && suits(placedType, theirs.bayType)) throw new Conflict("queue-order");
  }
  await assignWalkIn(tx, { deps, ctx, entry: fresh.entry, work, placed, sizeClass: fresh.sizeClass, turn: true });
  return placed;
}

export type Pulled = { entryId: string; jobId: string; bayCode: string };

// freed Bay time goes to the first waiting car it suits; a later car never takes a Bay an earlier one is waiting for
export async function pullWalkInQueue(tx: Writer, deps: QueueDeps, ctx: QueueContext): Promise<Pulled[]> {
  await lockQueue(tx, ctx.branchId);
  const waiting = await tx
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.branchId, ctx.branchId), eq(walkInEntry.status, "waiting")))
    .orderBy(asc(walkInEntry.position))
    .for("update", { of: walkInEntry });
  if (waiting.length === 0) return [];
  const schedule = await loadBranch(tx, ctx.branchId, ctx.now);
  const held = new Set<string>();
  const pulled: Pulled[] = [];
  for (const { entry, sizeClass } of waiting) {
    const work = await walkInWork(tx, entry.serviceIds, sizeClass);
    if (!work) continue;
    const placed = await bayFreeAt(tx, schedule, ctx.now, work, held);
    if (!placed) {
      for (const b of schedule.baysFor(work.bayType)) held.add(b.id);
      continue;
    }
    const made = await assignWalkIn(tx, { deps, ctx, entry, work, placed, sizeClass, turn: true });
    pulled.push({ entryId: entry.id, jobId: made.id, bayCode: placed.bay.code });
  }
  return pulled;
}
