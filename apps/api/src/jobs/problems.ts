import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { job, jobEvent } from "../db/schema/index.js";

const handledEvent = sql`EXISTS (
  SELECT 1 FROM job_event h
  WHERE h.job_id = ${jobEvent.jobId} AND h.kind = 'problem_handled' AND h.data->>'problemId' = ${jobEvent.id}::text
)`;

// reported, not marked as handled, on a car that's still here
const stillOpen = and(
  eq(jobEvent.kind, "problem"),
  sql`NOT ${handledEvent}`,
  notInArray(job.step, ["collected", "cancelled"]),
);

export const openProblems = (db: Pick<Db, "select" | "selectDistinct">, jobId: string) =>
  db
    .select({ id: jobEvent.id, at: jobEvent.at, byLoginId: jobEvent.byLoginId, data: jobEvent.data })
    .from(jobEvent)
    .innerJoin(job, eq(job.id, jobEvent.jobId))
    .where(and(eq(jobEvent.jobId, jobId), stillOpen))
    .orderBy(asc(jobEvent.at), asc(jobEvent.id));

// which of these Jobs have one
export async function jobsWithProblems(db: Pick<Db, "select" | "selectDistinct">, jobIds: string[]) {
  const rows = jobIds.length
    ? await db
        .selectDistinct({ jobId: jobEvent.jobId })
        .from(jobEvent)
        .innerJoin(job, eq(job.id, jobEvent.jobId))
        .where(and(inArray(jobEvent.jobId, jobIds), stillOpen))
    : [];
  return new Set(rows.map((r) => r.jobId));
}

// the Jobs at any Branch with one, for a list to narrow to
export const jobIdsWithProblems = (db: Pick<Db, "select" | "selectDistinct">) =>
  db.select({ id: jobEvent.jobId }).from(jobEvent).innerJoin(job, eq(job.id, jobEvent.jobId)).where(stillOpen);
