import { beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.js";
import {
  authApp,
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
beforeAll(async () => {
  org = await makeOrg(pg.db);
});

const NEW_PASSWORD = "a brand new password";
const forgot = (identifier: string, ip = freshIp()) =>
  t.post("admin", "/api/admin/auth/forgot", { body: { identifier }, ip });
const reset = (token: string, password = NEW_PASSWORD, site: "admin" | "club" = "admin") =>
  t.post(site, `/api/${site}/auth/reset`, { body: { token, password } });
const signIn = (identifier: string, password: string) =>
  t.post("admin", "/api/admin/auth/sign-in", { body: { identifier, password }, ip: freshIp() });

async function resetToken(address: string, path = "/reset") {
  const [msg] = await inbox(pg.db, address);
  const token = msg && new RegExp(`${path}\\?t=([A-Za-z0-9_-]+)`).exec(msg.body)?.[1];
  if (!token) throw new Error("no reset link in the Dev Inbox");
  return { msg: msg!, token };
}

describe("forgot password, Staff", () => {
  it("emails a reset link to the Dev Inbox", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    expect((await forgot(staff.email!)).status).toBe(202);
    const { msg } = await resetToken(staff.email!);
    expect(msg).toMatchObject({ channel: "email", event: "auth.password_reset" });
    expect(msg.body).toContain(`${config.origins.admin}/reset?t=`);
  });

  it("sends it by WhatsApp when asked by phone", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    await forgot(staff.phone!);
    const { msg } = await resetToken(staff.phone!);
    expect(msg.channel).toBe("whatsapp");
  });

  it("answers the same for an unknown account and sends nothing", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    const known = await forgot(staff.email!);
    const unknown = await forgot("nobody-here@example.test");
    expect(unknown.status).toBe(known.status);
    expect(await unknown.text()).toBe(await known.text());
    expect(await inbox(pg.db, "nobody-here@example.test")).toHaveLength(0);
  });

  it("allows 3 requests per account an hour", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    for (let i = 0; i < 3; i++) expect((await forgot(staff.email!)).status).toBe(202);
    expect((await forgot(staff.email!)).status).toBe(429);
  });
});

describe("resetting the password", () => {
  it("sets the new password, ends every session and spends the link", async () => {
    const staff = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const before = await signInStaff(t, staff.email!);
    await forgot(staff.email!);
    const { token } = await resetToken(staff.email!);

    expect((await reset(token)).status).toBe(204);
    expect((await t.get("admin", "/api/admin/auth/me", { cookie: before })).status).toBe(401);
    expect((await signIn(staff.email!, PASSWORD)).status).toBe(401);
    expect((await signIn(staff.email!, NEW_PASSWORD)).status).toBe(200);
    expect((await reset(token, "another new password")).status).toBe(400);
  });

  it("refuses a link older than an hour", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    await forgot(staff.email!);
    const { token } = await resetToken(staff.email!);
    t.advance(HOUR + MINUTE);
    const res = await reset(token);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "/problems/invalid-token" });
  });

  it("refuses a made-up link", async () => {
    expect((await reset("x".repeat(43))).status).toBe(400);
  });

  it("refuses a weak password without spending the link", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    await forgot(staff.email!);
    const { token } = await resetToken(staff.email!);
    const res = await reset(token, "1234567890");
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      type: "/problems/weak-password",
      errors: [{ path: "password", message: "common" }],
    });
    expect((await reset(token)).status).toBe(204);
  });

  it("doesn't take an invite link as a reset link", async () => {
    const staff = await makeStaff(pg.db, "front_desk", org.branch.id);
    await forgot(staff.email!);
    const { token } = await resetToken(staff.email!);
    const res = await t.post("admin", "/api/admin/auth/invite/accept", { body: { token, password: NEW_PASSWORD } });
    expect(res.status).toBe(400);
  });
});

describe("forgot password, Customers", () => {
  async function customerWithEmail(verified: boolean) {
    const { me, phone } = await signInByOtp(t, pg.db);
    const email = `member-${me.id.slice(-10)}@example.test`;
    await pg.owner.query("UPDATE login SET email = $1, email_verified_at = $2, password_hash = $3 WHERE id = $4", [
      email,
      verified ? new Date() : null,
      await hashPassword(PASSWORD),
      me.id,
    ]);
    return { email, phone };
  }

  it("emails a link to the Member App for a verified email", async () => {
    const c = await customerWithEmail(true);
    const res = await t.post("club", "/api/club/auth/forgot", { body: { email: c.email }, ip: freshIp() });
    expect(res.status).toBe(202);
    const { msg, token } = await resetToken(c.email, "/set-password");
    expect(msg.body).toContain(`${config.origins.club}/set-password?t=`);
    expect((await reset(token, NEW_PASSWORD, "club")).status).toBe(204);
    const signIn = await t.post("club", "/api/club/auth/sign-in", {
      body: { email: c.email, password: NEW_PASSWORD },
      ip: freshIp(),
    });
    expect(signIn.status).toBe(200);
  });

  it("sends nothing to an email that isn't verified", async () => {
    const c = await customerWithEmail(false);
    expect((await t.post("club", "/api/club/auth/forgot", { body: { email: c.email }, ip: freshIp() })).status).toBe(
      202,
    );
    expect(await inbox(pg.db, c.email)).toHaveLength(0);
  });

  it("only takes an email on club", async () => {
    const res = await t.post("club", "/api/club/auth/forgot", { body: { email: fakePhone() }, ip: freshIp() });
    expect(res.status).toBe(400);
  });
});
