import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { sessionRevokeRoute, securityRoute } from "@wg/contract";
import type { AppEnv } from "../app.js";
import { auditLog, customer, login, session } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mytIso } from "../time.js";
import type { AuthKit } from "./kit.js";
import { can } from "./permissions.js";
import { clearSessionCookie, liveAdminSession, revokeSessions } from "./sessions.js";

const RECENT = 50;
const EVENTS = {
  "auth.sign_in": "sign_in",
  "auth.sign_in_failed": "sign_in_failed",
  "auth.locked": "locked",
  "auth.sessions_revoked": "sessions_revoked",
} as const;
type Action = keyof typeof EVENTS;

const SCOPES = ["identifier", "ip", "password"] as const;
const SITES = ["club", "admin"] as const;
const pick = <T extends string>(options: readonly T[], value: unknown) => options.find((o) => o === value) ?? null;

// the Owner's view of who signed in, who couldn't, and every Admin session still open
export function securityRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, auditCtx } = kit;

  const owner = (c: Context<AppEnv>) => {
    const { actor } = c.get("auth");
    return actor && can(actor, "security.view", {}).ok ? actor : undefined;
  };

  app.openapi(securityRoute, async (c) => {
    if (!owner(c)) return problem(c, 403, "forbidden");
    const now = clock.realNow();
    const events = await db
      .select({
        id: auditLog.id,
        action: auditLog.action,
        loginId: auditLog.actorLoginId,
        name: sql<string | null>`coalesce(${login.staffDisplayName}, ${customer.name})`,
        after: auditLog.after,
        realAt: auditLog.realAt,
      })
      .from(auditLog)
      .leftJoin(login, eq(login.id, auditLog.actorLoginId))
      .leftJoin(customer, eq(customer.id, login.customerId))
      .where(inArray(auditLog.action, Object.keys(EVENTS)))
      .orderBy(desc(auditLog.realAt), desc(auditLog.id))
      .limit(RECENT);
    const sessions = await db
      .select({ s: session, name: login.staffDisplayName, role: login.staffRole })
      .from(session)
      .innerJoin(login, eq(login.id, session.loginId))
      .where(and(liveAdminSession(now), isNotNull(login.staffRole)))
      .orderBy(desc(session.id));

    return c.json(
      {
        events: events.map((e) => {
          const after = (e.after ?? {}) as Record<string, unknown>;
          return {
            id: e.id,
            kind: EVENTS[e.action as Action],
            login: e.loginId ? { id: e.loginId, name: e.name } : null,
            site: pick(SITES, after.site),
            scope: pick(SCOPES, after.scope),
            at: mytIso(e.realAt),
          };
        }),
        sessions: sessions.map(({ s, name, role }) => ({
          id: s.id,
          login: { id: s.loginId, name, role: role! },
          device: s.userAgent,
          createdAt: mytIso(s.createdAt),
          lastSeenAt: mytIso(s.lastSeenAt),
          current: s.id === c.get("auth").sessionId,
        })),
      },
      200,
    );
  });

  app.openapi(sessionRevokeRoute, async (c) => {
    const actor = owner(c);
    if (!actor) return problem(c, 403, "forbidden");
    const { id } = c.req.valid("param");
    const now = clock.realNow();
    const [found] = await db
      .select({ loginId: session.loginId, branchId: login.staffBranchId })
      .from(session)
      .innerJoin(login, eq(login.id, session.loginId))
      .where(and(eq(session.id, id), liveAdminSession(now)));
    if (!found) return problem(c, 404, "not-found");
    const count = await revokeSessions(db, found.loginId, now, { site: "admin", onlyId: id });
    if (count === 0) return problem(c, 404, "not-found");

    if (id === c.get("auth").sessionId) clearSessionCookie(c);
    await audit.write(
      {
        action: "auth.sessions_revoked",
        actorLoginId: actor.id,
        branchId: found.branchId,
        targetType: "session",
        targetId: id,
        after: { count, reason: "revoked_by_owner", loginId: found.loginId, site: "admin" },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  });
}
