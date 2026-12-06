import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import {
  agreedWork,
  agreedWorkLine,
  branch,
  careReminder,
  job,
  ownershipTransfer,
  quotationLine,
  service,
  vehicle,
  warranty,
} from "../db/schema/index.js";

export type LocalText = { en: string; ms?: string; "zh-CN"?: string };
type VehicleRow = typeof vehicle.$inferSelect;
type Ownership = "owned" | "held";

export const iso = (value: unknown) => new Date(value as string | Date).toISOString();

const heldFor = (customerId: string) =>
  and(eq(ownershipTransfer.toCustomerId, customerId), eq(ownershipTransfer.status, "held"));

// owned cars, plus plates this Customer added that are still held in someone else's Garage
async function garageRows(db: Db, customerId: string, vehicleId?: string) {
  const one = vehicleId ? eq(vehicle.id, vehicleId) : undefined;
  const owned = await db
    .select()
    .from(vehicle)
    .where(and(eq(vehicle.ownerCustomerId, customerId), one))
    .orderBy(asc(vehicle.createdAt), asc(vehicle.id));
  const held = await db
    .selectDistinctOn([vehicle.id], { v: vehicle })
    .from(ownershipTransfer)
    .innerJoin(vehicle, eq(vehicle.id, ownershipTransfer.vehicleId))
    .where(and(heldFor(customerId), one, sql`${vehicle.ownerCustomerId} IS DISTINCT FROM ${customerId}`))
    .orderBy(asc(vehicle.id));
  return [
    ...owned.map((v) => ({ v, ownership: "owned" as Ownership })),
    ...held.map(({ v }) => ({ v, ownership: "held" as Ownership })),
  ];
}

const summary = (v: VehicleRow, ownership: Ownership, warranties: (typeof warranty.$inferSelect)[]) => ({
  id: v.id,
  plate: v.plate,
  make: v.make,
  model: v.model,
  colour: v.colour,
  year: v.year,
  sizeClass: v.sizeClass,
  ownership,
  // a held car isn't theirs yet, so its history stays with the current owner
  warranties:
    ownership === "owned"
      ? warranties
          .filter((w) => w.vehicleId === v.id)
          .map(({ product, coverage, startsOn, endsOn }) => ({ product, coverage, startsOn, endsOn }))
      : [],
});

export async function listGarage(db: Db, customerId: string, vehicleId?: string) {
  const rows = await garageRows(db, customerId, vehicleId);
  const ownedIds = rows.filter((r) => r.ownership === "owned").map((r) => r.v.id);
  const warranties = ownedIds.length
    ? await db
        .select()
        .from(warranty)
        .where(inArray(warranty.vehicleId, ownedIds))
        .orderBy(asc(warranty.endsOn), asc(warranty.id))
    : [];
  return rows.map(({ v, ownership }) => summary(v, ownership, warranties));
}

// what was agreed on each Job, from its latest agreed version
async function agreedServices(db: Db, jobIds: string[]) {
  const lines = jobIds.length
    ? await db
        .select({
          jobId: agreedWork.jobId,
          version: agreedWork.version,
          name: sql<LocalText>`coalesce(${service.name}, ${quotationLine.description}, jsonb_build_object('en', ${agreedWorkLine.customDescription}))`,
        })
        .from(agreedWork)
        .innerJoin(agreedWorkLine, eq(agreedWorkLine.agreedWorkId, agreedWork.id))
        .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
        .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
        .where(and(inArray(agreedWork.jobId, jobIds), eq(agreedWork.status, "agreed")))
        .orderBy(desc(agreedWork.version), asc(sql`coalesce(${service.sort}, 32767)`), asc(agreedWorkLine.id))
    : [];
  const latest = new Map<string, number>();
  for (const l of lines) if (!latest.has(l.jobId)) latest.set(l.jobId, l.version);
  return (jobId: string) =>
    lines.filter((l) => l.jobId === jobId && l.version === latest.get(jobId)).map((l) => l.name);
}

export async function vehicleDetail(db: Db, customerId: string, vehicleId: string) {
  const [found] = await listGarage(db, customerId, vehicleId);
  if (!found) return undefined;
  if (found.ownership === "held") return { ...found, jobs: [], careReminder: null };

  const jobs = await db
    .select({
      j: job,
      start: sql<string>`lower(${job.occupiedRange})`,
      branch: { id: branch.id, code: branch.code, name: branch.name },
    })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .where(and(eq(job.vehicleId, vehicleId), eq(job.customerId, customerId)))
    .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id));
  const servicesOf = await agreedServices(
    db,
    jobs.map((r) => r.j.id),
  );
  const [reminder] = await db
    .select({ dueOn: careReminder.dueOn, paused: careReminder.paused })
    .from(careReminder)
    .where(eq(careReminder.vehicleId, vehicleId));

  return {
    ...found,
    jobs: jobs.map(({ j, start, branch: b }) => ({
      id: j.id,
      code: j.code,
      step: j.step,
      branch: { ...b, name: b.name as LocalText },
      start: iso(start),
      collectedAt: j.collectedAt?.toISOString() ?? null,
      services: servicesOf(j.id),
    })),
    careReminder: reminder ?? null,
  };
}
