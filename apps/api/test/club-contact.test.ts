import { beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AuditEntryView, ClubProfile } from "@wg/contract";
import {
  authApp,
  freshIp,
  inbox,
  json,
  latestCode,
  makeStaff,
  MINUTE,
  sessionCookie,
  signInByOtp,
  signInStaff,
} from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

type Profile = z.infer<typeof ClubProfile>;
type Entry = z.infer<typeof AuditEntryView>;

let owner: string;
beforeAll(async () => {
  owner = await signInStaff(t, (await makeStaff(pg.db, "owner", null)).email!);
});

const profileOf = async (cookie: string) => {
  const res = await t.get("club", "/api/club/profile", { cookie });
  expect(res.status).toBe(200);
  return json<Profile>(res);
};
const signedIn = async (cookie: string) => (await t.get("club", "/api/club/auth/me", { cookie })).status;

async function auditOf(customerId: string, action: string) {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, { cookie: owner });
  expect(res.status).toBe(200);
  return (await json<{ entries: Entry[] }>(res)).entries;
}

// the same Member signing in again on another device
async function anotherSession(phone: string) {
  t.advance(MINUTE);
  const ip = freshIp();
  await t.post("club", "/api/club/auth/otp", { body: { phone }, ip });
  const res = await t.post("club", "/api/club/auth/verify", {
    body: { phone, code: await latestCode(pg.db, phone) },
    ip,
  });
  expect(res.status).toBe(200);
  return sessionCookie(res)!;
}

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
    expect((await askCode(owner, phone)).status).toBe(401);
    expect((await changePhone(undefined, phone, "123456")).status).toBe(401);
    expect((await changePhone(m.cookie, phone, "123456", "admin")).status).toBe(403);
    expect((await changePhone(owner, phone, "123456")).status).toBe(401);
    expect(await inbox(pg.db, phone)).toEqual([]);

    await pg.owner.query("UPDATE login SET disabled_at = now() WHERE id = $1", [m.me.id]);
    expect((await askCode(m.cookie, phone)).status).toBe(401);
    expect((await t.get("club", "/api/club/profile", { cookie: m.cookie })).status).toBe(401);
  });
});
