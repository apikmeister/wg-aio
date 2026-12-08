import { beforeAll, describe, expect, it } from "vitest";
import { verifyManagerPin } from "../src/auth/pin.js";
import { actorFor } from "../src/auth/sessions.js";
import { createStaffService } from "../src/auth/staff.js";
import type { login } from "../src/db/schema/index.js";
import {
  authApp,
  DAY,
  freshIp,
  HOUR,
  inbox,
  makeStaff,
  MINUTE,
  PASSWORD,
  signInByOtp,
  signInStaff,
} from "./auth-support.js";
import { config } from "./support.js";
import { useDb } from "./db.js";
import { fakePhone, makeOrg } from "./fixtures.js";
import type { Org } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
let org: Org;
let other: Org;
beforeAll(async () => {
  org = await makeOrg(pg.db);
  other = await makeOrg(pg.db);
});

const staff = () => createStaffService({ ...t.deps(), adminOrigin: config.origins.admin });
type LoginRow = typeof login.$inferSelect;
const by = (row: LoginRow, reauthed = true) => ({ actor: actorFor(row)!, reauthAt: reauthed ? t.now() : null });
const me = (site: "club" | "admin", cookie: string) => t.get(site, `/api/${site}/auth/me`, { cookie });

let n = 0;
const newEmail = () => `invitee${++n}@example.test`;

async function inviteLink(email: string) {
  const [msg] = await inbox(pg.db, email);
  const token = msg && /\/invite\?t=([A-Za-z0-9_-]+)/.exec(msg.body)?.[1];
  if (!token) throw new Error("no invite in the Dev Inbox");
  return { msg: msg!, token };
}

const accept = (token: string, password = "a brand new password") =>
  t.post("admin", "/api/admin/auth/invite/accept", { body: { token, password } });

describe("inviting Staff", () => {
  it("creates the Login and sends a one-use invite link to the Dev Inbox", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const email = newEmail();
    const r = await staff().invite(by(owner), {
      role: "front_desk",
      branchId: org.branch.id,
      displayName: "Siti",
      email,
      language: "ms",
    });
    expect(r.ok).toBe(true);
    const { msg, token } = await inviteLink(email);
    expect(msg).toMatchObject({ channel: "email", language: "ms", event: "auth.staff_invite" });
    expect(msg.body).toContain(`${config.origins.admin}/invite?t=`);

    expect((await accept(token)).status).toBe(204);
    expect((await accept(token)).status).toBe(400);
    const res = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: email, password: "a brand new password" },
      ip: freshIp(),
    });
    expect(res.status).toBe(200);
  });

  it("sends the invite by WhatsApp when there's no email", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const phone = fakePhone();
    await staff().invite(by(owner), { role: "sales", branchId: null, displayName: "Wei", phone, language: "en" });
    const [msg] = await inbox(pg.db, phone);
    expect(msg).toMatchObject({ channel: "whatsapp", event: "auth.staff_invite" });
  });

  it("gives an existing Customer's Login the Staff role, so one person keeps one Login", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const customer = await signInByOtp(t, pg.db);
    const r = await staff().invite(by(owner), {
      role: "sales",
      branchId: null,
      displayName: "Rina",
      phone: customer.phone,
      language: "en",
    });
    expect(r).toEqual({ ok: true, loginId: customer.me.id });
  });

  it("expires the invite after 72 hours", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const email = newEmail();
    await staff().invite(by(owner), {
      role: "detailer",
      branchId: org.branch.id,
      displayName: "A",
      email,
      language: "en",
    });
    const { token } = await inviteLink(email);
    t.advance(72 * HOUR + MINUTE);
    expect((await accept(token)).status).toBe(400);
  });

  it("refuses a weak password and keeps the link usable", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const email = newEmail();
    await staff().invite(by(owner), {
      role: "detailer",
      branchId: org.branch.id,
      displayName: "B",
      email,
      language: "en",
    });
    const { token } = await inviteLink(email);
    const weak = await accept(token, "password123");
    expect(weak.status).toBe(400);
    expect(await weak.json()).toMatchObject({ type: "/problems/weak-password" });
    expect((await accept(token, "short")).status).toBe(400);
    expect((await accept(token)).status).toBe(204);
  });

  it("lets a Branch Manager invite Front Desk and Detailers for their own Branch only", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const invite = (role: "front_desk" | "detailer" | "branch_manager" | "sales", branchId: string | null) =>
      staff().invite(by(manager), { role, branchId, displayName: "X", email: newEmail(), language: "en" });
    expect((await invite("front_desk", org.branch.id)).ok).toBe(true);
    expect((await invite("detailer", org.branch.id)).ok).toBe(true);
    expect(await invite("branch_manager", org.branch.id)).toEqual({ ok: false, reason: "forbidden" });
    expect(await invite("sales", null)).toEqual({ ok: false, reason: "forbidden" });
    expect(await invite("front_desk", other.branch.id)).toEqual({ ok: false, reason: "forbidden" });
  });

  it("refuses Front Desk, Detailers and Sales", async () => {
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const actor = await makeStaff(pg.db, role, role === "sales" ? null : org.branch.id);
      const r = await staff().invite(by(actor), {
        role: "detailer",
        branchId: org.branch.id,
        displayName: "X",
        email: newEmail(),
        language: "en",
      });
      expect(r).toEqual({ ok: false, reason: "forbidden" });
    }
  });

  it("refuses to invite someone who is already Staff", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const existing = await makeStaff(pg.db, "front_desk", org.branch.id);
    const r = await staff().invite(by(owner), {
      role: "detailer",
      branchId: org.branch.id,
      displayName: "X",
      email: existing.email!,
      language: "en",
    });
    expect(r).toEqual({ ok: false, reason: "already-staff" });
  });
});

describe("audit entries from the Staff services", () => {
  it("keep the hashed client IP", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const r = await staff().invite(
      { ...by(owner), clientIp: "203.0.113.9" },
      { role: "sales", branchId: null, displayName: "Ip", email: newEmail(), language: "en" },
    );
    expect(r.ok).toBe(true);
    const { rows } = await pg.owner.query(
      "SELECT ip_hash FROM audit_log WHERE action = 'staff.invited' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows[0].ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("changing a Staff role", () => {
  it("revokes every session the person has, on both sites", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const target = await signInByOtp(t, pg.db);
    await pg.owner.query(
      "UPDATE login SET staff_role = 'front_desk', staff_branch_id = $1, staff_active = true, password_hash = (SELECT password_hash FROM login WHERE id = $2) WHERE id = $3",
      [org.branch.id, owner.id, target.me.id],
    );
    const admin = await signInStaff(t, target.phone);

    const r = await staff().changeRole(by(owner), target.me.id, { role: "branch_manager", branchId: org.branch.id });
    expect(r).toEqual({ ok: true });
    expect((await me("admin", admin)).status).toBe(401);
    expect((await me("club", target.cookie)).status).toBe(401);
    const { rows } = await pg.owner.query("SELECT action FROM audit_log WHERE action = 'staff.role_changed'");
    expect(rows.length).toBeGreaterThan(0);
  });

  it("needs the password re-entered in the last 5 minutes", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const target = await makeStaff(pg.db, "front_desk", org.branch.id);
    const change = () => staff().changeRole(by(owner, false), target.id, { role: "detailer", branchId: org.branch.id });
    expect(await change()).toEqual({ ok: false, reason: "reauth-required" });
    const stale = { actor: actorFor(owner)!, reauthAt: new Date(t.now().getTime() - 6 * MINUTE) };
    expect(await staff().changeRole(stale, target.id, { role: "detailer", branchId: org.branch.id })).toEqual({
      ok: false,
      reason: "reauth-required",
    });
  });

  it("keeps a Branch Manager to their own Front Desk and Detailers", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const ownDesk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const otherDesk = await makeStaff(pg.db, "front_desk", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const change = (id: string, role: "detailer" | "branch_manager", branchId = org.branch.id) =>
      staff().changeRole(by(manager), id, { role, branchId });
    expect(await change(ownDesk.id, "detailer")).toEqual({ ok: true });
    expect(await change(ownDesk.id, "branch_manager")).toEqual({ ok: false, reason: "forbidden" });
    expect(await change(otherDesk.id, "detailer", other.branch.id)).toEqual({ ok: false, reason: "forbidden" });
    expect(await change(peer.id, "detailer")).toEqual({ ok: false, reason: "forbidden" });
  });

  it("doesn't let anyone change their own role", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    expect(await staff().changeRole(by(owner), owner.id, { role: "sales", branchId: null })).toEqual({
      ok: false,
      reason: "forbidden",
    });
  });
});

describe("deactivating Staff", () => {
  it("removes the role and ends Admin sessions, but keeps the Member App", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const target = await signInByOtp(t, pg.db);
    await pg.owner.query(
      "UPDATE login SET staff_role = 'sales', staff_active = true, password_hash = (SELECT password_hash FROM login WHERE id = $1) WHERE id = $2",
      [owner.id, target.me.id],
    );
    const admin = await signInStaff(t, target.phone);
    expect(await staff().deactivate(by(owner), target.me.id)).toEqual({ ok: true });
    expect((await me("admin", admin)).status).toBe(401);
    expect((await me("club", target.cookie)).status).toBe(200);
    const res = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: target.phone, password: PASSWORD },
      ip: freshIp(),
    });
    expect(res.status).toBe(401);
  });

  it("is refused to a Branch Manager for another Branch", async () => {
    const manager = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const target = await makeStaff(pg.db, "detailer", other.branch.id);
    expect(await staff().deactivate(by(manager), target.id)).toEqual({ ok: false, reason: "forbidden" });
  });
});

describe("Manager PIN", () => {
  const setPin = (cookie: string, pin: string) => t.put("admin", "/api/admin/profile/pin", { cookie, body: { pin } });
  const reauth = (cookie: string) =>
    t.post("admin", "/api/admin/auth/reauth", { cookie, body: { password: PASSWORD } });

  async function managerWithPin(role: "owner" | "branch_manager" = "branch_manager", branchId = org.branch.id) {
    const row = await makeStaff(pg.db, role, role === "owner" ? null : branchId);
    const cookie = await signInStaff(t, row.email!);
    await reauth(cookie);
    expect((await setPin(cookie, "246810")).status).toBe(204);
    return row;
  }
  const check = (managerLoginId: string, pin: string, branchId = org.branch.id) =>
    verifyManagerPin(t.deps(), { managerLoginId, pin, branchId });

  it("is set by a Branch Manager or the Owner after password re-entry, and stored hashed", async () => {
    const manager = await managerWithPin();
    await managerWithPin("owner");
    const { rows } = await pg.owner.query("SELECT pin_hash FROM login WHERE id = $1", [manager.id]);
    expect(rows[0].pin_hash).toMatch(/^\$argon2id\$/);
  });

  it("needs a password re-entry in the last 5 minutes", async () => {
    const row = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const cookie = await signInStaff(t, row.email!);
    const res = await setPin(cookie, "246810");
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ type: "/problems/reauth-required" });
    await reauth(cookie);
    t.advance(5 * MINUTE + 1000);
    expect((await setPin(cookie, "246810")).status).toBe(403);
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const row = await makeStaff(pg.db, role, role === "sales" ? null : org.branch.id);
      const cookie = await signInStaff(t, row.email!);
      await reauth(cookie);
      expect((await setPin(cookie, "246810")).status).toBe(403);
    }
  });

  it("is refused with a club session", async () => {
    const { cookie } = await signInByOtp(t, pg.db);
    const res = await t.put("club", "/api/admin/profile/pin", { cookie, body: { pin: "246810" } });
    expect(res.status).toBe(403);
    expect((await t.put("admin", "/api/admin/profile/pin", { cookie, body: { pin: "246810" } })).status).toBe(401);
  });

  it("must be 6 digits", async () => {
    const row = await makeStaff(pg.db, "owner", null);
    const cookie = await signInStaff(t, row.email!);
    await reauth(cookie);
    expect((await setPin(cookie, "12345")).status).toBe(400);
    expect((await setPin(cookie, "12345a")).status).toBe(400);
  });

  it("approves with the right PIN for the manager's own Branch, or the Owner anywhere", async () => {
    const manager = await managerWithPin();
    const owner = await managerWithPin("owner");
    expect(await check(manager.id, "246810")).toEqual({ ok: true });
    expect(await check(owner.id, "246810", other.branch.id)).toEqual({ ok: true });
  });

  it("refuses a Branch Manager of another Branch, and anyone who isn't a manager", async () => {
    const manager = await managerWithPin();
    expect(await check(manager.id, "246810", other.branch.id)).toEqual({ ok: false, reason: "not-allowed" });
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id, {
      pinHash: (await pg.owner.query("SELECT pin_hash FROM login WHERE id = $1", [manager.id])).rows[0].pin_hash,
    });
    expect(await check(desk.id, "246810")).toEqual({ ok: false, reason: "not-allowed" });
  });

  it("locks for 15 minutes after 5 wrong tries, on real time, and audits the lock", async () => {
    const manager = await managerWithPin();
    for (let i = 4; i >= 1; i--)
      expect(await check(manager.id, "000000")).toEqual({ ok: false, reason: "wrong", triesLeft: i });
    expect(await check(manager.id, "000000")).toEqual({ ok: false, reason: "locked", retryAfterSeconds: 900 });
    expect(await check(manager.id, "246810")).toEqual({ ok: false, reason: "locked", retryAfterSeconds: 900 });
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'auth.pin_locked' AND actor_login_id = $1",
      [manager.id],
    );
    expect(rows).toHaveLength(1);
    t.advance(15 * MINUTE);
    expect(await check(manager.id, "246810")).toEqual({ ok: true });
  });

  it("resets the wrong-try count after a right PIN", async () => {
    const manager = await managerWithPin();
    for (let i = 0; i < 4; i++) await check(manager.id, "000000");
    expect(await check(manager.id, "246810")).toEqual({ ok: true });
    expect(await check(manager.id, "000000")).toEqual({ ok: false, reason: "wrong", triesLeft: 4 });
  });

  it("isn't affected by the Demo Clock", async () => {
    const manager = await managerWithPin();
    for (let i = 0; i < 5; i++) await check(manager.id, "000000");
    await pg.owner.query(
      "INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET clock_offset_ms = $1",
      [7 * DAY],
    );
    try {
      expect(await check(manager.id, "246810")).toEqual({ ok: false, reason: "locked", retryAfterSeconds: 900 });
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = 0");
    }
  });
});
