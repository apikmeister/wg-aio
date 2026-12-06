import { and, desc, eq, gt, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { rateLimit } from "../db/schema/index.js";

// lockout: once the limit is reached the window restarts, so the lock lasts a full window
export type Rule = { limit: number; windowMs: number; lockout?: boolean };

export type Limiter = ReturnType<typeof createLimiter>;

export function createLimiter(db: Db) {
  const active = (tx: Pick<Db, "select">, bucket: string, rule: Rule, now: Date) =>
    tx
      .select()
      .from(rateLimit)
      .where(and(eq(rateLimit.bucket, bucket), gt(rateLimit.windowStart, new Date(now.getTime() - rule.windowMs))))
      .orderBy(desc(rateLimit.windowStart))
      .limit(1);

  return {
    async blockedFor(bucket: string, rule: Rule, now: Date) {
      const [row] = await active(db, bucket, rule, now);
      if (!row || row.count < rule.limit) return 0;
      return Math.ceil((row.windowStart.getTime() + rule.windowMs - now.getTime()) / 1000);
    },

    async hit(bucket: string, rule: Rule, now: Date) {
      return db.transaction(async (tx) => {
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${bucket}, 0))`);
        const [row] = await active(tx, bucket, rule, now);
        if (!row) {
          await tx
            .delete(rateLimit)
            .where(
              and(eq(rateLimit.bucket, bucket), lte(rateLimit.windowStart, new Date(now.getTime() - rule.windowMs))),
            );
          await tx.insert(rateLimit).values({ bucket, windowStart: now, count: 1 });
          return 1;
        }
        const count = row.count + 1;
        const restart = rule.lockout && count === rule.limit;
        await tx
          .update(rateLimit)
          .set({ count, ...(restart ? { windowStart: now } : {}) })
          .where(and(eq(rateLimit.bucket, bucket), eq(rateLimit.windowStart, row.windowStart)));
        return count;
      });
    },

    async clear(bucket: string) {
      await db.delete(rateLimit).where(eq(rateLimit.bucket, bucket));
    },
  };
}
