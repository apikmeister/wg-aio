import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import type { Context } from "hono";
import { setPinRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import type { AuditWriter } from "../audit.js";
import type { Clock } from "../clock.js";
import type { Db } from "../db/client.js";
import { login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { MINUTE } from "../time.js";
import type { AuthKit } from "./kit.js";
import { hashPassword, verifyPassword } from "./password.js";
import { can } from "./permissions.js";
import { actorFor, recentlyReauthed } from "./sessions.js";

const MAX_TRIES = 5;
const LOCK_MS = 15 * MINUTE;

export type PinResult =
  | { ok: true }
  | { ok: false; reason: "not-allowed" }
  | { ok: false; reason: "locked"; retryAfterSeconds: number }
  | { ok: false; reason: "wrong"; triesLeft: number };

// approves one action at a counter; it never becomes a session
export async function verifyManagerPin(
  deps: { db: Db; clock: Clock; audit: AuditWriter },
  // no Branch is the Owner's own screen, which only the Owner approves
  opts: {
    managerLoginId: string;
    pin: string;
    branchId: string | null;
    customerId?: string;
    clientIp?: string | undefined;
  },
): Promise<PinResult> {
  const { db, clock, audit } = deps;
  const now = clock.realNow();
  const [row] = await db.select().from(login).where(eq(login.id, opts.managerLoginId));
  const actor = row && actorFor(row);
  // nobody approves for their own linked Customer either
  const target = {
    ...(opts.branchId ? { branchId: opts.branchId } : {}),
    ...(opts.customerId ? { customerId: opts.customerId } : {}),
  };
  if (!actor || !row.pinHash || !can(actor, "managerPin.approve", target).ok) {
    return { ok: false, reason: "not-allowed" };
  }

  // count the try first, so parallel guesses can't slip past the limit
  const [counted] = await db
    .update(login)
    .set({ pinFailedCount: sql`${login.pinFailedCount} + 1` })
    .where(and(eq(login.id, row.id), or(isNull(login.pinLockedUntil), lte(login.pinLockedUntil, now))))
    .returning({ tries: login.pinFailedCount });
  if (!counted) {
    const wait = (row.pinLockedUntil?.getTime() ?? now.getTime() + LOCK_MS) - now.getTime();
    return { ok: false, reason: "locked", retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
  }

  if (await verifyPassword(row.pinHash, opts.pin)) {
    await db.update(login).set({ pinFailedCount: 0, pinLockedUntil: null }).where(eq(login.id, row.id));
    return { ok: true };
  }
  if (counted.tries < MAX_TRIES) return { ok: false, reason: "wrong", triesLeft: MAX_TRIES - counted.tries };

  await db
    .update(login)
    .set({ pinFailedCount: 0, pinLockedUntil: new Date(now.getTime() + LOCK_MS) })
    .where(eq(login.id, row.id));
  await audit.write(
    { action: "auth.pin_locked", actorLoginId: row.id, branchId: opts.branchId },
    { clientIp: opts.clientIp },
  );
  return { ok: false, reason: "locked", retryAfterSeconds: LOCK_MS / 1000 };
}

// the managers whose PIN would approve an action at this Branch, or the Owner's own screen when there's none
export async function pinApprovers(db: Pick<Db, "select">, target: { branchId: string | null; customerId: string }) {
  const { branchId, customerId } = target;
  const managers = await db
    .select()
    .from(login)
    .where(
      and(
        isNotNull(login.pinHash),
        branchId
          ? or(
              eq(login.staffRole, "owner"),
              and(eq(login.staffRole, "branch_manager"), eq(login.staffBranchId, branchId)),
            )
          : eq(login.staffRole, "owner"),
      ),
    )
    .orderBy(asc(login.staffDisplayName), asc(login.id));
  return managers
    .filter((m) => {
      const who = actorFor(m);
      return who && can(who, "managerPin.approve", { ...(branchId ? { branchId } : {}), customerId }).ok;
    })
    .map((m) => ({ id: m.id, name: m.staffDisplayName ?? "" }));
}

// null once approved, otherwise the refusal to send back
export async function managerApproval(
  c: Context<AppEnv>,
  deps: { db: Db; clock: Clock; audit: AuditWriter },
  opts: { managerLoginId: string; pin: string; branchId: string | null; customerId?: string },
) {
  const check = await verifyManagerPin(deps, { ...opts, clientIp: c.get("clientIp") });
  if (check.ok) return null;
  if (check.reason === "wrong") return problem(c, 403, "wrong-pin", { attemptsLeft: check.triesLeft });
  if (check.reason === "locked") return problem(c, 403, "pin-locked", { retryAfterSeconds: check.retryAfterSeconds });
  return problem(c, 403, "approver-not-allowed");
}

export function pinRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, auditCtx } = kit;

  app.openapi(setPinRoute, async (c) => {
    const auth = c.get("auth");
    const { pin } = c.req.valid("json");
    const now = clock.realNow();
    if (!auth.actor || !can(auth.actor, "managerPin.set", {}).ok) return problem(c, 403, "forbidden");
    if (!recentlyReauthed(auth.reauthAt, now)) return problem(c, 403, "reauth-required");

    await db
      .update(login)
      .set({ pinHash: await hashPassword(pin), pinFailedCount: 0, pinLockedUntil: null })
      .where(eq(login.id, auth.login.id));
    await audit.write(
      { action: "auth.pin_set", actorLoginId: auth.login.id, branchId: auth.login.staffBranchId },
      auditCtx(c),
    );
    return c.body(null, 204);
  });
}
