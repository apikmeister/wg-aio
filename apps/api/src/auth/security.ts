import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import {
  ADJUSTMENT_LIMIT,
  LOCK_SCOPES,
  REAUTH_ACTIONS,
  SESSION_SITES,
  securityBaselineRoute,
  sessionRevokeRoute,
  securityRoute,
} from "@wg/contract";
import type { AppEnv } from "../app.js";
import { auditLog, customer, login, session } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { DAY, HOUR, MINUTE, mytIso } from "../time.js";
import type { AuthKit } from "./kit.js";
import { REAUTH, SIGN_IN_ID, SIGN_IN_IP } from "./limits.js";
import { OTP_MAX_ATTEMPTS, OTP_TTL_MS } from "./otp.js";
import { PASSWORD_MIN_LENGTH } from "./password.js";
import { can } from "./permissions.js";
import { ADMIN_IDLE, clearSessionCookie, LIFETIME, liveSession, REAUTH_WINDOW, revokeSessions } from "./sessions.js";
import { OTP_DIGITS } from "./tokens.js";

const RECENT = 50;
const SESSIONS = 200;
const EVENTS = {
  "auth.sign_in": "sign_in",
  "auth.sign_in_failed": "sign_in_failed",
  "auth.locked": "locked",
  "auth.sessions_revoked": "sessions_revoked",
} as const;
type Action = keyof typeof EVENTS;

// how long each kind of lockout lasts from the moment it locked
const LOCK_MS = { identifier: SIGN_IN_ID.windowMs, ip: SIGN_IN_IP.windowMs, password: REAUTH.windowMs };
const LONGEST_LOCK = Math.max(...Object.values(LOCK_MS));

const pick = <T extends string>(options: readonly T[], value: unknown) => options.find((o) => o === value) ?? null;

const BASELINE = {
  passwordMinLength: PASSWORD_MIN_LENGTH,
  signInLockout: {
    attempts: SIGN_IN_ID.limit,
    addressAttempts: SIGN_IN_IP.limit,
    minutes: SIGN_IN_ID.windowMs / MINUTE,
  },
  otp: { digits: OTP_DIGITS, expiryMinutes: OTP_TTL_MS / MINUTE, attempts: OTP_MAX_ATTEMPTS },
  sessions: {
    clubDays: LIFETIME.club / DAY,
    adminHours: LIFETIME.admin / HOUR,
    adminIdleMinutes: ADMIN_IDLE / MINUTE,
  },
  reauth: { minutes: REAUTH_WINDOW / MINUTE, adjustmentsOver: ADJUSTMENT_LIMIT, actions: [...REAUTH_ACTIONS] },
};

// on the Member App a Login is a Customer, whatever else it is
const isAdmin = sql<boolean>`${session.site} = 'admin'`;

// the Owner's view of who signed in, who couldn't, and every session still open on either site
export function securityRoutes(app: OpenAPIHono<AppEnv>, kit: AuthKit) {
  const { db, clock, audit, auditCtx } = kit;

  const owner = (c: Context<AppEnv>) => {
    const { actor } = c.get("auth");
    return actor && can(actor, "security.view", {}).ok ? actor : undefined;
  };

  app.openapi(securityBaselineRoute, (c) => c.json(BASELINE, 200));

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
      .where(inArray(auditLog.action, Object.keys(EVENTS) as Action[]))
      .orderBy(desc(auditLog.realAt), desc(auditLog.id))
      .limit(RECENT);
    const locks = await db
      .select({
        id: auditLog.id,
        loginId: auditLog.actorLoginId,
        name: sql<string | null>`coalesce(${login.staffDisplayName}, ${customer.name})`,
        after: auditLog.after,
        realAt: auditLog.realAt,
      })
      .from(auditLog)
      .leftJoin(login, eq(login.id, auditLog.actorLoginId))
      .leftJoin(customer, eq(customer.id, login.customerId))
      .where(and(eq(auditLog.action, "auth.locked"), gt(auditLog.realAt, new Date(now.getTime() - LONGEST_LOCK))))
      .orderBy(desc(auditLog.realAt), desc(auditLog.id));
    const sessions = await db
      .select({
        s: session,
        name: sql<string | null>`CASE WHEN ${isAdmin} THEN ${login.staffDisplayName} ELSE ${customer.name} END`,
        role: login.staffRole,
      })
      .from(session)
      .innerJoin(login, eq(login.id, session.loginId))
      .leftJoin(customer, eq(customer.id, login.customerId))
      .where(liveSession(now))
      .orderBy(desc(session.id))
      .limit(SESSIONS);

    return c.json(
      {
        events: events.map((e) => {
          const after = (e.after ?? {}) as Record<string, unknown>;
          return {
            id: e.id,
            kind: EVENTS[e.action as Action],
            login: e.loginId ? { id: e.loginId, name: e.name } : null,
            site: pick(SESSION_SITES, after.site),
            scope: pick(LOCK_SCOPES, after.scope),
            at: mytIso(e.realAt),
          };
        }),
        lockouts: locks.flatMap((l) => {
          const after = (l.after ?? {}) as Record<string, unknown>;
          const scope = pick(LOCK_SCOPES, after.scope);
          const until = scope && l.realAt.getTime() + LOCK_MS[scope];
          if (!scope || !until || until <= now.getTime()) return [];
          return [
            {
              id: l.id,
              login: l.loginId ? { id: l.loginId, name: l.name } : null,
              site: pick(SESSION_SITES, after.site),
              scope,
              at: mytIso(l.realAt),
              until: mytIso(new Date(until)),
            },
          ];
        }),
        sessions: sessions.map(({ s, name, role }) => ({
          id: s.id,
          site: s.site,
          login: { id: s.loginId, name, role: s.site === "admin" ? role : null },
          device: s.userAgent,
          createdAt: mytIso(s.createdAt),
          lastSeenAt: mytIso(s.lastSeenAt),
          current: s.id === c.get("auth").sessionId,
        })),
        baseline: BASELINE,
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
      .select({
        loginId: session.loginId,
        site: session.site,
        branchId: login.staffBranchId,
        customerId: login.customerId,
      })
      .from(session)
      .innerJoin(login, eq(login.id, session.loginId))
      .where(and(eq(session.id, id), liveSession(now)));
    if (!found) return problem(c, 404, "not-found");
    const count = await revokeSessions(db, found.loginId, now, { site: found.site, onlyId: id });
    if (count === 0) return problem(c, 404, "not-found");

    if (id === c.get("auth").sessionId) clearSessionCookie(c);
    const club = found.site === "club";
    await audit.write(
      {
        action: "auth.sessions_revoked",
        actorLoginId: actor.id,
        branchId: club ? null : found.branchId,
        customerId: club ? found.customerId : null,
        targetType: "session",
        targetId: id,
        after: { count, reason: "revoked_by_owner", loginId: found.loginId, site: found.site },
      },
      auditCtx(c),
    );
    return c.body(null, 204);
  });
}
