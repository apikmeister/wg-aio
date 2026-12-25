import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import * as s from "../src/db/schema/index.js";
import { mytIso } from "../src/time.js";
import {
  authApp,
  DAY,
  freshIp,
  makeStaff,
  MINUTE,
  meOf,
  PASSWORD,
  sessionCookie,
  signInByOtp,
} from "./auth-support.js";
import { useDb } from "./db.js";
import { makeOrg } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

type Profile = {
  me: { id: string; uiLanguage: string; theme: string };
  managerPin: { set: boolean } | null;
  sessions: { id: string; device: string | null; createdAt: string; lastSeenAt: string; current: boolean }[];
};

const NEW_PASSWORD = "bbbbbbbbbbbb";
const WRONG_PASSWORD = "cccccccccccc";

let branchId: string;
beforeAll(async () => {
  branchId = (await makeOrg(pg.db)).branch.id;
});

// the device is whatever user agent the browser sent at sign-in
async function signIn(identifier: string, device = "Phone browser") {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier, password: PASSWORD },
    ip: freshIp(),
    headers: { "user-agent": device },
  });
  expect(res.status).toBe(200);
  return sessionCookie(res)!;
}

const profile = (cookie: string | undefined, site: "admin" | "club" = "admin") =>
  t.get(site, "/api/admin/profile", { cookie });
const profileOf = async (cookie: string) => {
  const res = await profile(cookie);
  expect(res.status).toBe(200);
  return (await res.json()) as Profile;
};
const revoke = (cookie: string | undefined, id: string, site: "admin" | "club" = "admin") =>
  t.post(site, `/api/admin/profile/sessions/${id}/revoke`, { cookie });
const changePassword = (cookie: string | undefined, body: unknown, site: "admin" | "club" = "admin") =>
  t.put(site, "/api/admin/profile/password", { cookie, body });
const savePreferences = (cookie: string | undefined, body: unknown, site: "admin" | "club" = "admin") =>
  t.put(site, "/api/admin/profile/preferences", { cookie, body });
const me = (cookie: string) => t.get("admin", "/api/admin/auth/me", { cookie });
const problemType = async (res: Response) => ((await res.json()) as { type: string }).type;

const auditRows = async (action: string, loginId: string) =>
  (
    await pg.owner.query(
      `SELECT actor_login_id, branch_id, target_type, target_id, before, after FROM audit_log
        WHERE action = $1 AND actor_login_id = $2 ORDER BY real_at, id`,
      [action, loginId],
    )
  ).rows;

// a Staff member who is also a Member, signed in on both sites
async function staffAndMember() {
  const member = await signInByOtp(t, pg.db);
  await pg.owner.query(
    `UPDATE login SET staff_role = 'front_desk', staff_branch_id = $1, staff_active = true, password_hash = $2
      WHERE id = $3`,
    [branchId, await hashPassword(PASSWORD), member.me.id],
  );
  return { id: member.me.id, phone: member.phone, club: member.cookie };
}

describe("GET /api/admin/profile", () => {
  it("shows the Staff member's own active Admin sessions, newest first, with this one marked", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const laptop = await signIn(desk.email!, "Laptop browser");
    t.advance(MINUTE);
    const phone = await signIn(desk.email!, "Phone browser");
    t.advance(MINUTE);
    const ended = await signIn(desk.email!, "Old tablet");
    await t.post("admin", "/api/admin/auth/sign-out", { cookie: ended });
    const someoneElse = await makeStaff(pg.db, "front_desk", branchId);
    await signIn(someoneElse.email!, "Their browser");

    const shown = await profileOf(phone);
    expect(shown.me).toMatchObject({ id: desk.id, uiLanguage: "en", theme: "light" });
    expect(shown.managerPin).toBeNull();
    expect(shown.sessions).toEqual([
      {
        id: expect.any(String),
        device: "Phone browser",
        createdAt: expect.stringMatching(/\+08:00$/),
        lastSeenAt: expect.stringMatching(/\+08:00$/),
        current: true,
      },
      expect.objectContaining({ device: "Laptop browser", current: false }),
    ]);
    expect((await profileOf(laptop)).sessions.map((s) => s.current)).toEqual([false, true]);
  });

  it("shows session times on the Demo Clock, like every other time on the page", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const clockOffsetMs = -13 * DAY;
    await pg.db
      .insert(s.demoState)
      .values({ id: 1, clockOffsetMs })
      .onConflictDoUpdate({ target: s.demoState.id, set: { clockOffsetMs } });
    try {
      const cookie = await signIn(desk.email!);
      const [session] = (await profileOf(cookie)).sessions;
      expect(session!.lastSeenAt).toBe(mytIso(new Date(t.now().getTime() + clockOffsetMs)));
    } finally {
      await pg.db.update(s.demoState).set({ clockOffsetMs: 0 });
    }
  });

  it("leaves out sessions that have gone idle, and the Login's club sessions", async () => {
    const both = await staffAndMember();
    const stale = await signIn(both.phone, "Stale browser");
    t.advance(31 * MINUTE);
    const fresh = await signIn(both.phone, "Fresh browser");
    const { sessions } = await profileOf(fresh);
    expect(sessions.map((s) => s.device)).toEqual(["Fresh browser"]);
    expect((await me(stale)).status).toBe(401);
  });

  it("says whether a Manager PIN is set, for the roles that hold one", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    const cookie = await signIn(manager.email!);
    expect((await profileOf(cookie)).managerPin).toEqual({ set: false });
    await t.post("admin", "/api/admin/auth/reauth", { cookie, body: { password: PASSWORD } });
    expect((await t.put("admin", "/api/admin/profile/pin", { cookie, body: { pin: "123123" } })).status).toBe(204);
    expect((await profileOf(cookie)).managerPin).toEqual({ set: true });
    const owner = await makeStaff(pg.db, "owner", null);
    expect((await profileOf(await signIn(owner.email!))).managerPin).toEqual({ set: false });
  });

  it("never sends a password, PIN or token hash", async () => {
    const owner = await makeStaff(pg.db, "owner", null, { pinHash: await hashPassword("123123") });
    const res = await profile(await signIn(owner.email!));
    const body = await res.text();
    expect(body).toContain(owner.id);
    expect(body).not.toMatch(/argon2|hash|token/i);
  });

  it("is refused with no session, a club session, on the club site, and with unknown fields", async () => {
    const both = await staffAndMember();
    const admin = await signIn(both.phone);
    expect((await profile(undefined)).status).toBe(401);
    expect((await profile(both.club)).status).toBe(401);
    expect((await profile(admin, "club")).status).toBe(403);
    expect((await t.get("admin", "/api/admin/profile?loginId=x", { cookie: admin })).status).toBe(400);
  });
});

describe("POST /api/admin/profile/sessions/{id}/revoke", () => {
  it("ends one other session of the Staff member's own, and audits it", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const laptop = await signIn(desk.email!, "Laptop browser");
    const phone = await signIn(desk.email!, "Phone browser");
    const laptopId = (await profileOf(laptop)).sessions.find((s) => s.current)!.id;

    expect((await revoke(phone, laptopId)).status).toBe(204);
    expect((await me(laptop)).status).toBe(401);
    expect((await me(phone)).status).toBe(200);
    expect((await profileOf(phone)).sessions.map((s) => s.device)).toEqual(["Phone browser"]);
    expect(await auditRows("auth.sessions_revoked", desk.id)).toEqual([
      {
        actor_login_id: desk.id,
        branch_id: branchId,
        target_type: "session",
        target_id: laptopId,
        before: null,
        after: { count: 1, reason: "one_session" },
      },
    ]);
  });

  it("signs out when the session is the current one", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const cookie = await signIn(desk.email!);
    const id = (await profileOf(cookie)).sessions[0]!.id;
    const res = await revoke(cookie, id);
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-wg_session=;.*Max-Age=0/);
    expect((await me(cookie)).status).toBe(401);
  });

  it("can't end another Login's session, or one already ended, and says no more than not found", async () => {
    const a = await makeStaff(pg.db, "owner", null);
    const b = await makeStaff(pg.db, "front_desk", branchId);
    const aCookie = await signIn(a.email!);
    const bCookie = await signIn(b.email!);
    const bId = (await profileOf(bCookie)).sessions[0]!.id;
    const res = await revoke(aCookie, bId);
    expect(res.status).toBe(404);
    expect(await problemType(res)).toBe("/problems/not-found");
    expect((await me(bCookie)).status).toBe(200);

    const old = await signIn(a.email!);
    const oldId = (await profileOf(old)).sessions.find((s) => s.current)!.id;
    await t.post("admin", "/api/admin/auth/sign-out", { cookie: old });
    expect((await revoke(aCookie, oldId)).status).toBe(404);
    expect(await auditRows("auth.sessions_revoked", a.id)).toEqual([]);
  });

  it("says not found for a session that has gone idle", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const stale = await signIn(desk.email!, "Stale browser");
    const staleId = (await profileOf(stale)).sessions[0]!.id;
    t.advance(31 * MINUTE);
    const fresh = await signIn(desk.email!, "Fresh browser");
    expect((await revoke(fresh, staleId)).status).toBe(404);
    expect(await auditRows("auth.sessions_revoked", desk.id)).toEqual([]);
  });

  it("can't reach the Login's club sessions", async () => {
    const both = await staffAndMember();
    const admin = await signIn(both.phone);
    const { rows } = await pg.owner.query("SELECT id FROM session WHERE login_id = $1 AND site = 'club'", [both.id]);
    expect((await revoke(admin, rows[0].id)).status).toBe(404);
    expect((await t.get("club", "/api/club/auth/me", { cookie: both.club })).status).toBe(200);
  });

  it("is refused with no session, a club session, on the club site, and with a bad id", async () => {
    const both = await staffAndMember();
    const admin = await signIn(both.phone);
    const id = (await profileOf(admin)).sessions[0]!.id;
    expect((await revoke(undefined, id)).status).toBe(401);
    expect((await revoke(both.club, id)).status).toBe(401);
    expect((await revoke(admin, id, "club")).status).toBe(403);
    expect((await revoke(admin, "not-a-uuid")).status).toBe(400);
    expect((await me(admin)).status).toBe(200);
  });
});

describe("every Staff role's own Profile", () => {
  for (const role of ["detailer", "sales"] as const) {
    it(`lets a ${role} read their Profile, end a session, save preferences and change their password`, async () => {
      const row = await makeStaff(pg.db, role, role === "detailer" ? branchId : null);
      const other = await signIn(row.email!, "Other browser");
      const here = await signIn(row.email!, "This browser");

      const shown = await profileOf(here);
      expect(shown.managerPin).toBeNull();
      expect(shown.sessions.map((s) => s.device)).toEqual(["This browser", "Other browser"]);

      expect((await revoke(here, shown.sessions[1]!.id)).status).toBe(204);
      expect((await me(other)).status).toBe(401);
      expect((await savePreferences(here, { theme: "dark" })).status).toBe(200);
      const res = await changePassword(here, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      expect(res.status).toBe(204);
      expect((await me(here)).status).toBe(200);

      const branch = role === "detailer" ? branchId : null;
      for (const action of ["auth.sessions_revoked", "profile.update", "auth.password_changed"]) {
        expect(await auditRows(action, row.id), action).toEqual([expect.objectContaining({ branch_id: branch })]);
      }
    });
  }
});

describe("POST /api/admin/auth/sign-out-everywhere", () => {
  it("ends every session of the Login and audits how many", async () => {
    const both = await staffAndMember();
    const a = await signIn(both.phone);
    const b = await signIn(both.phone);
    expect((await t.post("admin", "/api/admin/auth/sign-out-everywhere", { cookie: a })).status).toBe(204);
    for (const cookie of [a, b]) expect((await profile(cookie)).status).toBe(401);
    expect((await t.get("club", "/api/club/auth/me", { cookie: both.club })).status).toBe(401);
    expect(await auditRows("auth.sessions_revoked", both.id)).toEqual([
      expect.objectContaining({ branch_id: branchId, after: { count: 3, reason: "sign_out_everywhere" } }),
    ]);
  });
});

describe("PUT /api/admin/profile/password", () => {
  it("changes the password and ends every other session, on both sites, keeping this one", async () => {
    const both = await staffAndMember();
    const other = await signIn(both.phone);
    const here = await signIn(both.phone);
    const res = await changePassword(here, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(204);

    expect((await me(here)).status).toBe(200);
    expect((await me(other)).status).toBe(401);
    expect((await t.get("club", "/api/club/auth/me", { cookie: both.club })).status).toBe(401);

    const signInWith = (password: string) =>
      t.post("admin", "/api/admin/auth/sign-in", { body: { identifier: both.phone, password }, ip: "192.0.2.10" });
    expect((await signInWith(PASSWORD)).status).toBe(401);
    expect((await signInWith(NEW_PASSWORD)).status).toBe(200);
  });

  it("audits the change without the password", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    await signIn(desk.email!);
    const here = await signIn(desk.email!);
    await changePassword(here, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    const rows = await auditRows("auth.password_changed", desk.id);
    expect(rows).toEqual([expect.objectContaining({ branch_id: branchId, after: { sessionsRevoked: 1 } })]);
    expect(JSON.stringify(rows)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(rows)).not.toContain(PASSWORD);
  });

  it("refuses a wrong current password, changes nothing, and locks after 5", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const other = await signIn(desk.email!);
    const here = await signIn(desk.email!);
    for (let i = 0; i < 5; i++) {
      const res = await changePassword(here, { currentPassword: WRONG_PASSWORD, newPassword: NEW_PASSWORD });
      expect(res.status).toBe(403);
      expect(await problemType(res)).toBe("/problems/wrong-password");
    }
    const locked = await changePassword(here, { currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(locked.status).toBe(429);
    expect((await me(other)).status).toBe(200);
    expect(await auditRows("auth.password_changed", desk.id)).toEqual([]);
    const failed = await auditRows("auth.password_change_failed", desk.id);
    expect(failed).toHaveLength(5);
    expect(failed.every((r) => r.branch_id === branchId)).toBe(true);
    expect(await auditRows("auth.locked", desk.id)).toEqual([
      expect.objectContaining({ branch_id: branchId, after: { site: "admin", scope: "password" } }),
    ]);
    const { rows } = await pg.owner.query("SELECT password_hash FROM login WHERE id = $1", [desk.id]);
    expect(rows[0].password_hash).toBe(desk.passwordHash);
  });

  it("shares its lock with password re-entry, which also records the lock", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const here = await signIn(desk.email!);
    const reauth = (password: string) =>
      t.post("admin", "/api/admin/auth/reauth", { cookie: here, body: { password } });
    for (let i = 0; i < 4; i++) expect((await reauth(WRONG_PASSWORD)).status).toBe(401);
    const res = await changePassword(here, { currentPassword: WRONG_PASSWORD, newPassword: NEW_PASSWORD });
    expect(res.status).toBe(403);
    expect((await reauth(PASSWORD)).status).toBe(429);
    expect(await auditRows("auth.reauth_failed", desk.id)).toHaveLength(4);
    expect(await auditRows("auth.locked", desk.id)).toHaveLength(1);

    const other = await makeStaff(pg.db, "front_desk", branchId);
    const there = await signIn(other.email!);
    for (let i = 0; i < 5; i++) {
      await t.post("admin", "/api/admin/auth/reauth", { cookie: there, body: { password: WRONG_PASSWORD } });
    }
    expect(await auditRows("auth.locked", other.id)).toEqual([
      expect.objectContaining({ branch_id: branchId, after: { site: "admin", scope: "password" } }),
    ]);
  });

  it("refuses a weak new password and says why", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const here = await signIn(desk.email!);
    for (const [newPassword, why] of [
      ["bbbb", "too-short"],
      ["password123", "common"],
    ]) {
      const res = await changePassword(here, { currentPassword: PASSWORD, newPassword });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        type: "/problems/weak-password",
        errors: [{ path: "newPassword", message: why }],
      });
    }
  });

  it("rejects missing and unknown fields, and asks for a missing current password", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const here = await signIn(desk.email!);
    const missing = await changePassword(here, { newPassword: NEW_PASSWORD });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ type: "/problems/current-password-required" });
    for (const body of [
      {},
      { currentPassword: PASSWORD },
      { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, loginId: desk.id },
      { currentPassword: PASSWORD, newPassword: "x".repeat(257) },
    ]) {
      expect((await changePassword(here, body)).status, JSON.stringify(body)).toBe(400);
    }
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const both = await staffAndMember();
    const admin = await signIn(both.phone);
    const body = { currentPassword: PASSWORD, newPassword: NEW_PASSWORD };
    expect((await changePassword(undefined, body)).status).toBe(401);
    expect((await changePassword(both.club, body)).status).toBe(401);
    expect((await changePassword(admin, body, "club")).status).toBe(403);
    expect((await me(admin)).status).toBe(200);
  });
});

describe("PUT /api/admin/profile/preferences", () => {
  it("saves the theme and language to the Staff member's Login, and audits what changed", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", branchId);
    const cookie = await signIn(manager.email!);
    const res = await savePreferences(cookie, { uiLanguage: "ms", theme: "dark" });
    expect(res.status).toBe(200);
    expect(await meOf(res)).toMatchObject({ id: manager.id, site: "admin", uiLanguage: "ms", theme: "dark" });
    expect(await meOf(await me(cookie))).toMatchObject({ uiLanguage: "ms", theme: "dark" });
    expect(await auditRows("profile.update", manager.id)).toEqual([
      {
        actor_login_id: manager.id,
        branch_id: branchId,
        target_type: "login",
        target_id: manager.id,
        before: { uiLanguage: "en", theme: "light" },
        after: { uiLanguage: "ms", theme: "dark" },
      },
    ]);
  });

  it("audits nothing when nothing changes", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const res = await savePreferences(await signIn(desk.email!), { uiLanguage: "en" });
    expect(res.status).toBe(200);
    expect(await auditRows("profile.update", desk.id)).toEqual([]);
  });

  it("rejects an empty body, unknown values and unknown fields", async () => {
    const desk = await makeStaff(pg.db, "front_desk", branchId);
    const other = await makeStaff(pg.db, "front_desk", branchId);
    const cookie = await signIn(desk.email!);
    for (const body of [{}, { uiLanguage: "fr" }, { theme: "sepia" }, { theme: "dark", loginId: other.id }]) {
      expect((await savePreferences(cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    const { rows } = await pg.owner.query("SELECT theme FROM login WHERE id = ANY($1)", [[desk.id, other.id]]);
    expect(rows).toEqual([{ theme: "light" }, { theme: "light" }]);
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const both = await staffAndMember();
    const admin = await signIn(both.phone);
    expect((await savePreferences(undefined, { theme: "dark" })).status).toBe(401);
    expect((await savePreferences(both.club, { theme: "dark" })).status).toBe(401);
    expect((await savePreferences(admin, { theme: "dark" }, "club")).status).toBe(403);
    const { rows } = await pg.owner.query("SELECT theme FROM login WHERE id = $1", [both.id]);
    expect(rows).toEqual([{ theme: "light" }]);
  });
});
