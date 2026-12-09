import type { Db } from "../db/client.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import type { jobEvent } from "../db/schema/index.js";
import type { ActorAudit } from "../http/actor-audit.js";
import type { ProblemSlug } from "../http/problem.js";

export type Writer = Pick<Db, "select" | "insert" | "update" | "delete" | "execute">;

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

// what the change returned once committed, or the slug of what stopped it; a lost race gets one more try
export async function commitOrRefuse<T>(
  db: Db,
  change: (tx: Writer) => Promise<T>,
  raced: ProblemSlug = "bay-time-clash",
): Promise<{ done: T } | { refused: ProblemSlug }> {
  for (let attempt = 1; ; attempt++) {
    try {
      return { done: await db.transaction(change) };
    } catch (e) {
      if (e instanceof Conflict) return { refused: e.slug };
      if (!isExclusionViolation(e) && !isDeadlock(e)) throw e;
      if (attempt === 2) return { refused: raced };
    }
  }
}

// the slug of what stopped the change, or undefined once committed
export async function commitOrConflict(
  db: Db,
  change: (tx: Writer) => Promise<void>,
  raced: ProblemSlug = "bay-time-clash",
): Promise<ProblemSlug | undefined> {
  const result = await commitOrRefuse(db, change, raced);
  return "refused" in result ? result.refused : undefined;
}
