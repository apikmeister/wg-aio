import { describe, expect, it } from "vitest";
import type { z } from "zod";
import type { AuditEntryView, ClubReferral, ClubVerified } from "@wg/contract";
import { freshIp, json, latestCode, MINUTE, overHttp, sessionCookie } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { fakePhone } from "./fixtures.js";
import { config } from "./support.js";

const pg = useDb();
const t = gatedApp(pg);
const { staff, makeClubCustomer, makeJob } = billingWorld(pg, t);
const { pointsOf } = overHttp(t);

type Referral = z.infer<typeof ClubReferral>;
type Verified = z.infer<typeof ClubVerified>;
type Entry = z.infer<typeof AuditEntryView>;
type Given = { code: string; via: "link" | "code_at_signup" };

const referralOf = async (who: Cookie) => {
  const res = await t.get("club", "/api/club/referral", { cookie: who.cookie });
  expect(res.status).toBe(200);
  return json<Referral>(res);
};

// signs in by code, signing up when the phone is new, with a Referral code
async function signInWith(phone: string, referral?: Given) {
  t.advance(MINUTE);
  const ip = freshIp();
  await t.post("club", "/api/club/auth/otp", { body: { phone }, ip });
  const code = await latestCode(pg.db, phone);
  const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code, referral }, ip });
  expect(res.status).toBe(200);
  const me = await json<Verified>(res);
  return { phone, cookie: sessionCookie(res)!, customerId: me.customerId!, me };
}

// a Ready Fine Polish + Ceramic Coating, RM1,050 with RM100 already paid, settled at the counter and collected
async function collectFirstJob(m: { customerId: string }) {
  const job = await makeJob({ customerId: m.customerId, step: "ready" });
  const bill = await t.get("admin", `/api/admin/jobs/${job.id}/bill`, { cookie: staff.desk.cookie });
  const due = (await json<{ bill: { amountDueSen: number } }>(bill)).bill.amountDueSen;
  const paid = await t.post("admin", `/api/admin/jobs/${job.id}/counter-checkout`, {
    cookie: staff.desk.cookie,
    body: { points: 0, payments: [{ method: "duitnow_qr", amountSen: due }] },
  });
  expect(paid.status).toBe(201);
  expect((await t.post("admin", `/api/admin/jobs/${job.id}/collect`, { cookie: staff.desk.cookie })).status).toBe(200);
}

async function auditOf(customerId: string, action: string) {
  const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
    cookie: staff.owner.cookie,
  });
  expect(res.status).toBe(200);
  return (await json<{ entries: Entry[] }>(res)).entries;
}

const codeOf = async (m: ClubCustomer) => (await referralOf(m)).code;

describe("the Referral page", () => {
  it("shows the Customer's code and their link on the public site", async () => {
    const m = await makeClubCustomer();
    const mine = await referralOf(m);
    expect(mine).toEqual({
      code: expect.stringMatching(/^[A-HJ-NP-Z2-9]{8}$/),
      link: `${config.origins.root}/?ref=${mine.code}`,
      referredBy: null,
      joined: [],
      pointsEarned: 0,
    });
  });

  it("is refused with no session, on the admin site and to a Staff session, and takes no query", async () => {
    const m = await makeClubCustomer();
    expect((await t.get("club", "/api/club/referral")).status).toBe(401);
    expect((await t.get("admin", "/api/club/referral", { cookie: m.cookie })).status).toBe(403);
    expect((await t.get("club", "/api/club/referral", { cookie: staff.owner.cookie })).status).toBe(401);
    expect((await t.get("club", `/api/club/referral?customerId=${m.customerId}`, { cookie: m.cookie })).status).toBe(
      400,
    );
  });
});

describe("a Referral code at sign-up", () => {
  it("pays both Customers 300 Pending Points when the new Customer's first Job is Collected", async () => {
    const friend = await makeClubCustomer();
    await t.put("club", "/api/club/profile", { cookie: friend.cookie, body: { name: "Farah Test" } });
    const code = await codeOf(friend);

    const newcomer = await signInWith(fakePhone(), { code: code.toLowerCase(), via: "link" });
    expect(newcomer.me.referral).toBe("applied");
    await t.put("club", "/api/club/profile", { cookie: newcomer.cookie, body: { name: "Aina Test" } });
    expect((await referralOf(newcomer)).referredBy).toEqual({ name: "Farah Test" });
    expect(await referralOf(friend)).toMatchObject({
      joined: [{ name: "Aina Test", status: "waiting_first_job", points: 0, joinedAt: expect.any(String) }],
      pointsEarned: 0,
    });
    expect(await auditOf(newcomer.customerId, "referral.captured")).toMatchObject([
      { actor: { id: newcomer.me.id }, target: { type: "referral" }, after: { via: "link" } },
    ]);

    await collectFirstJob(newcomer);
    // Pending for 7 days, like the Job's own Points
    expect((await pointsOf(friend)).pending).toEqual([{ points: 300, availableAt: myt("2026-12-19 08:01") }]);
    expect((await pointsOf(friend)).movements.map((m) => [m.category, m.points])).toEqual([["referral_referrer", 300]]);
    expect((await pointsOf(newcomer)).movements.map((m) => [m.category, m.points])).toEqual([
      ["referral_new", 300],
      ["job_payment", 1050],
    ]);
    expect(await referralOf(friend)).toMatchObject({
      joined: [{ name: "Aina Test", status: "rewarded", points: 300 }],
      pointsEarned: 300,
    });
  });

  it("refuses the Customer's own code, a second referrer and a code after the first Job, never the sign-in", async () => {
    const friend = await makeClubCustomer();
    const other = await makeClubCustomer();

    const self = await signInWith(friend.phone, { code: await codeOf(friend), via: "code_at_signup" });
    expect(self.me.referral).toBe("own-code");

    const newcomer = await signInWith(fakePhone(), { code: await codeOf(friend), via: "code_at_signup" });
    expect(newcomer.me.referral).toBe("applied");
    const second = await signInWith(newcomer.phone, { code: await codeOf(other), via: "link" });
    expect(second.me.referral).toBe("already-referred");
    expect((await referralOf(newcomer)).referredBy).toEqual({ name: null });

    const regular = await makeClubCustomer();
    await collectFirstJob(regular);
    const late = await signInWith(regular.phone, { code: await codeOf(other), via: "code_at_signup" });
    expect(late.me.referral).toBe("after-first-job");

    const unknown = await signInWith(fakePhone(), { code: "ZZZZZZZZ", via: "code_at_signup" });
    expect(unknown.me.referral).toBe("unknown-code");
    expect((await referralOf(unknown)).referredBy).toBeNull();

    expect((await referralOf(friend)).joined).toHaveLength(1);
    expect((await referralOf(other)).joined).toEqual([]);
    expect((await referralOf(regular)).referredBy).toBeNull();
    expect(await auditOf(regular.customerId, "referral.captured")).toEqual([]);
  });

  it("says nothing about a Referral when no code is given", async () => {
    const plain = await signInWith(fakePhone());
    expect(plain.me).not.toHaveProperty("referral");
  });

  it("rejects a malformed Referral code against the contract, before the sign-in code is used", async () => {
    const phone = fakePhone();
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, ip });
    const code = await latestCode(pg.db, phone);
    for (const referral of [
      { code: "SHORT", via: "link" },
      { code: "ABCD-EFG", via: "link" },
      { code: "ABCDEFGH", via: "front_desk" },
      { code: "ABCDEFGH" },
      { code: "ABCDEFGH", via: "link", referrerId: staff.owner.id },
    ]) {
      const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code, referral }, ip });
      expect(res.status, JSON.stringify(referral)).toBe(400);
    }
    const res = await t.post("club", "/api/club/auth/verify", { body: { phone, code }, ip });
    expect(res.status).toBe(200);
  });
});
