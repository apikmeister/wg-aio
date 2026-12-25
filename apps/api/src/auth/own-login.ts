import type { Context } from "hono";
import { eq } from "drizzle-orm";
import type { AppEnv } from "../app.js";
import { onDemoClock } from "../clock.js";
import { login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mytIso } from "../time.js";
import type { AuthKit } from "./kit.js";
import { hashPassword, passwordProblem } from "./password.js";
import { checkOwnPassword } from "./password-check.js";
import type { AuditScope } from "./password-check.js";
import { activeSessions, clearSessionCookie, revokeSessions } from "./sessions.js";

type Ctx = Context<AppEnv>;

// the signed-in Login's active sessions on this site, newest first, shown on the Demo Clock like everything else
export async function ownSessions(kit: AuthKit, c: Ctx) {
  const auth = c.get("auth");
  const rows = await activeSessions(kit.db, auth.login.id, auth.site, kit.clock.realNow());
  const shown = await onDemoClock(kit.clock);
  return rows.map((s) => ({
    id: s.id,
    device: s.userAgent,
    createdAt: mytIso(shown(s.createdAt)),
    lastSeenAt: mytIso(shown(s.lastSeenAt)),
    current: s.id === auth.sessionId,
  }));
}

// another Login's session, or one already over, looks the same as one that isn't there
export async function endOwnSession(kit: AuthKit, c: Ctx, id: string, scope: AuditScope) {
  const { db, clock, audit, auditCtx } = kit;
  const auth = c.get("auth");
  const now = clock.realNow();
  const active = await activeSessions(db, auth.login.id, auth.site, now);
  if (!active.some((s) => s.id === id)) return problem(c, 404, "not-found");
  const count = await revokeSessions(db, auth.login.id, now, { site: auth.site, onlyId: id });
  if (count === 0) return problem(c, 404, "not-found");

  if (id === auth.sessionId) clearSessionCookie(c);
  await audit.write(
    {
      action: "auth.sessions_revoked",
      actorLoginId: auth.login.id,
      ...scope,
      targetType: "session",
      targetId: id,
      after: { count, reason: "one_session" },
    },
    auditCtx(c),
  );
  return c.body(null, 204);
}

// a Login with no password yet sets one freely; after that the current one is needed
export async function saveOwnPassword(
  kit: AuthKit,
  c: Ctx,
  body: { currentPassword?: string | undefined; newPassword: string },
  scope: AuditScope,
) {
  const { db, clock, audit, auditCtx } = kit;
  const auth = c.get("auth");
  const [row] = await db.select().from(login).where(eq(login.id, auth.login.id));
  const first = row!.passwordHash === null;
  if (!first) {
    // 403, not 401: the web client reads a 401 as signed out
    if (body.currentPassword === undefined) return problem(c, 403, "current-password-required");
    const checked = await checkOwnPassword(kit, c, row!, body.currentPassword, "auth.password_change_failed", scope);
    if (checked.result === "locked") {
      return problem(c, 429, "locked", { retryAfterSeconds: checked.retryAfterSeconds });
    }
    if (checked.result === "wrong") return problem(c, 403, "wrong-password");
  }
  const weak = passwordProblem(body.newPassword);
  if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "newPassword", message: weak }] });

  const passwordHash = await hashPassword(body.newPassword);
  await db.transaction(async (tx) => {
    await tx.update(login).set({ passwordHash }).where(eq(login.id, row!.id));
    const count = await revokeSessions(tx, row!.id, clock.realNow(), { exceptId: auth.sessionId });
    await audit.write(
      {
        action: first ? "auth.password_set" : "auth.password_changed",
        actorLoginId: row!.id,
        ...scope,
        targetType: "login",
        targetId: row!.id,
        after: { sessionsRevoked: count },
      },
      auditCtx(c),
      tx,
    );
  });
  return c.body(null, 204);
}
