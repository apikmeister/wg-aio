import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { login } from "../db/schema/index.js";
import { verifyPassword } from "./password.js";
import { actorFor } from "./sessions.js";

const MAX_TRIES = 5;
const LOCK_MS = 15 * 60_000;

export type PinResult =
  { ok: true } | { ok: false; reason: "not-allowed" | "locked" } | { ok: false; reason: "wrong"; triesLeft: number };

// approves one action at a counter; it never becomes a session
export async function verifyManagerPin(
  deps: { db: Db; clock: Clock; audit: AuditWriter },
  opts: { managerLoginId: string; pin: string; branchId: string },
): Promise<PinResult> {
  const { db, clock, audit } = deps;
  const now = clock.realNow();
  const [row] = await db.select().from(login).where(eq(login.id, opts.managerLoginId));
  const actor = row && actorFor(row);
  const allowed =
    actor && (actor.role === "owner" || (actor.role === "branchManager" && actor.branchId === opts.branchId));
  if (!allowed || !row.pinHash) return { ok: false, reason: "not-allowed" };

  // count the try first, so parallel guesses can't slip past the limit
  const [counted] = await db
    .update(login)
    .set({ pinFailedCount: sql`${login.pinFailedCount} + 1` })
    .where(and(eq(login.id, row.id), or(isNull(login.pinLockedUntil), lte(login.pinLockedUntil, now))))
    .returning({ tries: login.pinFailedCount });
  if (!counted) return { ok: false, reason: "locked" };

  if (await verifyPassword(row.pinHash, opts.pin)) {
    await db.update(login).set({ pinFailedCount: 0, pinLockedUntil: null }).where(eq(login.id, row.id));
    return { ok: true };
  }
  if (counted.tries < MAX_TRIES) return { ok: false, reason: "wrong", triesLeft: MAX_TRIES - counted.tries };

  await db
    .update(login)
    .set({ pinFailedCount: 0, pinLockedUntil: new Date(now.getTime() + LOCK_MS) })
    .where(eq(login.id, row.id));
  await audit.write({ action: "auth.pin_locked", actorLoginId: row.id, branchId: opts.branchId }, {});
  return { ok: false, reason: "wrong", triesLeft: 0 };
}
