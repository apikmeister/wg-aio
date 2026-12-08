import { desc, eq } from "drizzle-orm";
import { expect } from "vitest";
import type { z } from "zod";
import type { ClubPoints, ClubTier, DevInboxPage, Me } from "@wg/contract";
import { createApp } from "../src/app.js";
import type { Deps } from "../src/app.js";
import { createAuditWriter } from "../src/audit.js";
import { hashPassword } from "../src/auth/password.js";
import { createClock } from "../src/clock.js";
import type { Config } from "../src/config.js";
import type { Db } from "../src/db/client.js";
import * as s from "../src/db/schema/index.js";
import { createOutbox } from "../src/messages/outbox.js";
import { fakePhone } from "./fixtures.js";
import { config, deps, headers, SCHEDULER_KEY } from "./support.js";

type Site = "root" | "club" | "admin";
type Pg = { db: Db };

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

let ipCount = 0;
// a fresh client IP per test keeps the per-IP limits from leaking between tests
export const freshIp = () => `198.51.${100 + Math.floor(++ipCount / 250)}.${(ipCount % 250) + 1}`;

// built on first use, once useDb has started the database; Demo Mode is on only if the overrides say so
export function authApp(pg: Pg, overrides: Partial<Config> = {}, extraDeps: (d: Deps) => Partial<Deps> = () => ({})) {
  let now = new Date("2026-12-12T00:00:00Z");
  let built: ReturnType<typeof build> | undefined;
  const build = () => {
    const clock = createClock({ db: pg.db, demoMode: true, realNow: () => now });
    const base: Deps = {
      ...deps,
      db: pg.db,
      clock,
      audit: createAuditWriter({ db: pg.db, clock, ipSalt: config.ipHashSalt }),
      outbox: createOutbox({ db: pg.db, clock }),
    };
    const appDeps = { ...base, ...extraDeps(base) };
    return { app: createApp({ ...config, ...overrides }, appDeps), deps: appDeps };
  };
  const app = () => (built ??= build()).app;

  const call = (
    method: string,
    site: Site,
    path: string,
    opts: { body?: unknown; cookie?: string | undefined; ip?: string; headers?: Record<string, string> } = {},
  ) =>
    app().request(path, {
      method,
      headers: {
        ...headers(site),
        origin: config.origins[site],
        "x-requested-with": "wg-web",
        "x-wg-client-ip": opts.ip ?? "203.0.113.7",
        ...(opts.body === undefined ? {} : { "content-type": "application/json" }),
        ...(opts.cookie ? { cookie: opts.cookie } : {}),
        ...opts.headers,
      },
      ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
    });

  return {
    deps: () => (built ??= build()).deps,
    now: () => now,
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
    post: (site: Site, path: string, opts?: Parameters<typeof call>[3]) => call("POST", site, path, opts),
    put: (site: Site, path: string, opts?: Parameters<typeof call>[3]) => call("PUT", site, path, opts),
    patch: (site: Site, path: string, opts?: Parameters<typeof call>[3]) => call("PATCH", site, path, opts),
    get: (site: Site, path: string, opts?: Parameters<typeof call>[3]) => call("GET", site, path, opts),
  };
}

export type AuthApp = ReturnType<typeof authApp>;

export const meOf = async (res: Response) => (await res.json()) as z.infer<typeof Me>;

export function sessionCookie(res: Response) {
  const header = res.headers.get("set-cookie") ?? "";
  const m = /__Host-wg_session=([^;]*)/.exec(header);
  return m?.[1] ? `__Host-wg_session=${m[1]}` : undefined;
}

export async function inbox(db: Db, toAddress: string) {
  return db
    .select()
    .from(s.devInboxMessage)
    .where(eq(s.devInboxMessage.toAddress, toAddress))
    .orderBy(desc(s.devInboxMessage.createdAt), desc(s.devInboxMessage.id));
}

export async function latestCode(db: Db, phone: string) {
  const [msg] = await inbox(db, phone);
  const code = msg && /\b(\d{6})\b/.exec(msg.body)?.[1];
  if (!code) throw new Error("no code in the Dev Inbox");
  return code;
}

export async function signInByOtp(t: AuthApp, db: Db, phone = fakePhone(), ip = freshIp()) {
  await t.post("club", "/api/club/auth/otp", { body: { phone }, ip });
  const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code: await latestCode(db, phone) }, ip });
  if (res.status !== 200) throw new Error(`verify failed: ${res.status}`);
  return { phone, cookie: sessionCookie(res)!, me: await meOf(res) };
}

export const PASSWORD = "staff password one";
const passwordHash = hashPassword(PASSWORD);

let staffCount = 0;
export async function makeStaff(
  db: Db,
  role: (typeof s.login.$inferInsert)["staffRole"],
  branchId: string | null,
  over: Partial<typeof s.login.$inferInsert> = {},
) {
  const i = ++staffCount;
  const [row] = await db
    .insert(s.login)
    .values({
      phone: fakePhone(5000 + i),
      email: `staff${i}@example.test`,
      passwordHash: await passwordHash,
      staffRole: role,
      staffBranchId: branchId,
      staffDisplayName: `Staff ${i}`,
      staffActive: true,
      uiLanguage: "en",
      ...over,
    })
    .returning();
  return row!;
}

export async function signInStaff(t: AuthApp, identifier: string, ip = freshIp()) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", { body: { identifier, password: PASSWORD }, ip });
  if (res.status !== 200) throw new Error(`sign-in failed: ${res.status}`);
  return sessionCookie(res)!;
}

export const json = async <T = Record<string, unknown>>(res: Response) => (await res.json()) as T;
export type Cookie = { cookie?: string | undefined };
export type Points = z.infer<typeof ClubPoints>;
export type TierView = z.infer<typeof ClubTier>;
type InboxMessage = z.infer<typeof DevInboxPage>["messages"][number];

// "2026-12-19 08:00" in MYT, as an ISO string
export const myt = (local: string) => new Date(`${local.replace(" ", "T")}:00+08:00`).toISOString();

// the scheduler, the Demo Clock, the Dev Inbox and a Customer's Points and Tier, as a test sees them
export function overHttp(t: AuthApp) {
  const read = async <T>(site: Site, path: string, who: Cookie = {}) => {
    const res = await t.get(site, path, { cookie: who.cookie });
    expect(res.status, path).toBe(200);
    return json<T>(res);
  };
  const inbox = async (customerId: string) =>
    (await read<{ messages: InboxMessage[] }>("root", `/api/demo/dev-inbox?customerId=${customerId}`)).messages;
  return {
    runDue: () => t.post("root", "/api/internal/run-due", { headers: { authorization: `Bearer ${SCHEDULER_KEY}` } }),
    // moving the Demo Clock runs whatever has come due
    clockTo: async (local: string) => {
      const res = await t.post("admin", "/api/demo/clock", { body: { setTo: myt(local) } });
      expect(res.status, local).toBe(200);
    },
    // newest first
    inbox,
    // oldest first, of one kind
    sent: async (customerId: string, event: string) =>
      (await inbox(customerId)).filter((m) => m.event === event).reverse(),
    pointsOf: (who: Cookie) => read<Points>("club", "/api/club/points", who),
    tierOf: (who: Cookie) => read<TierView>("club", "/api/club/tier", who),
  };
}
