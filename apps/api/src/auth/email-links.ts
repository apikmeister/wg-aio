import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Context } from "hono";
import type { Language } from "@wg/contract";
import type { AppEnv } from "../app.js";
import type { Db } from "../db/client.js";
import { authToken, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { DAY, HOUR } from "../time.js";
import type { AuthKit } from "./kit.js";
import type { Check, Rule } from "./limits.js";
import type { CustomerLogin } from "./logins.js";
import { newToken, sha256 } from "./tokens.js";

const VERIFY_TTL_MS = DAY;
const EMAIL_LOGIN: Rule = { limit: 5, windowMs: HOUR };

export const byEmail = (email: string) => sql`lower(${login.email}) = lower(${email})`;

// a Login asks for at most 5 email links an hour
export async function refuseEmailLink(kit: AuthKit, c: Context<AppEnv>, loginId: string, now: Date) {
  const { limiter, bucket } = kit;
  const check: Check = [bucket("email:login", loginId), EMAIL_LOGIN];
  const wait = await limiter.waitFor([check], now);
  if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
  await limiter.hitAll([check], now);
  return undefined;
}

// a taken address gets a note with no link, written the same way so nothing gives it away
export async function sendVerifyLink(
  deps: { db: Db; outbox: Outbox },
  asker: CustomerLogin,
  email: string,
  to: { origin: string; language: Language },
  now: Date,
) {
  const [holder] = await deps.db.select().from(login).where(byEmail(email));
  if (holder?.id === asker.loginId && holder.emailVerifiedAt) return;

  const token = newToken();
  const link = `${to.origin}/verify?t=${token}`;
  await deps.db.transaction(async (tx) => {
    await tx.insert(authToken).values({
      tokenHash: sha256(token),
      kind: "email_verify",
      loginId: asker.loginId,
      email,
      expiresAt: new Date(now.getTime() + VERIFY_TTL_MS),
    });
    const someoneElse = holder && holder.id !== asker.loginId;
    await deps.outbox.send(
      someoneElse
        ? {
            channel: "email",
            toAddress: holder.email!,
            toLoginId: holder.id,
            toCustomerId: holder.customerId,
            language: holder.uiLanguage,
            event: "auth.email_in_use",
            body: render("emailInUse", holder.uiLanguage, {}),
          }
        : {
            channel: "email",
            toAddress: email,
            toLoginId: asker.loginId,
            toCustomerId: asker.customerId,
            language: to.language,
            event: "auth.email_verify",
            body: render("emailVerify", to.language, { link }),
          },
      tx,
    );
  });
}

// the newest address still waiting on its link
export async function pendingEmail(db: Pick<Db, "select">, loginId: string, now: Date) {
  const [row] = await db
    .select({ email: authToken.email })
    .from(authToken)
    .where(
      and(
        eq(authToken.loginId, loginId),
        eq(authToken.kind, "email_verify"),
        isNull(authToken.consumedAt),
        gt(authToken.expiresAt, now),
      ),
    )
    .orderBy(desc(authToken.createdAt))
    .limit(1);
  return row?.email ?? null;
}
