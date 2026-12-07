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

const STAGE: Partial<Record<Row["step"], NonNullable<Target["jobStage"]>>> = {
  checked_in: "checkIn",
  in_progress: "inProgress",
  qc: "qc",
  ready: "ready",
  collected: "collected",
};

export function jobTarget(row: Row): Target {
  const stage = STAGE[row.step];
  return {
    branchId: row.branchId,
    customerId: row.customerId,
    ...(row.assignedDetailerId ? { assignedDetailerId: row.assignedDetailerId } : {}),
    ...(stage ? { jobStage: stage } : {}),
  };
}

// loads the Job and checks the actor may act on it; a missing Job is a 404
export function jobLookup({ db, clock, audit }: Pick<Deps, "db" | "clock" | "audit">) {
  return async (c: Context<AppEnv>, id: string, permission: Permission) => {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    if (!row) return { refused: problem(c, 404, "not-found") };
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, permission, jobTarget(row)).ok) return { refused: problem(c, 403, "forbidden") };
    const acting: Acting = { actorId: actor.id, record: actorAudit(c, audit, row), now: await clock.now() };
    return { row, actor, acting };
  };
}
