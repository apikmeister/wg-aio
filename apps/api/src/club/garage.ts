import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { z } from "zod";
import type { LocalText as LocalTextSchema, OwnedVehicle, VehicleSummary } from "@wg/contract";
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
import { iso, mytDay } from "../time.js";
import { branchRef } from "./branch-ref.js";

type LocalText = z.infer<typeof LocalTextSchema>;
type VehicleRow = typeof vehicle.$inferSelect;
type Ownership = z.infer<typeof VehicleSummary>["ownership"];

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

type Reminder = Pick<typeof careReminder.$inferSelect, "vehicleId" | "dueOn" | "paused">;

const reminderOf = (r: Reminder | undefined, now: Date) =>
  r ? { dueOn: r.dueOn, paused: r.paused, overdue: !r.paused && r.dueOn < mytDay(now) } : null;

const owned = (
  v: VehicleRow,
  warranties: (typeof warranty.$inferSelect)[],
  reminders: Reminder[],
  now: Date,
): z.infer<typeof OwnedVehicle> => ({
  id: v.id,
  plate: v.plate,
  make: v.make,
  model: v.model,
  colour: v.colour,
  year: v.year,
  sizeClass: v.sizeClass,
  ownership: "owned",
  warranties: warranties
    .filter((w) => w.vehicleId === v.id)
    .map(({ product, coverage, startsOn, endsOn }) => ({ product, coverage, startsOn, endsOn })),
  careReminder: reminderOf(
    reminders.find((r) => r.vehicleId === v.id),
    now,
  ),
});

export async function listGarage(db: Db, customerId: string, now: Date, vehicleId?: string) {
  const rows = await garageRows(db, customerId, vehicleId);
  const ownedIds = rows.filter((r) => r.ownership === "owned").map((r) => r.v.id);
  const warranties = ownedIds.length
    ? await db
        .select()
        .from(warranty)
        .where(inArray(warranty.vehicleId, ownedIds))
        .orderBy(asc(warranty.endsOn), asc(warranty.id))
    : [];
  const reminders = ownedIds.length
    ? await db
        .select({ vehicleId: careReminder.vehicleId, dueOn: careReminder.dueOn, paused: careReminder.paused })
        .from(careReminder)
        .where(inArray(careReminder.vehicleId, ownedIds))
    : [];
  return rows.map(({ v, ownership }): z.infer<typeof VehicleSummary> =>
    ownership === "owned" ? owned(v, warranties, reminders, now) : { id: v.id, plate: v.plate, ownership },
  );
}

const quotedService = alias(service, "quoted_service");

// what was agreed on each Job, from its latest agreed version
export async function agreedServices(db: Db, jobIds: string[]) {
  const lines = jobIds.length
    ? await db
        .select({
          jobId: agreedWork.jobId,
          version: agreedWork.version,
          name: sql<LocalText>`coalesce(${service.name}, ${quotationLine.description}, jsonb_build_object('en', ${agreedWorkLine.customDescription}))`,
          code: service.code,
          pricing: service.pricing,
          quoted: quotedService.code,
        })
        .from(agreedWork)
        .innerJoin(agreedWorkLine, eq(agreedWorkLine.agreedWorkId, agreedWork.id))
        .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
        .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
        .leftJoin(quotedService, eq(quotedService.id, quotationLine.serviceId))
        .where(and(inArray(agreedWork.jobId, jobIds), eq(agreedWork.status, "agreed")))
        .orderBy(desc(agreedWork.version), asc(sql`coalesce(${service.sort}, 32767)`), asc(agreedWorkLine.id))
    : [];
  const latest = new Map<string, number>();
  for (const l of lines) if (!latest.has(l.jobId)) latest.set(l.jobId, l.version);
  const of = (jobId: string) => lines.filter((l) => l.jobId === jobId && l.version === latest.get(jobId));
  return {
    names: (jobId: string) => of(jobId).map((l) => l.name),
    again: (jobId: string) => ({
      serviceCodes: of(jobId).flatMap((l) => l.code ?? []),
      quotedCode: of(jobId).flatMap((l) => l.quoted ?? (l.pricing === "quotation" ? (l.code ?? []) : []))[0] ?? null,
    }),
  };
}

export async function vehicleDetail(db: Db, customerId: string, vehicleId: string, now: Date) {
  const [found] = await listGarage(db, customerId, now, vehicleId);
  if (!found || found.ownership === "held") return found;

  // a Vehicle keeps its Jobs through an Ownership Transfer, so these go by Vehicle, not Customer
  const jobs = await db
    .select({
      j: job,
      start: sql<string>`lower(${job.occupiedRange})`,
      branch: { id: branch.id, code: branch.code, name: branch.name },
    })
    .from(job)
    .innerJoin(branch, eq(branch.id, job.branchId))
    .where(eq(job.vehicleId, vehicleId))
    .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id));
  const servicesOf = await agreedServices(
    db,
    jobs.map((r) => r.j.id),
  );

  return {
    ...found,
    jobs: jobs.map(({ j, start, branch: b }) => ({
      id: j.id,
      code: j.code,
      step: j.step,
      branch: branchRef(b),
      start: iso(start),
      collectedAt: j.collectedAt?.toISOString() ?? null,
      services: servicesOf.names(j.id),
      ...servicesOf.again(j.id),
    })),
  };
}
