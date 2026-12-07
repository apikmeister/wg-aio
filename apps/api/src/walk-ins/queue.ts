import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import { loadBranch } from "../bookings/schedule.js";
import type { BranchSchedule } from "../bookings/schedule.js";
import type { BayType } from "../catalogue.js";
import { bayClaim, branch, job, jobEvent, vehicle, walkInEntry } from "../db/schema/index.js";
import { sendYourTurn } from "../board/notices.js";
import { walkInWork } from "../board/work.js";
import { addVersion } from "../jobs/agreed-work.js";
import { newJobCode } from "../jobs/check-in.js";
import type { Writer } from "../jobs/change.js";
import type { Outbox } from "../messages/outbox.js";
import { MINUTE, mytDay } from "../time.js";

export type QueueDeps = { outbox: Outbox; audit: AuditWriter };
export type QueueActor = { branchId: string; now: Date; byLoginId: string | null; clientIp?: string | undefined };
type Entry = typeof walkInEntry.$inferSelect;
type SizeClass = (typeof vehicle.$inferSelect)["sizeClass"];
type Work = NonNullable<Awaited<ReturnType<typeof walkInWork>>>;
export type Placed = { bay: { id: string; code: string }; start: Date; end: Date };

// one queue change at a time per Branch; FK inserts still go ahead
export async function lockQueue(tx: Writer, branchId: string) {
  await tx.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId)).for("no key update");
}

// a suitable Bay free from `start` for the whole work, finishing by closing time that day
export async function bayFreeAt(tx: Writer, schedule: BranchSchedule, start: Date, workMin: number, need: BayType) {
  const hours = schedule.hoursOn(mytDay(start));
  if (!hours || start < hours.open) return undefined;
  const end = new Date(start.getTime() + workMin * MINUTE);
  if (end > hours.close) return undefined;
  const [free] = await schedule.withFreeBays(tx, [{ start, end }], need);
  return free ? { bay: free.bay, start, end } : undefined;
}

// the earliest time today a suitable Bay is free for the whole work: now, or when a claim ends
export async function earliestPlace(tx: Writer, schedule: BranchSchedule, now: Date, workMin: number, need: BayType) {
  const hours = schedule.hoursOn(mytDay(now));
  if (!hours) return undefined;
  const ends = await tx
    .select({ end: sql<string>`upper(${bayClaim.timeRange})` })
    .from(bayClaim)
    .where(
      and(
        gt(sql`upper(${bayClaim.timeRange})`, now),
        lt(sql`upper(${bayClaim.timeRange})`, hours.close),
        inArray(
          bayClaim.bayId,
          schedule.bays.map((b) => b.id),
        ),
      ),
    );
  const starts = [now, hours.open, ...ends.map((e) => new Date(e.end))]
    .filter((s) => s >= now)
    .sort((a, b) => a.getTime() - b.getTime());
  for (const start of starts) {
    const placed = await bayFreeAt(tx, schedule, start, workMin, need);
    if (placed) return placed;
  }
  return undefined;
}

// the car becomes a Job in that Bay, with Agreed Work v1 proposed from its Services
export async function assignWalkIn(
  tx: Writer,
  deps: QueueDeps,
  at: QueueActor,
  entry: Entry,
  work: Work,
  placed: Placed,
  { sizeClass, turn }: { sizeClass: SizeClass; turn: boolean },
) {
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
    .values({ jobId: row!.id, byLoginId: at.byLoginId, at: at.now, kind: "step", data: { step: "checked_in" } });
  await tx
    .update(walkInEntry)
    .set({ status: "assigned", jobId: row!.id, estimatedStart: placed.start })
    .where(eq(walkInEntry.id, entry.id));
  await deps.audit.write(
    {
      action: "walk_in.assign",
      actorLoginId: at.byLoginId,
      branchId: entry.branchId,
      customerId: entry.customerId,
      targetType: "walk_in_entry",
      targetId: entry.id,
      before: { status: entry.status },
      after: { status: "assigned", jobId: row!.id, bayCode: placed.bay.code, start: placed.start.toISOString() },
    },
    { clientIp: at.clientIp },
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

export type Pulled = { entryId: string; jobId: string; bayCode: string };

// freed Bay time goes to the queue: each waiting car in turn takes a suitable Bay free from now, if there is one
export async function pullWalkInQueue(tx: Writer, deps: QueueDeps, at: QueueActor): Promise<Pulled[]> {
  await lockQueue(tx, at.branchId);
  const waiting = await tx
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass })
    .from(walkInEntry)
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.branchId, at.branchId), eq(walkInEntry.status, "waiting")))
    .orderBy(asc(walkInEntry.position))
    .for("update", { of: walkInEntry });
  if (waiting.length === 0) return [];
  const schedule = await loadBranch(tx, at.branchId, at.now);
  const pulled: Pulled[] = [];
  for (const { entry, sizeClass } of waiting) {
    const work = await walkInWork(tx, entry.serviceIds, sizeClass);
    if (!work) continue;
    const placed = await bayFreeAt(tx, schedule, at.now, work.workMin, work.bayType);
    if (!placed) continue;
    const made = await assignWalkIn(tx, deps, at, entry, work, placed, { sizeClass, turn: true });
    pulled.push({ entryId: entry.id, jobId: made.id, bayCode: placed.bay.code });
  }
  return pulled;
}
