import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import {
  authApp,
  DAY,
  freshIp,
  makeStaff,
  meOf,
  MINUTE,
  PASSWORD,
  sessionCookie,
  signInByOtp,
  signInStaff,
} from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeOrg } from "./fixtures.js";
import type { Org } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
let org: Org;
beforeAll(async () => {
  org = await makeOrg(pg.db);
});

const adminSignIn = (identifier: string, password: string, ip = freshIp()) =>
  t.post("admin", "/api/admin/auth/sign-in", { body: { identifier, password }, ip });
const me = (site: "club" | "admin", cookie: string | undefined) => t.get(site, `/api/${site}/auth/me`, { cookie });

describe("Staff sign-in", () => {
  it("signs in by email, case-insensitively, with a session bound to admin", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await adminSignIn(staff.email!.toUpperCase(), PASSWORD);
    expect(res.status).toBe(200);
    expect(await meOf(res)).toMatchObject({
      id: staff.id,
      site: "admin",
      staff: { role: "front_desk", branchId: org.branch.id },
    });
    expect(sessionCookie(res)).toBeDefined();
  });

  it("signs in by phone", async () => {
    const staff = await makeStaff(pg.db, "sales", null);
    expect((await adminSignIn(staff.phone!, PASSWORD)).status).toBe(200);
  });

  it("gives the same answer, in about the same time, for a wrong password and an unknown account", async () => {
    const staff = await makeStaff(pg.db, "detailer", org.branch.id);
    const timings = { known: [] as number[], unknown: [] as number[] };
    const bodies = new Set<string>();
    for (let i = 0; i < 5; i++) {
      for (const kind of ["known", "unknown"] as const) {
        const identifier = kind === "known" ? staff.email! : `nobody${i}@example.test`;
        const start = performance.now();
        const res = await adminSignIn(identifier, "wrong password here");
        timings[kind].push(performance.now() - start);
        const body = (await res.json()) as Record<string, unknown>;
        delete body.traceId;
        bodies.add(`${res.status} ${JSON.stringify(body)}`);
      }
    }
    expect(bodies.size).toBe(1);
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const [k, u] = [median(timings.known), median(timings.unknown)];
    expect(Math.min(k, u) / Math.max(k, u)).toBeGreaterThan(0.7);
  });

  it("locks the account on the 6th attempt after 5 failures, even with the right password", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    for (let i = 0; i < 5; i++) expect((await adminSignIn(staff.email!, "wrong password here")).status).toBe(401);
    const res = await adminSignIn(staff.email!, PASSWORD);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ type: "/problems/locked" });
    expect(res.headers.get("retry-after")).toBe(String(15 * 60));
  });

  it("locks an unknown identifier the same way, so a lock tells nothing", async () => {
    const ghost = "ghost@example.test";
    for (let i = 0; i < 5; i++) await adminSignIn(ghost, "wrong password here");
    expect((await adminSignIn(ghost, "wrong password here")).status).toBe(429);
  });

  it("unlocks after 15 minutes on real time", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    for (let i = 0; i < 5; i++) await adminSignIn(staff.email!, "wrong password here");
    t.advance(15 * MINUTE);
    expect((await adminSignIn(staff.email!, PASSWORD)).status).toBe(200);
  });

  it("clears the failure count after a good sign-in", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    for (let i = 0; i < 4; i++) await adminSignIn(staff.email!, "wrong password here");
    expect((await adminSignIn(staff.email!, PASSWORD)).status).toBe(200);
    for (let i = 0; i < 4; i++) await adminSignIn(staff.email!, "wrong password here");
    expect((await adminSignIn(staff.email!, PASSWORD)).status).toBe(200);
  });

  it("limits failures per client IP across accounts", async () => {
    const ip = freshIp();
    for (let i = 0; i < 20; i++) await adminSignIn(`spray${i}@example.test`, "wrong password here", ip);
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    expect((await adminSignIn(staff.email!, PASSWORD, ip)).status).toBe(429);
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'auth.locked' AND after->>'scope' = 'ip' AND ip_hash IS NOT NULL",
    );
    expect(rows.length).toBeGreaterThan(0);
  });

  it("refuses a Customer-only Login, a deactivated Staff member and a disabled Login", async () => {
    const customerOnly = await signInByOtp(t, pg.db);
    await pg.owner.query("UPDATE login SET password_hash = $1 WHERE id = $2", [
      await hashPassword(PASSWORD),
      customerOnly.me.id,
    ]);
    const inactive = await makeStaff(pg.db, "front_desk", org.branch.id, { staffActive: false });
    const disabled = await makeStaff(pg.db, "front_desk", org.branch.id, { disabledAt: new Date() });
    for (const identifier of [customerOnly.phone, inactive.email!, disabled.email!]) {
      const res = await adminSignIn(identifier, PASSWORD);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ type: "/problems/sign-in-failed" });
    }
  });

  it("refuses unknown fields and an identifier that's neither an email nor a phone", async () => {
    const extra = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: "a@example.test", password: "x", role: "owner" },
    });
    expect(extra.status).toBe(400);
    expect((await adminSignIn("not an identifier", PASSWORD)).status).toBe(400);
  });

  it("records sign-ins and failures in the audit log without the password", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    await adminSignIn(staff.email!, "wrong password here");
    await adminSignIn(staff.email!, PASSWORD);
    const { rows } = await pg.owner.query(
      "SELECT action, ip_hash FROM audit_log WHERE actor_login_id = $1 ORDER BY id",
      [staff.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["auth.sign_in_failed", "auth.sign_in"]);
    const all = JSON.stringify((await pg.owner.query("SELECT * FROM audit_log")).rows);
    expect(all).not.toContain(PASSWORD);
    expect(all).not.toContain("wrong password here");
  });
});

describe("Customer sign-in by email", () => {
  async function customerWithEmail(verified: boolean) {
    const { me: m, phone } = await signInByOtp(t, pg.db);
    const email = `member${m.id.slice(-8)}@example.test`;
    await pg.owner.query("UPDATE login SET email = $1, email_verified_at = $2, password_hash = $3 WHERE id = $4", [
      email,
      verified ? new Date() : null,
      await hashPassword(PASSWORD),
      m.id,
    ]);
    return { id: m.id, email, phone };
  }

  it("signs in with a verified email and password", async () => {
    const c = await customerWithEmail(true);
    const res = await t.post("club", "/api/club/auth/sign-in", {
      body: { email: c.email, password: PASSWORD },
      ip: freshIp(),
    });
    expect(res.status).toBe(200);
    expect(await meOf(res)).toMatchObject({ id: c.id, site: "club" });
  });

  it("refuses an email that hasn't been verified yet", async () => {
    const c = await customerWithEmail(false);
    const res = await t.post("club", "/api/club/auth/sign-in", {
      body: { email: c.email, password: PASSWORD },
      ip: freshIp(),
    });
    expect(res.status).toBe(401);
  });

  it("refuses a Staff-only Login on club", async () => {
    const staff = await makeStaff(pg.db, "owner", null, { emailVerifiedAt: new Date() });
    const res = await t.post("club", "/api/club/auth/sign-in", {
      body: { email: staff.email, password: PASSWORD },
      ip: freshIp(),
    });
    expect(res.status).toBe(401);
  });
});

describe("sessions", () => {
  it("reads back the signed-in Login", async () => {
    const staff = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const res = await me("admin", await signInStaff(t, staff.email!));
    expect(res.status).toBe(200);
    expect((await meOf(res)).id).toBe(staff.id);
  });

  it("refuses a request without a session, or with a made-up one", async () => {
    expect((await me("admin", undefined)).status).toBe(401);
    expect((await me("admin", "__Host-wg_session=madeup")).status).toBe(401);
  });

  it("refuses a club session on admin, even for a Customer who is also Staff", async () => {
    const both = await signInByOtp(t, pg.db);
    await pg.owner.query("UPDATE login SET staff_role = 'sales', staff_active = true WHERE id = $1", [both.me.id]);
    const club = await me("club", both.cookie);
    expect(club.status).toBe(200);
    // on club they are only a Customer
    expect((await meOf(club)).staff).toBeNull();
    expect((await me("admin", both.cookie)).status).toBe(401);
  });

  it("refuses an admin session on club", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    expect((await me("club", await signInStaff(t, staff.email!))).status).toBe(401);
  });

  it("issues a new session at every sign-in", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    const a = await signInStaff(t, staff.email!);
    const b = await signInStaff(t, staff.email!);
    expect(a).not.toBe(b);
    expect((await me("admin", a)).status).toBe(200);
  });

  it("stores only a hash of the session token", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    const token = (await signInStaff(t, staff.email!)).split("=")[1]!;
    const all = JSON.stringify((await pg.owner.query("SELECT encode(token_hash, 'base64') AS h FROM session")).rows);
    expect(all).not.toContain(token);
  });

  it("ends an admin session after 30 minutes idle", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    const cookie = await signInStaff(t, staff.email!);
    t.advance(29 * MINUTE);
    expect((await me("admin", cookie)).status).toBe(200);
    t.advance(29 * MINUTE);
    expect((await me("admin", cookie)).status).toBe(200);
    t.advance(30 * MINUTE);
    expect((await me("admin", cookie)).status).toBe(401);
  });

  it("ends an admin session after 12 hours however busy", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    const cookie = await signInStaff(t, staff.email!);
    for (let i = 0; i < 24; i++) {
      t.advance(29 * MINUTE);
      await me("admin", cookie);
    }
    t.advance(29 * MINUTE);
    expect((await me("admin", cookie)).status).toBe(401);
  });

  it("keeps a club session for 30 days from the last visit", async () => {
    const { cookie } = await signInByOtp(t, pg.db);
    t.advance(29 * DAY);
    expect((await me("club", cookie)).status).toBe(200);
    t.advance(29 * DAY);
    expect((await me("club", cookie)).status).toBe(200);
    t.advance(30 * DAY);
    expect((await me("club", cookie)).status).toBe(401);
  });

  it("sends the club cookie again on each visit, so the browser keeps it rolling too", async () => {
    const { cookie } = await signInByOtp(t, pg.db);
    t.advance(2 * MINUTE);
    const res = await me("club", cookie);
    expect(res.headers.get("set-cookie")).toMatch(/^__Host-wg_session=[^;]+; Max-Age=2592000;/);
    expect(sessionCookie(res)).toBe(cookie);
  });

  it("survives a Demo Clock jump of 7 days, because sessions run on real time", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    const admin = await signInStaff(t, staff.email!);
    const club = await signInByOtp(t, pg.db);
    await pg.owner.query(
      "INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET clock_offset_ms = $1",
      [7 * DAY],
    );
    try {
      expect((await me("admin", admin)).status).toBe(200);
      expect((await me("club", club.cookie)).status).toBe(200);
      // codes and limits too: a fresh code still works straight after the jump
      expect((await signInByOtp(t, pg.db)).cookie).toBeDefined();
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = 0");
    }
  });
});

describe("signing out", () => {
  it("ends this session only and clears the cookie", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    const a = await signInStaff(t, staff.email!);
    const b = await signInStaff(t, staff.email!);
    const res = await t.post("admin", "/api/admin/auth/sign-out", { cookie: a });
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-wg_session=;.*Max-Age=0/);
    expect((await me("admin", a)).status).toBe(401);
    expect((await me("admin", b)).status).toBe(200);
  });

  it("signs out everywhere, on both sites", async () => {
    const { me: m, cookie: club, phone } = await signInByOtp(t, pg.db);
    await pg.owner.query(
      "UPDATE login SET staff_role = 'sales', staff_active = true, password_hash = $1 WHERE id = $2",
      [await hashPassword(PASSWORD), m.id],
    );
    const admin = await signInStaff(t, phone);
    expect((await t.post("club", "/api/club/auth/sign-out-everywhere", { cookie: club })).status).toBe(204);
    expect((await me("club", club)).status).toBe(401);
    expect((await me("admin", admin)).status).toBe(401);
  });

  it("needs a session", async () => {
    expect((await t.post("admin", "/api/admin/auth/sign-out")).status).toBe(401);
  });
});

describe("password re-entry", () => {
  it("isn't offered on club, where nothing needs it", async () => {
    const { cookie } = await signInByOtp(t, pg.db);
    const res = await t.post("club", "/api/club/auth/reauth", { cookie, body: { password: PASSWORD } });
    expect(res.status).toBe(404);
  });

  const reauth = (cookie: string, password: string) =>
    t.post("admin", "/api/admin/auth/reauth", { cookie, body: { password } });

  it("accepts the right password", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    expect((await reauth(await signInStaff(t, staff.email!), PASSWORD)).status).toBe(204);
  });

  it("refuses a wrong password, and locks after 5", async () => {
    const staff = await makeStaff(pg.db, "owner", null);
    const cookie = await signInStaff(t, staff.email!);
    for (let i = 0; i < 5; i++) expect((await reauth(cookie, "wrong password here")).status).toBe(401);
    expect((await reauth(cookie, PASSWORD)).status).toBe(429);
  });

  it("needs a session", async () => {
    const res = await t.post("admin", "/api/admin/auth/reauth", { body: { password: PASSWORD } });
    expect(res.status).toBe(401);
  });
});

describe("site binding of the auth routes", () => {
  it("refuses the admin sign-in from the club site", async () => {
    const res = await t.post("club", "/api/admin/auth/sign-in", { body: { identifier: fakePhone(), password: "x" } });
    expect(res.status).toBe(403);
  });
});
