import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import type { Language } from "@wg/contract";
import type { Db } from "../db/client.js";
import { authToken, login } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { DAY } from "../time.js";
import { newToken, sha256 } from "./tokens.js";

const VERIFY_TTL_MS = DAY;

export const byEmail = (email: string) => sql`lower(${login.email}) = lower(${email})`;

type Asker = { loginId: string; customerId: string; language: Language };

// a link to the address, or, when another Login has it, a note to that Login with no link;
// both write the same rows, so the answer and its timing give nothing away
export async function sendVerifyLink(
  deps: { db: Db; outbox: Outbox },
  asker: Asker,
  email: string,
  to: { origin: string },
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
            language: asker.language,
            event: "auth.email_verify",
            body: render("emailVerify", asker.language, { link }),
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
