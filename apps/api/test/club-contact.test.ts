import { describe, expect, it } from "vitest";
import { authApp, freshIp, inbox, json, latestCode, makeStaff, MINUTE, PASSWORD, signInByOtp } from "./auth-support.js";
import { clubTools } from "./club-support.js";
import type { Profile } from "./club-support.js";
import { config } from "./support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
const { owner, profileOf, signedIn, auditOf, anotherSession } = clubTools(t, pg);

const askCode = (cookie: string | undefined, phone: string, site: "club" | "admin" = "club") =>
  t.post(site, "/api/club/profile/phone/code", { cookie, body: { phone }, ip: freshIp() });
const changePhone = (cookie: string | undefined, phone: string, code: string, site: "club" | "admin" = "club") =>
  t.put(site, "/api/club/profile/phone", { cookie, body: { phone, code } });

// +601100001001 as the audit log keeps it
const masked = (phone: string) => `+60 11-•••• ${phone.slice(-4)}`;

describe("changing the phone", () => {
  it("moves the Customer and their Login to a new phone with a code sent to it, ending other sessions", async () => {
    const m = await signInByOtp(t, pg.db);
    const other = await anotherSession(m.phone);
    const phone = fakePhone();

    const asked = await askCode(m.cookie, phone);
    expect(asked.status).toBe(202);
    expect(await asked.json()).toEqual({ resendInSeconds: 60 });
    const [sms] = await inbox(pg.db, phone);
    expect(sms).toMatchObject({ channel: "sms", event: "auth.change_phone_otp", toCustomerId: m.me.customerId });

    const res = await changePhone(m.cookie, phone, await latestCode(pg.db, phone));
    expect(res.status).toBe(200);
    expect(await json<Profile>(res)).toMatchObject({ phone, me: { id: m.me.id, customerId: m.me.customerId } });
    expect(await signedIn(other)).toBe(401);
    expect(await signedIn(m.cookie)).toBe(200);

    t.advance(MINUTE);
    expect((await signInByOtp(t, pg.db, phone)).me).toEqual(m.me);
    const old = await signInByOtp(t, pg.db, m.phone);
    expect(old.me.customerId).not.toBe(m.me.customerId);

    expect(await auditOf(m.me.customerId!, "auth.phone_changed")).toMatchObject([
      {
        actor: { id: m.me.id },
        target: { type: "customer", id: m.me.customerId },
        before: { phone: masked(m.phone) },
        after: { phone: masked(phone), sessionsRevoked: 1 },
      },
    ]);
  });

  it("refuses a wrong code, and a sign-in code sent to the same phone", async () => {
    const m = await signInByOtp(t, pg.db);
    const phone = fakePhone();
    await askCode(m.cookie, phone);
    const code = await latestCode(pg.db, phone);
    const wrong = await changePhone(m.cookie, phone, code === "000000" ? "111111" : "000000");
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ type: "/problems/wrong-code", attemptsLeft: 2 });

    t.advance(MINUTE);
    await t.post("club", "/api/club/auth/otp", { body: { phone }, ip: freshIp() });
    const signInCode = await latestCode(pg.db, phone);
    expect((await changePhone(m.cookie, phone, signInCode)).status).toBe(403);
    expect((await profileOf(m.cookie)).phone).toBe(m.phone);
  });

  it("says a number is taken only once its code is right, and changes nothing", async () => {
    const m = await signInByOtp(t, pg.db);
    const someone = await makeCustomer(pg.db);
    const merged = await makeCustomer(pg.db, { mergedIntoId: someone.id });
    const staffOnly = await makeStaff(pg.db, "sales", null);
    const free = await askCode(m.cookie, fakePhone());

    for (const phone of [someone.phone, merged.phone, staffOnly.phone!]) {
      t.advance(MINUTE);
      const asked = await askCode(m.cookie, phone);
      expect(`${asked.status} ${await asked.clone().text()}`).toBe(`${free.status} ${await free.clone().text()}`);
      const res = await changePhone(m.cookie, phone, await latestCode(pg.db, phone));
      expect(res.status, phone).toBe(409);
      expect(await res.json()).toMatchObject({ type: "/problems/phone-taken" });
    }
    expect((await profileOf(m.cookie)).phone).toBe(m.phone);
    expect(await signedIn(m.cookie)).toBe(200);
  });

  it("refuses the phone the Customer already has, and a second code within a minute", async () => {
    const m = await signInByOtp(t, pg.db);
    const same = await askCode(m.cookie, m.phone);
    expect(same.status).toBe(409);
    expect(await same.json()).toMatchObject({ type: "/problems/same-phone" });

    const phone = fakePhone();
    expect((await askCode(m.cookie, phone)).status).toBe(202);
    const again = await askCode(m.cookie, phone);
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ type: "/problems/too-soon" });
  });

  it("rejects bad input against the contract", async () => {
    const m = await signInByOtp(t, pg.db);
    for (const body of [{}, { phone: "0110000999" }, { phone: fakePhone(), customerId: m.me.customerId }]) {
      const res = await t.post("club", "/api/club/profile/phone/code", { cookie: m.cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [
      { phone: fakePhone() },
      { phone: fakePhone(), code: "12345" },
      { phone: fakePhone(), code: "abcdef" },
      { phone: fakePhone(), code: "123456", loginId: m.me.id },
    ]) {
      const res = await t.put("club", "/api/club/profile/phone", { cookie: m.cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("is refused with no session, on the admin site, to a Staff session and to a disabled Login", async () => {
    const m = await signInByOtp(t, pg.db);
    const phone = fakePhone();
    expect((await askCode(undefined, phone)).status).toBe(401);
    expect((await askCode(m.cookie, phone, "admin")).status).toBe(403);
    expect((await askCode(await owner(), phone)).status).toBe(401);
    expect((await changePhone(undefined, phone, "123456")).status).toBe(401);
    expect((await changePhone(m.cookie, phone, "123456", "admin")).status).toBe(403);
    expect((await changePhone(await owner(), phone, "123456")).status).toBe(401);
    expect(await inbox(pg.db, phone)).toEqual([]);

    await pg.owner.query("UPDATE login SET disabled_at = now() WHERE id = $1", [m.me.id]);
    expect((await askCode(m.cookie, phone)).status).toBe(401);
    expect((await t.get("club", "/api/club/profile", { cookie: m.cookie })).status).toBe(401);
  });
});

const addEmail = (cookie: string | undefined, email: string, site: "club" | "admin" = "club", password?: string) =>
  t.post(site, "/api/club/profile/email", { cookie, body: { email, ...(password ? { password } : {}) } });
const verifyEmail = (token: string, site: "club" | "admin" = "club") =>
  t.post(site, "/api/club/auth/verify-email", { body: { token } });
const PASSWORD_ONE = "customer password one";

let emails = 0;
const freshEmail = () => `customer${++emails}@example.com`;

// the token in the newest verify link the Dev Inbox holds for an address
async function verifyToken(address: string) {
  const [msg] = await inbox(pg.db, address);
  const token = msg && /\/verify\?t=([A-Za-z0-9_-]+)/.exec(msg.body)?.[1];
  if (!token) throw new Error("no verify link in the Dev Inbox");
  return { msg: msg!, token };
}

// a Customer with a verified email, as they'd get one
async function customerWithEmail() {
  const m = await signInByOtp(t, pg.db);
  const email = freshEmail();
  await addEmail(m.cookie, email);
  expect((await verifyEmail((await verifyToken(email)).token)).status).toBe(204);
  return { ...m, email };
}

describe("adding an email", () => {
  it("verifies it through the link in the Dev Inbox, after which it signs in with a password", async () => {
    const m = await signInByOtp(t, pg.db);
    const email = freshEmail();
    expect((await addEmail(m.cookie, email)).status).toBe(202);
    const { msg, token } = await verifyToken(email);
    expect(msg).toMatchObject({ channel: "email", event: "auth.email_verify", toLoginId: m.me.id });
    expect(msg.body).toContain(`${config.origins.club}/verify?t=`);
    expect(await profileOf(m.cookie)).toMatchObject({ email: null, pendingEmail: email });

    expect((await verifyEmail(token)).status).toBe(204);
    expect(await profileOf(m.cookie)).toMatchObject({ email: { address: email, verified: true }, pendingEmail: null });
    expect(await auditOf(m.me.customerId!, "auth.email_verified")).toMatchObject([
      { actor: { id: m.me.id }, target: { type: "login", id: m.me.id } },
    ]);

    await t.put("club", "/api/club/profile/password", { cookie: m.cookie, body: { newPassword: PASSWORD_ONE } });
    const signIn = await t.post("club", "/api/club/auth/sign-in", {
      body: { email: email.toUpperCase(), password: PASSWORD_ONE },
      ip: freshIp(),
    });
    expect(signIn.status).toBe(200);
    expect((await json(signIn)).id).toBe(m.me.id);
  });

  it("keeps the verified email until a new one is verified", async () => {
    const m = await customerWithEmail();
    const next = freshEmail();
    await addEmail(m.cookie, next);
    expect(await profileOf(m.cookie)).toMatchObject({
      email: { address: m.email, verified: true },
      pendingEmail: next,
    });
    expect((await verifyEmail((await verifyToken(next)).token)).status).toBe(204);
    expect((await profileOf(m.cookie)).email).toEqual({ address: next, verified: true });
  });

  it("tells the address it replaces, without naming the new one", async () => {
    const m = await customerWithEmail();
    const next = freshEmail();
    await addEmail(m.cookie, next);
    expect((await verifyEmail((await verifyToken(next)).token)).status).toBe(204);
    const [notice] = await inbox(pg.db, m.email);
    expect(notice).toMatchObject({ channel: "email", event: "auth.email_changed", toLoginId: m.me.id });
    expect(notice!.body).not.toContain(next);
  });

  it("needs the current password once the Login has one, under the same lock as every password check", async () => {
    const m = await customerWithEmail();
    await t.put("club", "/api/club/profile/password", { cookie: m.cookie, body: { newPassword: PASSWORD_ONE } });
    const next = freshEmail();

    const missing = await addEmail(m.cookie, next);
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ type: "/problems/reauth-required" });
    for (let i = 0; i < 5; i++) {
      const wrong = await addEmail(m.cookie, next, "club", "not the password");
      expect(wrong.status).toBe(403);
      expect(await wrong.json()).toMatchObject({ type: "/problems/wrong-password" });
    }
    expect((await addEmail(m.cookie, next, "club", PASSWORD_ONE)).status).toBe(429);
    const change = await t.put("club", "/api/club/profile/password", {
      cookie: m.cookie,
      body: { currentPassword: PASSWORD_ONE, newPassword: "another password two" },
    });
    expect(change.status).toBe(429);
    expect(await inbox(pg.db, next)).toEqual([]);
    expect((await profileOf(m.cookie)).pendingEmail).toBeNull();
    expect(await auditOf(m.me.customerId!, "auth.locked")).toMatchObject([
      { after: { site: "club", scope: "password" } },
    ]);

    t.advance(16 * MINUTE);
    expect((await addEmail(m.cookie, next, "club", PASSWORD_ONE)).status).toBe(202);
    expect((await profileOf(m.cookie)).pendingEmail).toBe(next);
  });

  it("takes a Staff member's email off their admin sign-in only with their password, and tells the old one", async () => {
    const own = await makeCustomer(pg.db);
    const staff = await makeStaff(pg.db, "sales", null, { customerId: own.id, phone: own.phone });
    const { cookie } = await signInByOtp(t, pg.db, own.phone);
    const taken = freshEmail();

    expect((await addEmail(cookie, taken)).status).toBe(403);
    expect(await inbox(pg.db, taken)).toEqual([]);
    expect((await addEmail(cookie, taken, "club", PASSWORD)).status).toBe(202);
    expect((await verifyEmail((await verifyToken(taken)).token)).status).toBe(204);
    const [notice] = await inbox(pg.db, staff.email!);
    expect(notice).toMatchObject({ channel: "email", event: "auth.email_changed", toLoginId: staff.id });
  });

  it("uses a link once, for a day, and only while the email is still free", async () => {
    const m = await signInByOtp(t, pg.db);
    const email = freshEmail();
    await addEmail(m.cookie, email);
    const { token } = await verifyToken(email);
    expect((await verifyEmail(token)).status).toBe(204);
    const again = await verifyEmail(token);
    expect(again.status).toBe(400);
    expect(await again.json()).toMatchObject({ type: "/problems/invalid-token" });

    const late = await signInByOtp(t, pg.db);
    const lateEmail = freshEmail();
    await addEmail(late.cookie, lateEmail);
    const lateToken = (await verifyToken(lateEmail)).token;
    t.advance(24 * 60 * MINUTE + MINUTE);
    expect((await verifyEmail(lateToken)).status).toBe(400);

    // two Customers ask for the same address; whoever's link is used first gets it
    const a = await signInByOtp(t, pg.db);
    const b = await signInByOtp(t, pg.db);
    const shared = freshEmail();
    await addEmail(a.cookie, shared);
    const first = (await verifyToken(shared)).token;
    await addEmail(b.cookie, shared);
    const second = (await verifyToken(shared)).token;
    expect((await verifyEmail(second)).status).toBe(204);
    expect((await verifyEmail(first)).status).toBe(400);
    expect((await profileOf(a.cookie)).email).toBeNull();
    expect((await verifyEmail("x".repeat(43))).status).toBe(400);
  });

  // dozens of sign-ins and a floor on every answer: more than the default 5 seconds under load
  it(
    "answers the same, in about the same time, whether or not the email is someone else's",
    { timeout: 60_000 },
    async () => {
      const timings = { known: [] as number[], unknown: [] as number[] };
      const answers = new Set<string>();
      for (let i = 0; i < 6; i++) {
        for (const kind of ["known", "unknown"] as const) {
          const asker = await signInByOtp(t, pg.db);
          const email = kind === "known" ? (await makeStaff(pg.db, "sales", null)).email! : freshEmail();
          const start = performance.now();
          const res = await addEmail(asker.cookie, email);
          timings[kind].push(performance.now() - start);
          answers.add(`${res.status} ${await res.text()}`);
          expect((await profileOf(asker.cookie)).pendingEmail).toBe(email);
        }
      }
      expect(answers.size).toBe(1);
      const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
      const [k, u] = [median(timings.known), median(timings.unknown)];
      expect(Math.min(k, u) / Math.max(k, u)).toBeGreaterThan(0.7);
    },
  );

  it("never moves someone else's email: its owner is only told, with no link", async () => {
    const owner2 = await customerWithEmail();
    const m = await signInByOtp(t, pg.db);
    expect((await addEmail(m.cookie, owner2.email.toUpperCase())).status).toBe(202);
    const [notice] = await inbox(pg.db, owner2.email);
    expect(notice).toMatchObject({ channel: "email", event: "auth.email_in_use" });
    expect(notice!.body).not.toContain("/verify?t=");
    expect((await profileOf(owner2.cookie)).email).toEqual({ address: owner2.email, verified: true });
    expect((await profileOf(m.cookie)).email).toBeNull();
  });

  it("allows 5 requests an hour", async () => {
    const m = await signInByOtp(t, pg.db);
    for (let i = 0; i < 5; i++) expect((await addEmail(m.cookie, freshEmail())).status).toBe(202);
    const res = await addEmail(m.cookie, freshEmail());
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ type: "/problems/too-many-requests" });
  });

  it("rejects bad input against the contract", async () => {
    const m = await signInByOtp(t, pg.db);
    for (const body of [{}, { email: "not-an-email" }, { email: freshEmail(), loginId: m.me.id }]) {
      const res = await t.post("club", "/api/club/profile/email", { cookie: m.cookie, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [{}, { token: "short" }, { token: "x".repeat(43), email: freshEmail() }]) {
      const res = await t.post("club", "/api/club/auth/verify-email", { body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await profileOf(m.cookie)).pendingEmail).toBeNull();
  });

  it("is refused with no session, on the admin site and to a Staff session", async () => {
    const m = await signInByOtp(t, pg.db);
    const email = freshEmail();
    expect((await addEmail(undefined, email)).status).toBe(401);
    expect((await addEmail(m.cookie, email, "admin")).status).toBe(403);
    expect((await addEmail(await owner(), email)).status).toBe(401);
    expect(await inbox(pg.db, email)).toEqual([]);

    await addEmail(m.cookie, email);
    const { token } = await verifyToken(email);
    expect((await verifyEmail(token, "admin")).status).toBe(403);
    await pg.owner.query("UPDATE login SET disabled_at = now() WHERE id = $1", [m.me.id]);
    expect((await verifyEmail(token)).status).toBe(400);
  });
});
