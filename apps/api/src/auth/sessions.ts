import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { and, desc, eq, gt, isNull, ne, or } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { login, session } from "../db/schema/index.js";
import { DAY, HOUR, MINUTE } from "../time.js";
import type { LoginRow } from "./logins.js";
import type { Login as Actor, Role } from "./permissions.js";
import { newToken, sha256 } from "./tokens.js";

export const SESSION_COOKIE = "__Host-wg_session";

export type SessionSite = "club" | "admin";
// club rolls on every use; admin has a hard cap plus an idle limit
export const LIFETIME = { club: 30 * DAY, admin: 12 * HOUR } as const;
export const ADMIN_IDLE = 30 * MINUTE;
export const REAUTH_WINDOW = 5 * MINUTE;

const ROLES: Record<NonNullable<LoginRow["staffRole"]>, Role> = {
  owner: "owner",
  branch_manager: "branchManager",
  front_desk: "frontDesk",
  detailer: "detailer",
  sales: "sales",
};

export const toRole = (staffRole: NonNullable<LoginRow["staffRole"]>) => ROLES[staffRole];

export type Auth = {
  sessionId: string;
  site: SessionSite;
  login: LoginRow;
  reauthAt: Date | null;
  // for can(); always null on club, where nobody acts as Staff
  actor: Actor | null;
};

export function actorFor(row: LoginRow): Actor | null {
  if (!row.staffRole || !row.staffActive || row.disabledAt) return null;
  return { id: row.id, role: ROLES[row.staffRole], branchId: row.staffBranchId, customerId: row.customerId };
}

export const memberFor = (row: LoginRow): Actor | null =>
  row.customerId && !row.disabledAt
    ? { id: row.id, role: "customer", branchId: null, customerId: row.customerId }
    : null;

export function mayUseSite(row: LoginRow, site: SessionSite) {
  if (row.disabledAt) return false;
  return site === "club" ? row.customerId !== null : actorFor(row) !== null;
}

export async function createSession(
  db: Db,
  opts: { loginId: string; site: SessionSite; now: Date; ipHash: string | null; userAgent: string | null },
) {
  const token = newToken();
  await db.insert(session).values({
    tokenHash: sha256(token),
    loginId: opts.loginId,
    site: opts.site,
    lastSeenAt: opts.now,
    expiresAt: new Date(opts.now.getTime() + LIFETIME[opts.site]),
    ipHash: opts.ipHash,
    userAgent: opts.userAgent?.slice(0, 300) ?? null,
  });
  return token;
}

export async function findSession(db: Db, token: string, site: SessionSite, now: Date): Promise<Auth | undefined> {
  const [row] = await db
    .select({ s: session, l: login })
    .from(session)
    .innerJoin(login, eq(login.id, session.loginId))
    .where(and(eq(session.tokenHash, sha256(token)), eq(session.site, site), isNull(session.revokedAt)))
    .limit(1);
  if (!row || row.s.expiresAt <= now || !mayUseSite(row.l, site)) return undefined;
  if (site === "admin" && now.getTime() - row.s.lastSeenAt.getTime() >= ADMIN_IDLE) return undefined;

  // one write a minute is enough to track idle time
  if (now.getTime() - row.s.lastSeenAt.getTime() >= MINUTE) {
    await db
      .update(session)
      .set({ lastSeenAt: now, ...(site === "club" ? { expiresAt: new Date(now.getTime() + LIFETIME.club) } : {}) })
      .where(eq(session.id, row.s.id));
  }
  return {
    sessionId: row.s.id,
    site,
    login: row.l,
    reauthAt: row.s.reauthAt,
    actor: site === "admin" ? actorFor(row.l) : null,
  };
}

export async function revokeSessions(
  db: Pick<Db, "update">,
  loginId: string,
  now: Date,
  opts: { site?: SessionSite; onlyId?: string; exceptId?: string } = {},
) {
  const rows = await db
    .update(session)
    .set({ revokedAt: now })
    .where(
      and(
        eq(session.loginId, loginId),
        isNull(session.revokedAt),
        opts.site ? eq(session.site, opts.site) : undefined,
        opts.onlyId ? eq(session.id, opts.onlyId) : undefined,
        opts.exceptId ? ne(session.id, opts.exceptId) : undefined,
      ),
    )
    .returning({ id: session.id });
  return rows.length;
}

// expired sessions, and idle admin ones, are already over
export const liveSession = (now: Date) =>
  and(
    isNull(session.revokedAt),
    gt(session.expiresAt, now),
    or(eq(session.site, "club"), gt(session.lastSeenAt, new Date(now.getTime() - ADMIN_IDLE))),
  );

export const liveAdminSession = (now: Date) => and(eq(session.site, "admin"), liveSession(now));

// what a session list shows, newest first by id (v7, made in order), not by the database clock
export async function activeAdminSessions(db: Pick<Db, "select">, loginId: string, now: Date) {
  return db
    .select({
      id: session.id,
      userAgent: session.userAgent,
      createdAt: session.createdAt,
      lastSeenAt: session.lastSeenAt,
    })
    .from(session)
    .where(and(eq(session.loginId, loginId), liveAdminSession(now)))
    .orderBy(desc(session.id));
}

export async function markReauth(db: Db, sessionId: string, now: Date) {
  await db.update(session).set({ reauthAt: now }).where(eq(session.id, sessionId));
}

export const recentlyReauthed = (reauthAt: Date | null, now: Date) =>
  !!reauthAt && now.getTime() - reauthAt.getTime() <= REAUTH_WINDOW;

export function setSessionCookie(c: Context, token: string, site: SessionSite) {
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    maxAge: LIFETIME[site] / 1000,
  });
}

export const readSessionCookie = (c: Context) => getCookie(c, SESSION_COOKIE);
export const clearSessionCookie = (c: Context) => deleteCookie(c, SESSION_COOKIE, { path: "/", secure: true });
