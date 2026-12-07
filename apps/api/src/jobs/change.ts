import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import type { jobEvent } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import type { ProblemSlug } from "../http/problem.js";

export type Writer = Pick<Db, "select" | "insert" | "update" | "delete">;

// who makes a change, how it's audited, and when
export type Acting = { actorId: string; record: ActorAudit; now: Date };

// thrown inside a transaction when another request got there first
export class Conflict extends Error {
  constructor(readonly slug: ProblemSlug) {
    super(slug);
  }
}

export const timelineRow = (
  jobId: string,
  { actorId, now }: Pick<Acting, "actorId" | "now">,
  entry: Pick<typeof jobEvent.$inferInsert, "kind" | "data">,
) => ({ jobId, byLoginId: actorId, at: now, ...entry });

// the slug of what stopped the change, or undefined once committed; a lost race gets one more try
export async function commitOrConflict(
  db: Db,
  change: (tx: Writer) => Promise<void>,
  raced: ProblemSlug = "bay-time-clash",
): Promise<ProblemSlug | undefined> {
  for (let attempt = 1; ; attempt++) {
    try {
      await db.transaction(change);
      return undefined;
    } catch (e) {
      if (e instanceof Conflict) return e.slug;
      if (!isExclusionViolation(e) && !isDeadlock(e)) throw e;
      if (attempt === 2) return raced;
    }
  }
}
