import { describe, expect, it } from "vitest";
import { authApp, freshIp, inbox, latestCode, meOf, MINUTE, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeCustomer } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

const askCode = (phone: string, ip = freshIp()) => t.post("club", "/api/club/auth/otp", { body: { phone }, ip });

describe("asking for a sign-in code", () => {
  it("sends a 6-digit code by SMS to the Dev Inbox", async () => {
    const phone = fakePhone();
    const res = await askCode(phone);
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ resendInSeconds: 60 });
    const [msg] = await inbox(pg.db, phone);
    expect(msg).toMatchObject({ channel: "sms", event: "auth.otp" });
    expect(msg!.body).toMatch(/\b\d{6}\b/);
  });

  it("answers the same, in about the same time, for known and unknown phones", async () => {
    const timings = { known: [] as number[], unknown: [] as number[] };
    const bodies = new Set<string>();
    for (let i = 0; i < 6; i++) {
      for (const kind of ["known", "unknown"] as const) {
        const phone = kind === "known" ? (await makeCustomer(pg.db)).phone : fakePhone();
        const start = performance.now();
        const res = await askCode(phone);
        timings[kind].push(performance.now() - start);
        bodies.add(`${res.status} ${await res.text()}`);
      }
    }
    expect(bodies.size).toBe(1);
    const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
    const [k, u] = [median(timings.known), median(timings.unknown)];
    expect(Math.min(k, u) / Math.max(k, u)).toBeGreaterThan(0.7);
  });

  it("makes you wait 60 seconds before another code", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const again = await askCode(phone);
    expect(again.status).toBe(429);
    expect(await again.json()).toMatchObject({ type: "/problems/too-soon", retryAfterSeconds: 60 });
    t.advance(MINUTE);
    expect((await askCode(phone)).status).toBe(202);
  });

  it("sends at most 5 codes per phone per hour", async () => {
    const phone = fakePhone();
    for (let i = 0; i < 5; i++) {
      expect((await askCode(phone)).status).toBe(202);
      t.advance(MINUTE);
    }
    expect((await askCode(phone)).status).toBe(429);
    t.advance(56 * MINUTE);
    expect((await askCode(phone)).status).toBe(202);
  });

  it("refuses a phone that isn't E.164 and unknown fields", async () => {
    expect((await askCode("0123456789")).status).toBe(400);
    const extra = await t.post("club", "/api/club/auth/otp", { body: { phone: fakePhone(), admin: true } });
    expect(extra.status).toBe(400);
  });

  it("is only on the club site", async () => {
    const res = await t.post("admin", "/api/club/auth/otp", { body: { phone: fakePhone() } });
    expect(res.status).toBe(403);
  });
});

describe("checking a sign-in code", () => {
  const verify = (phone: string, code: string, ip = freshIp()) =>
    t.post("club", "/api/club/auth/verify", { body: { phone, code }, ip });

  it("signs up an unknown phone as a new Silver Customer with a session for club", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const res = await verify(phone, await latestCode(pg.db, phone));
    expect(res.status).toBe(200);
    const me = await meOf(res);
    expect(me).toMatchObject({ site: "club", staff: null, uiLanguage: "en" });
    const { rows } = await pg.owner.query("SELECT tier, phone FROM customer WHERE id = $1", [me.customerId]);
    expect(rows[0]).toEqual({ tier: "silver", phone });
  });

  it("sets a host-only, HttpOnly, Secure, SameSite=Lax session cookie", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const res = await verify(phone, await latestCode(pg.db, phone));
    const cookie = res.headers.get("set-cookie")!;
    expect(cookie).toMatch(/^__Host-wg_session=[A-Za-z0-9_-]{43};/);
    expect(cookie).toMatch(/; Path=\//);
    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; Secure/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).not.toMatch(/Domain=/i);
  });

  it("claims the existing Customer with that phone", async () => {
    const customer = await makeCustomer(pg.db, { pointsBalance: 1240 });
    await askCode(customer.phone);
    const res = await verify(customer.phone, await latestCode(pg.db, customer.phone));
    expect((await meOf(res)).customerId).toBe(customer.id);
  });

  it("signs the same Login in again on a later visit", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const first = await meOf(await verify(phone, await latestCode(pg.db, phone)));
    t.advance(MINUTE);
    await askCode(phone);
    const second = await meOf(await verify(phone, await latestCode(pg.db, phone)));
    expect(second.id).toBe(first.id);
  });

  it("counts down the attempts left on a wrong code", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const code = await latestCode(pg.db, phone);
    const wrong = code === "000000" ? "111111" : "000000";
    const res = await verify(phone, wrong);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ type: "/problems/wrong-code", attemptsLeft: 2 });
  });

  it("fails the 4th attempt even with the right code", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const code = await latestCode(pg.db, phone);
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 3; i++) await verify(phone, wrong);
    const res = await verify(phone, code);
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ attemptsLeft: 0 });
    expect(sessionCookie(res)).toBeUndefined();
  });

  it("expires a code after 5 minutes", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const code = await latestCode(pg.db, phone);
    t.advance(5 * MINUTE + 1000);
    expect((await verify(phone, code)).status).toBe(401);
  });

  it("locks the phone after 5 wrong codes, across codes", async () => {
    const phone = fakePhone();
    const wrongFor = (code: string) => (code === "000000" ? "111111" : "000000");
    await askCode(phone);
    let code = await latestCode(pg.db, phone);
    for (let i = 0; i < 3; i++) await verify(phone, wrongFor(code));
    t.advance(MINUTE);
    await askCode(phone);
    code = await latestCode(pg.db, phone);
    for (let i = 0; i < 2; i++) await verify(phone, wrongFor(code));
    t.advance(MINUTE);
    await askCode(phone);
    const res = await verify(phone, await latestCode(pg.db, phone));
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ type: "/problems/locked" });
  });

  it("uses a code only once", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const code = await latestCode(pg.db, phone);
    expect((await verify(phone, code)).status).toBe(200);
    expect((await verify(phone, code)).status).toBe(401);
  });

  it("only takes the newest code", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const old = await latestCode(pg.db, phone);
    t.advance(MINUTE);
    await askCode(phone);
    const fresh = await latestCode(pg.db, phone);
    if (old !== fresh) expect((await verify(phone, old)).status).toBe(401);
    expect((await verify(phone, fresh)).status).toBe(200);
  });

  it("gives the same answer for a phone that never asked for a code", async () => {
    const res = await verify(fakePhone(), "123456");
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ type: "/problems/wrong-code", attemptsLeft: 0 });
  });

  it("refuses a code that isn't 6 digits", async () => {
    expect((await verify(fakePhone(), "12345")).status).toBe(400);
    expect((await verify(fakePhone(), "12345a")).status).toBe(400);
  });

  it("refuses a Login that has been disabled", async () => {
    const phone = fakePhone();
    await askCode(phone);
    const me = await meOf(await verify(phone, await latestCode(pg.db, phone)));
    await pg.owner.query("UPDATE login SET disabled_at = now() WHERE id = $1", [me.id]);
    t.advance(MINUTE);
    await askCode(phone);
    const res = await verify(phone, await latestCode(pg.db, phone));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ type: "/problems/wrong-code" });
  });
});
