import { v7 as uuid } from "uuid";
import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { SecurityView } from "@wg/contract";
import {
  authApp,
  freshIp,
  json,
  makeStaff,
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
  it("lists every active Admin session with whose it is, and revoking one ends it on its very next request", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    const cookie = await signInStaff(t, manager.email!);
    expect((await t.get("admin", "/api/admin/profile", { cookie })).status).toBe(200);

    const theirs = (await viewOf()).sessions.filter((s) => s.login.id === manager.id);
    expect(theirs).toEqual([
      expect.objectContaining({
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

  it("answers 404 for a session already over, and leaves Member sessions out", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    await signInStaff(t, manager.email!);
    const id = (await viewOf()).sessions.find((s) => s.login.id === manager.id)!.id;
    expect((await revoke(id)).status).toBe(204);
    for (const res of [await revoke(id), await revoke(uuid())]) {
      expect(res.status).toBe(404);
      expect(await problemType(res)).toBe("/problems/not-found");
    }
    const member = await signInByOtp(t, pg.db);
    const before = await t.get("club", "/api/club/auth/me", { cookie: member.cookie });
    expect(before.status).toBe(200);
    expect((await viewOf()).sessions.map((s) => s.login.id)).not.toContain(member.me.id);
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
    const member = await signInByOtp(t, pg.db);
    expect((await security(member)).status).toBe(401);
    expect((await revoke(id, member)).status).toBe(401);
    expect((await revoke(id, {})).status).toBe(401);
    expect((await viewOf()).sessions.map((s) => s.id)).toContain(id);
  });

  it("rejects invalid input against the contract", async () => {
    expect((await revoke("nope")).status).toBe(400);
    expect((await t.get("admin", "/api/admin/security?loginId=x", { cookie: owner.cookie })).status).toBe(400);
  });
});
