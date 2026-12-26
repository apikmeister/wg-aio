import type { Translated } from "@wg/contract";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "../db/client.js";
import {
  agreedWork,
  agreedWorkLine,
  bookingLine,
  jobEvent,
  quotationLine,
  service,
  serviceRate,
} from "../db/schema/index.js";
import type { Writer } from "./change.js";

type Reader = Pick<Db, "select">;
type SizeClass = (typeof serviceRate.$inferSelect)["sizeClass"];
type Job = { id: string; bookingId: string | null };

export type WorkLine = {
  serviceId: string | null;
  quotationLineId: string | null;
  customDescription: string | null;
  priceSen: number;
  durationMin: number;
  tierDiscountable: boolean;
};

export const totalOf = (lines: WorkLine[]) => lines.reduce((sum, l) => sum + l.priceSen, 0);

export async function bookedLines(db: Reader, bookingId: string | null): Promise<WorkLine[]> {
  if (!bookingId) return [];
  const rows = await db
    .select()
    .from(bookingLine)
    .where(eq(bookingLine.bookingId, bookingId))
    .orderBy(asc(bookingLine.seq));
  return rows.map((r) => ({
    serviceId: r.serviceId,
    quotationLineId: r.quotationLineId,
    customDescription: null,
    priceSen: r.priceSen,
    durationMin: r.durationMin,
    tierDiscountable: r.serviceId !== null,
  }));
}

// the booked lines again, catalogue ones priced for the Size Class found at check-in
export async function repriced(db: Reader, lines: WorkLine[], sizeClass: SizeClass): Promise<WorkLine[]> {
  const ids = lines.flatMap((l) => (l.serviceId ? [l.serviceId] : []));
  const rates = ids.length
    ? await db
        .select()
        .from(serviceRate)
        .where(and(inArray(serviceRate.serviceId, ids), eq(serviceRate.sizeClass, sizeClass)))
    : [];
  return lines.map((line) => {
    const rate = rates.find((r) => r.serviceId === line.serviceId);
    return rate ? { ...line, priceSen: rate.priceSen, durationMin: rate.durationMin } : line;
  });
}

export async function latestVersion(db: Reader, jobId: string) {
  const [row] = await db
    .select()
    .from(agreedWork)
    .where(eq(agreedWork.jobId, jobId))
    .orderBy(desc(agreedWork.version))
    .limit(1);
  return row;
}

// takes the row lock, so two changes to one version queue up
export async function lockVersion(tx: Writer, id: string, status: (typeof agreedWork.$inferSelect)["status"]) {
  const [row] = await tx
    .select()
    .from(agreedWork)
    .where(and(eq(agreedWork.id, id), eq(agreedWork.status, status)))
    .for("update");
  return row;
}

export async function addVersion(
  tx: Writer,
  jobId: string,
  version: number,
  lines: WorkLine[],
  decided?: { approval: "in_app" | "in_person" | "price_down"; at: Date },
) {
  const [row] = await tx
    .insert(agreedWork)
    .values({
      jobId,
      version,
      status: decided ? "agreed" : "proposed",
      totalSen: totalOf(lines),
      approval: decided?.approval ?? null,
      decidedAt: decided?.at ?? null,
    })
    .returning();
  await tx.insert(agreedWorkLine).values(lines.map((line) => ({ ...line, agreedWorkId: row!.id })));
  return row!;
}

export async function replaceLines(tx: Writer, id: string, lines: WorkLine[]) {
  await tx.delete(agreedWorkLine).where(eq(agreedWorkLine.agreedWorkId, id));
  await tx.insert(agreedWorkLine).values(lines.map((line) => ({ ...line, agreedWorkId: id })));
  await tx
    .update(agreedWork)
    .set({ totalSen: totalOf(lines) })
    .where(eq(agreedWork.id, id));
}

export async function wasSent(db: Reader, jobId: string, version: number) {
  const [row] = await db
    .select({ id: jobEvent.id })
    .from(jobEvent)
    .where(
      and(
        eq(jobEvent.jobId, jobId),
        eq(jobEvent.kind, "agreed_work"),
        sql`${jobEvent.data} @> ${JSON.stringify({ action: "sent", version })}::jsonb`,
      ),
    )
    .limit(1);
  return !!row;
}

// the booked lines with their names, for showing what changed
export async function namedBookedLines(db: Reader, bookingId: string | null) {
  if (!bookingId) return [];
  const rows = await db
    .select({ line: bookingLine, serviceName: service.name, quotationName: quotationLine.description })
    .from(bookingLine)
    .leftJoin(service, eq(service.id, bookingLine.serviceId))
    .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
    .where(eq(bookingLine.bookingId, bookingId))
    .orderBy(asc(bookingLine.seq));
  return rows.map(({ line, serviceName, quotationName }) => ({
    serviceId: line.serviceId,
    quotationLineId: line.quotationLineId,
    name: (serviceName ?? quotationName ?? null) as z.infer<typeof Translated> | null,
    customDescription: null,
    priceSen: line.priceSen,
    durationMin: line.durationMin,
    tierDiscountable: line.serviceId !== null,
  }));
}

type VersionRow = typeof agreedWork.$inferSelect;

async function versionView(db: Reader, job: Job, version: VersionRow, bookedTotalSen: number) {
  const lines = await db
    .select({ line: agreedWorkLine, serviceName: service.name, quotationName: quotationLine.description })
    .from(agreedWorkLine)
    .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
    .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
    .where(eq(agreedWorkLine.agreedWorkId, version.id))
    .orderBy(asc(agreedWorkLine.id));
  return {
    version: version.version,
    status: version.status,
    approval: version.approval,
    decidedAt: version.decidedAt?.toISOString() ?? null,
    totalSen: version.totalSen,
    bookedTotalSen,
    awaitingCustomer: version.status === "proposed" && (await wasSent(db, job.id, version.version)),
    lines: lines.map(({ line, serviceName, quotationName }) => ({
      serviceId: line.serviceId,
      quotationLineId: line.quotationLineId,
      name: (serviceName ?? quotationName ?? null) as z.infer<typeof Translated> | null,
      customDescription: line.customDescription,
      priceSen: line.priceSen,
      durationMin: line.durationMin,
      tierDiscountable: line.tierDiscountable,
    })),
  };
}

export async function agreedWorkView(db: Reader, job: Job) {
  const latest = (await latestVersion(db, job.id))!;
  return versionView(db, job, latest, totalOf(await bookedLines(db, job.bookingId)));
}

// every version, newest first
export async function agreedWorkVersions(db: Reader, job: Job) {
  const rows = await db.select().from(agreedWork).where(eq(agreedWork.jobId, job.id)).orderBy(desc(agreedWork.version));
  const booked = totalOf(await bookedLines(db, job.bookingId));
  return Promise.all(rows.map((v) => versionView(db, job, v, booked)));
}
