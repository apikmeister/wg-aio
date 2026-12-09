import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { eq } from "drizzle-orm";
import type { ClubReferral, ClubVerified } from "@wg/contract";
import * as s from "../src/db/schema/index.js";
import { freshIp, json, latestCode, MINUTE, overHttp, sessionCookie } from "./auth-support.js";
import type { Cookie } from "./auth-support.js";
import { billingWorld, myt } from "./billing.js";
import type { ClubCustomer } from "./billing.js";
import { useDb } from "./db.js";
import { gatedApp } from "./demo-support.js";
import { clubTools } from "./club-support.js";
import { fakePhone, makeCustomer } from "./fixtures.js";
import { config } from "./support.js";

const pg = useDb();
const t = gatedApp(pg);
const { staff, makeClubCustomer, makeJob } = billingWorld(pg, t);
const { pointsOf } = overHttp(t);
const { auditOf, mergeInto } = clubTools(t, pg);

type Referral = z.infer<typeof ClubReferral>;
type Verified = z.infer<typeof ClubVerified>;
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

  it("is refused to a record merged into another", async () => {
    const kept = await makeClubCustomer();
    const merged = await makeClubCustomer();
    await mergeInto(kept.customerId, merged.customerId);
    expect((await t.get("club", "/api/club/referral", { cookie: merged.cookie })).status).toBe(401);
  });
});

describe("a Referral code at sign-up", () => {
  it("pays both Customers 300 Pending Points when the new Customer's first Job is Collected", async () => {
    const referrer = await makeClubCustomer();
    await t.put("club", "/api/club/profile", { cookie: referrer.cookie, body: { name: "Farah Test" } });
    const code = await codeOf(referrer);

    const newCustomer = await signInWith(fakePhone(), { code: code.toLowerCase(), via: "link" });
    expect(newCustomer.me.referral).toBe("applied");
    await t.put("club", "/api/club/profile", { cookie: newCustomer.cookie, body: { name: "Aina Test" } });
    expect((await referralOf(newCustomer)).referredBy).toEqual({ name: "Farah Test" });
    expect(await referralOf(referrer)).toMatchObject({
      joined: [{ name: "Aina Test", status: "waiting_first_job", points: 0, joinedAt: expect.any(String) }],
      pointsEarned: 0,
    });
    expect(await auditOf(newCustomer.customerId, "referral.captured")).toMatchObject([
      { actor: { id: newCustomer.me.id }, target: { type: "referral" }, after: { via: "link" } },
    ]);

    await collectFirstJob(newCustomer);
    // Pending for 7 days, like the Job's own Points
    expect((await pointsOf(referrer)).pending).toEqual([{ points: 300, availableAt: myt("2026-12-19 08:01") }]);
    expect((await pointsOf(referrer)).movements.map((m) => [m.category, m.points])).toEqual([
      ["referral_referrer", 300],
    ]);
    expect((await pointsOf(newCustomer)).movements.map((m) => [m.category, m.points])).toEqual([
      ["referral_new", 300],
      ["job_payment", 1050],
    ]);
    expect(await referralOf(referrer)).toMatchObject({
      joined: [{ name: "Aina Test", status: "rewarded", points: 300 }],
      pointsEarned: 300,
    });
  });

  it("takes a code only at sign-up, so two Customers can't sign in again with each other's", async () => {
    const a = await makeClubCustomer();
    const b = await makeClubCustomer();
    const fromA = await signInWith(a.phone, { code: await codeOf(b), via: "code_at_signup" });
    const fromB = await signInWith(b.phone, { code: await codeOf(a), via: "link" });
    expect([fromA.me.referral, fromB.me.referral]).toEqual(["not-at-signup", "not-at-signup"]);
    for (const m of [a, b]) {
      expect(await referralOf(m)).toMatchObject({ referredBy: null, joined: [] });
      expect(await auditOf(m.customerId, "referral.captured")).toEqual([]);
    }
  });

  it("refuses, when a Walk-in claims their record, their own code, a second referrer or a code after the first Job", async () => {
    const referrer = await makeClubCustomer();
    const code = await codeOf(referrer);

    const own = await makeCustomer(pg.db);
    expect((await signInWith(own.phone, { code: own.referralCode, via: "code_at_signup" })).me.referral).toBe(
      "own-code",
    );

    // Front Desk can't take a code at registration yet, so that Referral is written straight in
    const referred = await makeCustomer(pg.db);
    const first = await makeCustomer(pg.db);
    await pg.db.insert(s.referral).values({
      referrerCustomerId: first.id,
      newCustomerId: referred.id,
      capturedVia: "front_desk",
      status: "waiting_first_job",
    });
    await pg.db.update(s.customer).set({ referredByCustomerId: first.id }).where(eq(s.customer.id, referred.id));
    expect((await signInWith(referred.phone, { code, via: "link" })).me.referral).toBe("already-referred");

    const regular = await makeCustomer(pg.db);
    await collectFirstJob({ customerId: regular.id });
    const late = await signInWith(regular.phone, { code, via: "code_at_signup" });
    expect(late.me.referral).toBe("after-first-job");
    expect((await referralOf(late)).referredBy).toBeNull();

    const unknown = await signInWith(fakePhone(), { code: "ZZZZZZZZ", via: "code_at_signup" });
    expect(unknown.me.referral).toBe("unknown-code");
    expect((await referralOf(unknown)).referredBy).toBeNull();
    expect((await referralOf(referrer)).joined).toEqual([]);
  });

  it("refuses a code from the same phone, even one kept on a record merged into the Customer's", async () => {
    const kept = await makeCustomer(pg.db);
    const merged = await makeCustomer(pg.db, { mergedIntoId: kept.id });
    // a merged record's phone signs in to the record it was merged into
    const viaOld = await signInWith(merged.phone, { code: merged.referralCode, via: "code_at_signup" });
    expect(viaOld.me).toMatchObject({ customerId: kept.id, referral: "own-code" });
    const again = await makeCustomer(pg.db);
    const gone = await makeCustomer(pg.db, { mergedIntoId: again.id });
    expect((await signInWith(gone.phone, { code: again.referralCode, via: "link" })).me.referral).toBe("own-code");
    expect(await referralOf(viaOld)).toMatchObject({ referredBy: null });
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
