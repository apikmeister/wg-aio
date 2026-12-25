import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { PREFERENCE_FIELDS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { AuditEntry } from "../audit.js";
import { login } from "../db/schema/index.js";
import type { LoginRow } from "./logins.js";

type Preferences = { [K in (typeof PREFERENCE_FIELDS)[number]]?: LoginRow[K] | undefined };
type Sent = Omit<Preferences, "theme"> & { theme?: LoginRow["theme"] | "system" | undefined };

// saves the theme and language to the signed-in Login, auditing only a real change
export async function savePreferences(
  { db, audit }: Pick<Deps, "db" | "audit">,
  c: Context<AppEnv>,
  current: LoginRow,
  sent: Sent,
  scope: Pick<AuditEntry, "branchId" | "customerId">,
): Promise<LoginRow> {
  // "follow the phone" is kept as no theme
  const body: Preferences = { ...sent, theme: sent.theme === "system" ? null : sent.theme };
  const changed = PREFERENCE_FIELDS.filter((k) => body[k] !== undefined && body[k] !== current[k]);
  if (!changed.length) return current;
  const pick = (from: Preferences) => Object.fromEntries(changed.map((k) => [k, from[k]]));
  return db.transaction(async (tx) => {
    const [updated] = await tx.update(login).set(pick(body)).where(eq(login.id, current.id)).returning();
    await audit.write(
      {
        action: "profile.update",
        actorLoginId: current.id,
        ...scope,
        targetType: "login",
        targetId: current.id,
        before: pick(current),
        after: pick(body),
      },
      { clientIp: c.get("clientIp") },
      tx,
    );
    return updated!;
  });
}
