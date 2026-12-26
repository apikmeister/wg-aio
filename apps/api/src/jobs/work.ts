import { asc, desc, eq, inArray } from "drizzle-orm";
import type { BoardItem } from "@wg/contract";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import { agreedWork, agreedWorkLine, bookingLine, quotationLine, service } from "../db/schema/index.js";

type Name = z.infer<typeof BoardItem>["services"][number];
export type Work = { services: Name[]; totalSen: number };

const addLine = (work: Map<string, Work>, key: string, name: Name | null, priceSen: number) => {
  const w = work.get(key) ?? { services: [], totalSen: 0 };
  if (name) w.services.push(name);
  w.totalSen += priceSen;
  work.set(key, w);
};

// what each car is in for: a Job's latest Agreed Work if it has one, else the lines it was booked with
export async function workOf(
  db: Pick<Db, "select" | "selectDistinctOn">,
  bookingIds: string[],
  jobs: { id: string; bookingId: string | null }[],
) {
  const booked = new Map<string, Work>();
  const agreed = new Map<string, Work>();
  const ids = [...new Set([...bookingIds, ...jobs.flatMap((j) => j.bookingId ?? [])])];
  const latest = jobs.length
    ? await db
        .selectDistinctOn([agreedWork.jobId], { id: agreedWork.id, jobId: agreedWork.jobId, status: agreedWork.status })
        .from(agreedWork)
        .where(
          inArray(
            agreedWork.jobId,
            jobs.map((j) => j.id),
          ),
        )
        .orderBy(agreedWork.jobId, desc(agreedWork.version))
    : [];
  const versions = latest.filter((v) => v.status !== "superseded");
  const [bookedRows, agreedRows] = await Promise.all([
    ids.length
      ? db
          .select({
            bookingId: bookingLine.bookingId,
            priceSen: bookingLine.priceSen,
            serviceName: service.name,
            quotationName: quotationLine.description,
          })
          .from(bookingLine)
          .leftJoin(service, eq(service.id, bookingLine.serviceId))
          .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
          .where(inArray(bookingLine.bookingId, ids))
          .orderBy(asc(bookingLine.bookingId), asc(bookingLine.seq))
      : [],
    versions.length
      ? db
          .select({
            agreedWorkId: agreedWorkLine.agreedWorkId,
            priceSen: agreedWorkLine.priceSen,
            custom: agreedWorkLine.customDescription,
            serviceName: service.name,
            quotationName: quotationLine.description,
          })
          .from(agreedWorkLine)
          .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
          .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
          .where(
            inArray(
              agreedWorkLine.agreedWorkId,
              versions.map((v) => v.id),
            ),
          )
          .orderBy(asc(agreedWorkLine.id))
      : [],
  ]);
  for (const r of bookedRows)
    addLine(booked, r.bookingId, (r.serviceName ?? r.quotationName) as Name | null, r.priceSen);
  const jobOf = new Map(versions.map((v) => [v.id, v.jobId]));
  for (const r of agreedRows) {
    const name = (r.serviceName ?? r.quotationName ?? (r.custom ? { en: r.custom } : null)) as Name | null;
    addLine(agreed, jobOf.get(r.agreedWorkId)!, name, r.priceSen);
  }
  const none: Work = { services: [], totalSen: 0 };
  return {
    booking: (id: string) => booked.get(id) ?? none,
    job: (j: { id: string; bookingId: string | null }) =>
      agreed.get(j.id) ?? (j.bookingId ? booked.get(j.bookingId) : undefined) ?? none,
  };
}
