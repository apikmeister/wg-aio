import { and, desc, eq, gt, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { rateLimit } from "../db/schema/index.js";
import { MINUTE } from "../time.js";

// lockout: once the limit is reached the window restarts, so the lock lasts a full window
export type Rule = { limit: number; windowMs: number; lockout?: boolean };
// every check of a signed-in Staff member's password shares this lock
export const REAUTH: Rule = { limit: 5, windowMs: 15 * MINUTE, lockout: true };

// wrong passwords for one identifier lock it
export const SIGN_IN_ID: Rule = { limit: 5, windowMs: 15 * MINUTE, lockout: true };
// and wrong passwords from one network address lock it, whoever they were for
export const SIGN_IN_IP: Rule = { limit: 20, windowMs: 15 * MINUTE, lockout: true };

// a bucket with no key (no client IP, say) is skipped
export type Check = readonly [bucket: string | null | undefined, rule: Rule];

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

    // seconds until every bucket is open again, 0 when they all are
    async waitFor(checks: Check[], now: Date) {
      for (const [key, rule] of checks) {
        const wait = key ? await this.blockedFor(key, rule, now) : 0;
        if (wait > 0) return wait;
      }
      return 0;
    },

    async hitAll(checks: Check[], now: Date) {
      const counts: number[] = [];
      for (const [key, rule] of checks) counts.push(key ? await this.hit(key, rule, now) : 0);
      return counts;
    },

    async clear(bucket: string) {
      await db.delete(rateLimit).where(eq(rateLimit.bucket, bucket));
    },
  };
}
