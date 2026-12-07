import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import {
  PREFERENCE_FIELDS,
  staffPasswordRoute,
  staffPreferencesRoute,
  staffProfileRoute,
  staffSessionRevokeRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import { login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mytIso } from "../time.js";
import type { AuthKit } from "./kit.js";
import { REAUTH } from "./limits.js";
import type { Check } from "./limits.js";
import { meFor } from "./logins.js";
import { hashPassword, passwordProblem, verifyPassword } from "./password.js";
import { can, holdsPermission } from "./permissions.js";
import { activeAdminSessions, clearSessionCookie, revokeSessions } from "./sessions.js";

type Ctx = Context<AppEnv>;

// the signed-in Staff member acting on their own Login, and nobody else's
export function profileRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, limiter, bucket, auditCtx } = kit;

  const signedIn = (c: Ctx) => {
    const auth = c.get("auth");
    return auth.actor && can(auth.actor, "staffProfile.edit", {}).ok ? auth : undefined;
  };

  app.openapi(staffProfileRoute, async (c) => {
    const auth = signedIn(c);
    if (!auth) return problem(c, 403, "forbidden");
    const sessions = await activeAdminSessions(db, auth.login.id, clock.realNow());
    return c.json(
      {
        me: meFor(auth.login, "admin"),
        managerPin: holdsPermission(auth.actor!, "managerPin.set") ? { set: auth.login.pinHash !== null } : null,
        sessions: sessions.map((s) => ({
          id: s.id,
          device: s.userAgent,
          createdAt: mytIso(s.createdAt),
          lastSeenAt: mytIso(s.lastSeenAt),
          current: s.id === auth.sessionId,
        })),
      },
      200,
    );
  });

  app.openapi(staffSessionRevokeRoute, async (c) => {
    const auth = signedIn(c);
    if (!auth) return problem(c, 403, "forbidden");
    const { id } = c.req.valid("param");
    // another Login's session looks the same as one that isn't there
    const count = await revokeSessions(db, auth.login.id, clock.realNow(), { site: "admin", onlyId: id });
    if (count === 0) return problem(c, 404, "not-found");
    if (id === auth.sessionId) clearSessionCookie(c);
    await audit.write(
      {
        action: "auth.sessions_revoked",
        actorLoginId: auth.login.id,
        targetType: "session",
        targetId: id,
        after: { count, reason: "one_session" },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  });

  app.openapi(staffPasswordRoute, async (c) => {
    const auth = signedIn(c);
    if (!auth) return problem(c, 403, "forbidden");
    const { currentPassword, newPassword } = c.req.valid("json");
    const now = clock.realNow();
    const check: Check = [bucket("reauth:login", auth.login.id), REAUTH];
    const wait = await limiter.waitFor([check], now);
    if (wait > 0) return problem(c, 429, "locked", { retryAfterSeconds: wait });

    const ok = !!auth.login.passwordHash && (await verifyPassword(auth.login.passwordHash, currentPassword));
    if (!ok) {
      await limiter.hitAll([check], now);
      await audit.write({ action: "auth.password_change_failed", actorLoginId: auth.login.id }, auditCtx(c));
      return problem(c, 403, "wrong-password");
    }
    const weak = passwordProblem(newPassword);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "newPassword", message: weak }] });

    const passwordHash = await hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.update(login).set({ passwordHash }).where(eq(login.id, auth.login.id));
      const count = await revokeSessions(tx, auth.login.id, now, { exceptId: auth.sessionId });
      await audit.write(
        {
          action: "auth.password_changed",
          actorLoginId: auth.login.id,
          targetType: "login",
          targetId: auth.login.id,
          after: { sessionsRevoked: count },
        },
        auditCtx(c),
        tx,
      );
    });
    await limiter.clear(check[0]!);
    return c.body(null, 204);
  });

  app.openapi(staffPreferencesRoute, async (c) => {
    const auth = signedIn(c);
    if (!auth) return problem(c, 403, "forbidden");
    const current = auth.login;
    const body = c.req.valid("json");
    const changed = PREFERENCE_FIELDS.filter((k) => body[k] !== undefined && body[k] !== current[k]);
    if (!changed.length) return c.json(meFor(current, "admin"), 200);
    const pick = (from: typeof body | typeof current) => Object.fromEntries(changed.map((k) => [k, from[k]]));
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx.update(login).set(pick(body)).where(eq(login.id, current.id)).returning();
      await audit.write(
        {
          action: "profile.update",
          actorLoginId: current.id,
          targetType: "login",
          targetId: current.id,
          before: pick(current),
          after: pick(body),
        },
        auditCtx(c),
        tx,
      );
      return updated!;
    });
    return c.json(meFor(row, "admin"), 200);
  });
}
