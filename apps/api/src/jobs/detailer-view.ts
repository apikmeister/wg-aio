import type { DETAILER_STAGES, Translated } from "@wg/contract";
import { asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import {
  agreedWork,
  agreedWorkLine,
  bay,
  customer,
  job,
  photo,
  quotationLine,
  service,
  vehicle,
} from "../db/schema/index.js";
import { iso } from "../time.js";
import { wasSent } from "./agreed-work.js";

type Step = (typeof job.$inferSelect)["step"];

const stageOf = (step: Step, onAgreedWork: boolean): (typeof DETAILER_STAGES)[number] =>
  step === "checked_in" ? (onAgreedWork ? "agreed_work" : "check_in") : step;

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? "";

// the Customer's first name only: a Detailer never sees their phone, Points or history
export async function detailerJobViews(db: Pick<Db, "select" | "selectDistinctOn">, jobIds: string[]) {
  if (jobIds.length === 0) return [];
  const jobs = await db
    .select({
      id: job.id,
      code: job.code,
      step: job.step,
      damageNotes: job.damageNotes,
      customerName: customer.name,
      vehicle: { make: vehicle.make, model: vehicle.model, colour: vehicle.colour, plate: vehicle.plate },
      bay: { id: bay.id, code: bay.code },
      start: sql<string>`lower(${job.occupiedRange})`,
      end: sql<string>`upper(${job.occupiedRange})`,
    })
    .from(job)
    .innerJoin(customer, eq(customer.id, job.customerId))
    .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
    .innerJoin(bay, eq(bay.id, job.bayId))
    .where(inArray(job.id, jobIds));
  const latestVersions = await db
    .selectDistinctOn([agreedWork.jobId], {
      id: agreedWork.id,
      jobId: agreedWork.jobId,
      version: agreedWork.version,
      status: agreedWork.status,
    })
    .from(agreedWork)
    .where(inArray(agreedWork.jobId, jobIds))
    .orderBy(agreedWork.jobId, desc(agreedWork.version));
  const lines = await db
    .select({
      versionId: agreedWorkLine.agreedWorkId,
      serviceName: service.name,
      quotationName: quotationLine.description,
      customDescription: agreedWorkLine.customDescription,
      durationMin: agreedWorkLine.durationMin,
    })
    .from(agreedWorkLine)
    .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
    .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
    .where(
      inArray(
        agreedWorkLine.agreedWorkId,
        latestVersions.map((v) => v.id),
      ),
    )
    .orderBy(asc(agreedWorkLine.id));
  const photos = await db
    .select({ id: photo.id, purpose: photo.purpose, ownerId: photo.ownerId })
    .from(photo)
    .where(inArray(photo.ownerId, jobIds))
    .orderBy(asc(photo.id));

  // a checked-in Job moves onto Agreed Work once it's been sent to the Customer or decided
  const onAgreedWork = new Set<string>();
  for (const j of jobs.filter((row) => row.step === "checked_in")) {
    const work = latestVersions.find((v) => v.jobId === j.id)!;
    if (work.status !== "proposed" || (await wasSent(db, j.id, work.version))) onAgreedWork.add(j.id);
  }

  const byId = new Map(jobs.map((j) => [j.id, j]));
  return jobIds.map((id) => {
    const shown = byId.get(id)!;
    const work = latestVersions.find((v) => v.jobId === id)!;
    return {
      id,
      code: shown.code,
      step: shown.step,
      stage: stageOf(shown.step, onAgreedWork.has(id)),
      bay: shown.bay,
      start: iso(shown.start),
      end: iso(shown.end),
      customer: { firstName: firstName(shown.customerName) },
      vehicle: shown.vehicle,
      damageNotes: shown.damageNotes,
      agreedWork: {
        version: work.version,
        status: work.status,
        lines: lines
          .filter((l) => l.versionId === work.id)
          .map((l) => ({
            name: (l.serviceName ?? l.quotationName ?? null) as z.infer<typeof Translated> | null,
            customDescription: l.customDescription,
            durationMin: l.durationMin,
          })),
      },
      photos: photos.filter((p) => p.ownerId === id).map(({ id: photoId, purpose }) => ({ id: photoId, purpose })),
    };
  });
}
