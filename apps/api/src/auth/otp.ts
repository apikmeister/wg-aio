import { timingSafeEqual } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { otpCode } from "../db/schema/index.js";
import { keyed } from "./tokens.js";

export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_ATTEMPTS = 3;

type Purpose = (typeof otpCode.$inferSelect)["purpose"];

export function createOtpStore(db: Db, secret: string) {
  // keyed, so a leaked table can't be brute-forced offline
  const hashOf = (phone: string, purpose: Purpose, code: string) => keyed(secret, `otp:${purpose}:${phone}:${code}`);

  return {
    async issue(phone: string, purpose: Purpose, code: string, now: Date) {
      await db.transaction(async (tx) => {
        // only the newest code works
        await tx
          .update(otpCode)
          .set({ consumedAt: now })
          .where(and(eq(otpCode.phone, phone), eq(otpCode.purpose, purpose), isNull(otpCode.consumedAt)));
        await tx.insert(otpCode).values({
          phone,
          purpose,
          codeHash: hashOf(phone, purpose, code),
          expiresAt: new Date(now.getTime() + OTP_TTL_MS),
        });
      });
    },

    async check(
      phone: string,
      purpose: Purpose,
      code: string,
      now: Date,
    ): Promise<{ ok: true } | { ok: false; attemptsLeft: number }> {
      const [live] = await db
        .select({ id: otpCode.id })
        .from(otpCode)
        .where(
          and(
            eq(otpCode.phone, phone),
            eq(otpCode.purpose, purpose),
            isNull(otpCode.consumedAt),
            gt(otpCode.expiresAt, now),
          ),
        )
        .orderBy(desc(otpCode.id))
        .limit(1);
      if (!live) return { ok: false, attemptsLeft: 0 };

      // count the attempt before comparing, so parallel guesses can't share one
      const [counted] = await db
        .update(otpCode)
        .set({ attempts: sql`${otpCode.attempts} + 1` })
        .where(and(eq(otpCode.id, live.id), lt(otpCode.attempts, OTP_MAX_ATTEMPTS), isNull(otpCode.consumedAt)))
        .returning({ attempts: otpCode.attempts, codeHash: otpCode.codeHash });
      if (!counted) return { ok: false, attemptsLeft: 0 };

      if (!timingSafeEqual(counted.codeHash, hashOf(phone, purpose, code))) {
        return { ok: false, attemptsLeft: OTP_MAX_ATTEMPTS - counted.attempts };
      }
      const [used] = await db
        .update(otpCode)
        .set({ consumedAt: now })
        .where(and(eq(otpCode.id, live.id), isNull(otpCode.consumedAt)))
        .returning({ id: otpCode.id });
      return used ? { ok: true } : { ok: false, attemptsLeft: 0 };
    },
  };
}
