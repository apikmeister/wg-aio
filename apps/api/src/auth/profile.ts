import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { staffPasswordRoute, staffPreferencesRoute, staffProfileRoute, staffSessionRevokeRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import { login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mytIso } from "../time.js";
import type { AuthKit } from "./kit.js";
import { meFor } from "./logins.js";
import { hashPassword, passwordProblem } from "./password.js";
import { checkOwnPassword } from "./password-check.js";
import { can, holdsPermission } from "./permissions.js";
import type { Permission } from "./permissions.js";
import { savePreferences } from "./preferences.js";
import { activeSessions, clearSessionCookie, revokeSessions } from "./sessions.js";

// reading one's own Profile as well as changing it
const OWN_PROFILE = "staffProfile.edit" satisfies Permission;

type Ctx = Context<AppEnv>;

// the signed-in Staff member acting on their own Login, and nobody else's
export function profileRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, auditCtx } = kit;

  const signedIn = (c: Ctx) => {
    const auth = c.get("auth");
    return auth.actor && can(auth.actor, OWN_PROFILE, {}).ok ? { auth, actor: auth.actor } : undefined;
  };

  app.openapi(staffProfileRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    const sessions = await activeSessions(db, auth.login.id, "admin", clock.realNow());
    return c.json(
      {
        me: meFor(auth.login, "admin"),
        managerPin: holdsPermission(actor, "managerPin.set") ? { set: auth.login.pinHash !== null } : null,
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
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    const { id } = c.req.valid("param");
    const now = clock.realNow();
    // another Login's session, or one already over, looks the same as one that isn't there
    const active = await activeSessions(db, auth.login.id, "admin", now);
    if (!active.some((s) => s.id === id)) return problem(c, 404, "not-found");
    const count = await revokeSessions(db, auth.login.id, now, { site: "admin", onlyId: id });
    if (count === 0) return problem(c, 404, "not-found");

    if (id === auth.sessionId) clearSessionCookie(c);
    await audit.write(
      {
        action: "auth.sessions_revoked",
        actorLoginId: auth.login.id,
        branchId: actor.branchId,
        targetType: "session",
        targetId: id,
        after: { count, reason: "one_session" },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  });

  app.openapi(staffPasswordRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    const { currentPassword, newPassword } = c.req.valid("json");
    // 403, not 401: the web client reads a 401 as signed out
    const checked = await checkOwnPassword(kit, c, auth.login, currentPassword, "auth.password_change_failed");
    if (checked.result === "locked") {
      return problem(c, 429, "locked", { retryAfterSeconds: checked.retryAfterSeconds });
    }
    if (checked.result === "wrong") return problem(c, 403, "wrong-password");
    const weak = passwordProblem(newPassword);
    if (weak) return problem(c, 400, "weak-password", { errors: [{ path: "newPassword", message: weak }] });

    const passwordHash = await hashPassword(newPassword);
    await db.transaction(async (tx) => {
      await tx.update(login).set({ passwordHash }).where(eq(login.id, auth.login.id));
      const count = await revokeSessions(tx, auth.login.id, clock.realNow(), { exceptId: auth.sessionId });
      await audit.write(
        {
          action: "auth.password_changed",
          actorLoginId: auth.login.id,
          branchId: actor.branchId,
          targetType: "login",
          targetId: auth.login.id,
          after: { sessionsRevoked: count },
        },
        auditCtx(c),
        tx,
      );
    });
    return c.body(null, 204);
  });

  app.openapi(staffPreferencesRoute, async (c) => {
    const me = signedIn(c);
    if (!me) return problem(c, 403, "forbidden");
    const { auth, actor } = me;
    const row = await savePreferences(kit, c, auth.login, c.req.valid("json"), { branchId: actor.branchId });
    return c.json(meFor(row, "admin"), 200);
  });
}
