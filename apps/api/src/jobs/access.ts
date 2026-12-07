import type { Context } from "hono";
import { eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission, Target } from "../auth/permissions.js";
import { job } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import type { Acting } from "./change.js";

type Row = typeof job.$inferSelect;
type Step = Row["step"];

const STAGE: Partial<Record<Step, NonNullable<Target["jobStage"]>>> = {
  checked_in: "checkIn",
  in_progress: "inProgress",
  qc: "qc",
  ready: "ready",
  collected: "collected",
};

export function jobTarget(row: Pick<Row, "step" | "branchId" | "customerId" | "assignedDetailerId">): Target {
  const stage = STAGE[row.step];
  return {
    branchId: row.branchId,
    customerId: row.customerId,
    ...(row.assignedDetailerId ? { assignedDetailerId: row.assignedDetailerId } : {}),
    ...(stage ? { jobStage: stage } : {}),
  };
}

const OPEN_STEPS: Step[] = ["checked_in", "in_progress", "qc", "ready"];

// the steps a change is allowed at, and what a Job that has gone past them gets
export type StepRule = { at: Step[]; past?: { status: 403; slug: "forbidden" } };

// the same step is refused the same way on every route
export function refuseAtStep(c: Context<AppEnv>, step: Step, { at, past }: StepRule) {
  if (at.includes(step)) return undefined;
  if (!OPEN_STEPS.includes(step)) return problem(c, 409, "job-closed");
  if (OPEN_STEPS.indexOf(step) < OPEN_STEPS.indexOf(at[0]!)) return problem(c, 409, "job-not-started");
  return past ? problem(c, past.status, past.slug) : problem(c, 409, "job-closed");
}

// loads the Job and checks the actor may act on it; a missing Job is a 404
export function jobLookup({ db, clock, audit }: Pick<Deps, "db" | "clock" | "audit">) {
  return async (c: Context<AppEnv>, id: string, permission: Permission) => {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    if (!row) return { refused: problem(c, 404, "not-found") };
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, permission, jobTarget(row)).ok) return { refused: problem(c, 403, "forbidden") };
    const acting: Acting = { actorId: actor.id, record: actorAudit(c, audit, row), now: await clock.now() };
    return { row, acting };
  };
}
