import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { SecurityView } from "@wg/contract";
import { auditLog } from "../src/db/schema/index.js";
import {
  authApp,
  freshIp,
  json,
  makeStaff,
  MINUTE,
  PASSWORD,
  sessionCookie,
  signInByOtp,
  signInStaff,
} from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { problemType } from "./billing.js";
import { useDb } from "./db.js";
import { makeOrg } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

type View = z.infer<typeof SecurityView>;

let branchId: string;
const owner = {} as Cookie & { id: string };
beforeAll(async () => {
  branchId = (await makeOrg(pg.db)).branch.id;
  const row = await makeStaff(pg.db, "owner", null);
  Object.assign(owner, { id: row.id, cookie: await signInStaff(t, row.email!) });
});

const security = (who: Cookie, site: "admin" | "club" | "root" = "admin") =>
  t.get(site, "/api/admin/security", { cookie: who.cookie });
const viewOf = async (who: Cookie = owner) => {
  const res = await security(who);
  expect(res.status).toBe(200);
  return json<View>(res);
};
const revoke = (id: string, who: Cookie = owner) =>
  t.post("admin", `/api/admin/sessions/${id}/revoke`, { cookie: who.cookie });

describe("sign-in security", () => {
  it("lists active sessions with whose they are, and revoking one ends it on its very next request", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    const cookie = await signInStaff(t, manager.email!);
    expect((await t.get("admin", "/api/admin/profile", { cookie })).status).toBe(200);

    const theirs = (await viewOf()).sessions.filter((s) => s.login.id === manager.id);
    expect(theirs).toEqual([
      expect.objectContaining({
        site: "admin",
        login: { id: manager.id, name: manager.staffDisplayName, role: "branch_manager" },
        current: false,
      }),
    ]);

    expect((await revoke(theirs[0]!.id)).status).toBe(204);
    expect((await t.get("admin", "/api/admin/profile", { cookie })).status).toBe(401);
    expect((await viewOf()).sessions.map((s) => s.id)).not.toContain(theirs[0]!.id);

    const audited = await t.get("admin", `/api/admin/audit?action=auth.sessions_revoked&actorId=${owner.id}`, {
      cookie: owner.cookie,
    });
    expect((await json<{ entries: unknown[] }>(audited)).entries).toEqual([
      expect.objectContaining({
        actor: { id: owner.id, name: expect.any(String) },
        branch: expect.objectContaining({ id: branchId }),
        target: { type: "session", id: theirs[0]!.id },
        after: { count: 1, reason: "revoked_by_owner", loginId: manager.id, site: "admin" },
      }),
    ]);
  });

  it("shows recent sign-ins, failures and lockouts, newest first", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    await signInStaff(t, desk.email!);
    t.advance(1000);
    const ip = freshIp();
    for (let i = 0; i < 5; i++) {
      const res = await t.post("admin", "/api/admin/auth/sign-in", {
        body: { identifier: desk.email, password: "cccccccccccc" },
        ip,
      });
      expect(res.status).toBe(401);
    }

    const events = (await viewOf()).events.filter((e) => e.login?.id === desk.id);
    expect(events.map((e) => [e.kind, e.site, e.scope])).toEqual([
      ["locked", "admin", "identifier"],
      ...Array.from({ length: 5 }, () => ["sign_in_failed", "admin", null]),
      ["sign_in", "admin", null],
    ]);
    expect(events[0]).toMatchObject({ login: { id: desk.id, name: desk.staffDisplayName }, at: expect.any(String) });
    // the real time, never the Demo Clock
    expect(Date.parse(events[0]!.at)).toBe(t.now().getTime());
  });

  it("lets the Owner end their own session, which signs them out", async () => {
    const me = await makeStaff(pg.db, "owner", null);
    const res = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: me.email, password: PASSWORD },
      ip: freshIp(),
    });
    const mine = { cookie: sessionCookie(res)! };
    const current = (await viewOf(mine)).sessions.find((s) => s.current)!;
    expect(current.login.id).toBe(me.id);
    const ended = await revoke(current.id, mine);
    expect(ended.status).toBe(204);
    expect(ended.headers.get("set-cookie")).toMatch(/__Host-wg_session=;/);
    expect((await security(mine)).status).toBe(401);
  });

  it("answers 404 for a session already over", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    await signInStaff(t, manager.email!);
    const id = (await viewOf()).sessions.find((s) => s.login.id === manager.id)!.id;
    expect((await revoke(id)).status).toBe(204);
    for (const res of [await revoke(id), await revoke(uuid())]) {
      expect(res.status).toBe(404);
      expect(await problemType(res)).toBe("/problems/not-found");
    }
  });

  it("lists a Customer's Member App session too, and revoking it signs them out of the Member App", async () => {
    const customer = await signInByOtp(t, pg.db);
    expect((await t.get("club", "/api/club/auth/me", { cookie: customer.cookie })).status).toBe(200);
    const theirs = (await viewOf()).sessions.filter((s) => s.login.id === customer.me.id);
    expect(theirs).toEqual([
      expect.objectContaining({ site: "club", login: { id: customer.me.id, name: expect.any(String), role: null } }),
    ]);

    expect((await revoke(theirs[0]!.id)).status).toBe(204);
    expect((await t.get("club", "/api/club/auth/me", { cookie: customer.cookie })).status).toBe(401);
    const audited = await t.get("admin", "/api/admin/audit?action=auth.sessions_revoked", { cookie: owner.cookie });
    expect((await json<{ entries: { target: unknown; after: unknown }[] }>(audited)).entries).toContainEqual(
      expect.objectContaining({
        target: { type: "session", id: theirs[0]!.id },
        after: { count: 1, reason: "revoked_by_owner", loginId: customer.me.id, site: "club" },
      }),
    );
  });

  it("lists the lockouts still in force, however many sign-ins came after, until each unlocks", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const ip = freshIp();
    for (let i = 0; i < 5; i++) {
      await t.post("admin", "/api/admin/auth/sign-in", {
        body: { identifier: desk.email, password: "dddddddddddd" },
        ip,
      });
    }
    const lockedAt = t.now().getTime();
    // more than a page of newer sign-ins doesn't push it out
    t.advance(5 * MINUTE);
    const later = t.now();
    await pg.db
      .insert(auditLog)
      .values(
        Array.from({ length: 60 }, () => ({
          action: "auth.sign_in",
          after: { site: "admin" },
          realAt: later,
          demoAt: later,
        })),
      );

    const view = await viewOf();
    expect(view.events.some((e) => e.kind === "locked" && e.login?.id === desk.id)).toBe(false);
    const theirs = view.lockouts.filter((l) => l.login?.id === desk.id);
    expect(theirs).toEqual([
      {
        id: expect.any(Number),
        login: { id: desk.id, name: desk.staffDisplayName },
        site: "admin",
        scope: "identifier",
        at: expect.any(String),
        until: expect.any(String),
      },
    ]);
    expect(Date.parse(theirs[0]!.at)).toBe(lockedAt);
    expect(Date.parse(theirs[0]!.until)).toBe(lockedAt + 15 * MINUTE);

    t.advance(10 * MINUTE + 1000);
    expect((await viewOf()).lockouts.filter((l) => l.login?.id === desk.id)).toEqual([]);
  });

  it("lists the sign-in security baseline the server enforces", async () => {
    expect((await viewOf()).baseline).toEqual({
      passwordMinLength: 10,
      signInLockout: { attempts: 5, addressAttempts: 20, minutes: 15 },
      otp: { digits: 6, expiryMinutes: 5, attempts: 3 },
      sessions: { clubDays: 30, adminHours: 12, adminIdleMinutes: 30 },
      reauth: {
        minutes: 5,
        adjustmentsOver: 500,
        actions: [
          "adjustments_over_limit",
          "staff_role_change",
          "refund_approval",
          "customer_merge",
          "terms_and_prices",
          "manager_pin",
        ],
      },
    });
  });

  it("gives the same baseline to anyone, for the How it's built page", async () => {
    const res = await t.get("root", "/api/public/security-baseline");
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual((await viewOf()).baseline);
  });
});

describe("refusals", () => {
  it("is the Owner's alone", async () => {
    const target = await makeStaff(pg.db, "detailer", branchId);
    const targetCookie = await signInStaff(t, target.email!);
    const id = (await viewOf()).sessions.find((s) => s.login.id === target.id)!.id;
    for (const role of ["branch_manager", "front_desk", "detailer", "sales"] as const) {
      const row = await makeStaff(pg.db, role, role === "sales" ? null : branchId);
      const who = { cookie: await signInStaff(t, row.email!) };
      for (const res of [await security(who), await revoke(id, who)]) {
        expect(res.status, role).toBe(403);
        expect(await problemType(res)).toBe("/problems/forbidden");
      }
    }
    expect((await t.get("admin", "/api/admin/profile", { cookie: targetCookie })).status).toBe(200);
  });

  it("is only on the admin site, with an admin session", async () => {
    const id = (await viewOf()).sessions[0]!.id;
    for (const site of ["club", "root"] as const) {
      expect((await security(owner, site)).status).toBe(403);
      const res = await t.post(site, `/api/admin/sessions/${id}/revoke`, { cookie: owner.cookie });
      expect(res.status).toBe(403);
    }
    const customer = await signInByOtp(t, pg.db);
    expect((await security(customer)).status).toBe(401);
    expect((await revoke(id, customer)).status).toBe(401);
    expect((await revoke(id, {})).status).toBe(401);
    expect((await viewOf()).sessions.map((s) => s.id)).toContain(id);
  });

  it("rejects invalid input against the contract", async () => {
    expect((await revoke("nope")).status).toBe(400);
    expect((await t.get("admin", "/api/admin/security?loginId=x", { cookie: owner.cookie })).status).toBe(400);
  });
});
