import type { Db } from "../db/client.js";
import { authToken } from "../db/schema/index.js";
import type { Outbox } from "../messages/outbox.js";
import { render } from "../messages/templates.js";
import { HOUR } from "../time.js";
import type { LoginRow } from "./logins.js";
import type { SessionSite } from "./sessions.js";
import { newToken, sha256 } from "./tokens.js";

const RESET_TTL_MS = HOUR;

export type LinkChannel = "email" | "whatsapp";

export const linkChannel = (email: string | null | undefined): LinkChannel => (email ? "email" : "whatsapp");

export async function sendResetLink(
  deps: { db: Pick<Db, "insert">; outbox: Outbox },
  row: LoginRow,
  to: { channel: LinkChannel; site: SessionSite; origin: string },
  now: Date,
) {
  const token = newToken();
  await deps.db.insert(authToken).values({
    tokenHash: sha256(token),
    kind: "password_reset",
    loginId: row.id,
    expiresAt: new Date(now.getTime() + RESET_TTL_MS),
  });
  const link = `${to.origin}/${to.site === "club" ? "set-password" : "reset"}?t=${token}`;
  await deps.outbox.send(
    {
      channel: to.channel,
      toAddress: to.channel === "email" ? row.email! : row.phone!,
      toLoginId: row.id,
      toCustomerId: row.customerId,
      language: row.uiLanguage,
      event: "auth.password_reset",
      body: render("passwordReset", row.uiLanguage, { link }),
    },
    deps.db,
  );
}
