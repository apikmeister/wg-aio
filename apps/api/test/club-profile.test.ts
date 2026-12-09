import { describe, expect, it } from "vitest";
import { authApp, json, signInByOtp } from "./auth-support.js";
import { clubTools } from "./club-support.js";
import type { Profile } from "./club-support.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);
const { owner, profileOf, signedIn, auditOf, anotherSession, mergeInto } = clubTools(t, pg);

const update = (cookie: string | undefined, body: unknown, site: "club" | "admin" = "club") =>
  t.put(site, "/api/club/profile", { cookie, body });

describe("the Customer's Profile", () => {
  it("shows the Customer's name, phone, languages, sign-in details and this session", async () => {
    const m = await signInByOtp(t, pg.db);
    const profile = await profileOf(m.cookie);
    expect(profile).toEqual({
      me: m.me,
      name: "",
      phone: m.phone,
      messageLanguage: "en",
      email: null,
      pendingEmail: null,
      hasPassword: false,
      sessions: [
        {
          id: expect.any(String),
          device: null,
          createdAt: expect.any(String),
          lastSeenAt: expect.any(String),
          current: true,
        },
      ],
    });
  });

  it("saves the name and message language on the Customer, leaving the interface language on the Login", async () => {
    const m = await signInByOtp(t, pg.db);
    const res = await update(m.cookie, { name: "  Farah Test ", messageLanguage: "ms" });
    expect(res.status).toBe(200);
    expect(await json<Profile>(res)).toMatchObject({
      name: "Farah Test",
      messageLanguage: "ms",
      me: { uiLanguage: "en" },
    });
    expect(await profileOf(m.cookie)).toMatchObject({ name: "Farah Test", messageLanguage: "ms" });

    const [entry, ...rest] = await auditOf(m.me.customerId!, "profile.update");
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      actor: { id: m.me.id },
      customer: { id: m.me.customerId },
      target: { type: "customer", id: m.me.customerId },
      before: { name: "", messageLanguage: "en" },
      after: { name: "Farah Test", messageLanguage: "ms" },
    });
  });

  it("audits nothing when nothing changes", async () => {
    const m = await signInByOtp(t, pg.db);
    expect((await update(m.cookie, { messageLanguage: "en" })).status).toBe(200);
    expect(await auditOf(m.me.customerId!, "profile.update")).toEqual([]);
  });

  it("rejects bad input against the contract", async () => {
    const m = await signInByOtp(t, pg.db);
    for (const body of [
      {},
      { name: "   " },
      { name: "x".repeat(101) },
      { messageLanguage: "fr" },
      { uiLanguage: "ms" },
      { name: "Someone", customerId: m.me.customerId },
      { name: "Someone", phone: "+60110000999" },
    ]) {
      const res = await update(m.cookie, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    expect((await profileOf(m.cookie)).name).toBe("");
  });

  it("only ever changes the caller's own Customer", async () => {
    const a = await signInByOtp(t, pg.db);
    const b = await signInByOtp(t, pg.db);
    expect((await update(a.cookie, { name: "Aina Test" })).status).toBe(200);
    expect((await profileOf(b.cookie)).name).toBe("");
  });

  it("is refused with no session, on the admin site, and to a Staff session", async () => {
    const m = await signInByOtp(t, pg.db);
    expect((await t.get("club", "/api/club/profile")).status).toBe(401);
    expect((await update(undefined, { name: "Nobody" })).status).toBe(401);
    expect((await t.get("admin", "/api/club/profile", { cookie: m.cookie })).status).toBe(403);
    expect((await update(m.cookie, { name: "Nobody" }, "admin")).status).toBe(403);
    expect((await t.get("club", "/api/club/profile", { cookie: await owner() })).status).toBe(401);
    expect((await update(await owner(), { name: "Nobody" })).status).toBe(401);
  });
});

const revoke = (cookie: string | undefined, id: string, site: "club" | "admin" = "club") =>
  t.post(site, `/api/club/profile/sessions/${id}/revoke`, { cookie });

describe("the Customer's sessions", () => {
  it("lists every active Member App session, newest first, and ends one", async () => {
    const m = await signInByOtp(t, pg.db);
    const phone = await anotherSession(m.phone, "Phone browser");
    const [newest, oldest] = (await profileOf(m.cookie)).sessions;
    expect([newest, oldest]).toMatchObject([
      { device: "Phone browser", current: false },
      { device: null, current: true },
    ]);

    expect((await revoke(m.cookie, newest!.id)).status).toBe(204);
    expect(await signedIn(phone)).toBe(401);
    expect(await signedIn(m.cookie)).toBe(200);
    expect((await profileOf(m.cookie)).sessions.map((s) => s.id)).toEqual([oldest!.id]);
    const [entry] = await auditOf(m.me.customerId!, "auth.sessions_revoked");
    expect(entry).toMatchObject({
      actor: { id: m.me.id },
      target: { type: "session", id: newest!.id },
      after: { count: 1, reason: "one_session" },
    });
  });

  it("signs out when the current session is ended", async () => {
    const m = await signInByOtp(t, pg.db);
    const [current] = (await profileOf(m.cookie)).sessions;
    const res = await revoke(m.cookie, current!.id);
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toMatch(/__Host-wg_session=;/);
    expect(await signedIn(m.cookie)).toBe(401);
  });

  it("answers 404 for another Customer's session, an ended one, or one that isn't there", async () => {
    const a = await signInByOtp(t, pg.db);
    const b = await signInByOtp(t, pg.db);
    const theirs = (await profileOf(b.cookie)).sessions[0]!.id;
    expect((await revoke(a.cookie, theirs)).status).toBe(404);
    expect(await signedIn(b.cookie)).toBe(200);

    const extra = await anotherSession(a.phone);
    const ended = (await profileOf(extra)).sessions.find((s) => s.current)!.id;
    expect((await revoke(a.cookie, ended)).status).toBe(204);
    expect((await revoke(a.cookie, ended)).status).toBe(404);
    expect((await revoke(a.cookie, "0193b6c0-0000-7000-8000-000000000000")).status).toBe(404);
    expect((await revoke(a.cookie, "not-a-session")).status).toBe(400);
  });

  it("is refused with no session, on the admin site, and to a Staff session", async () => {
    const m = await signInByOtp(t, pg.db);
    const id = (await profileOf(m.cookie)).sessions[0]!.id;
    expect((await revoke(undefined, id)).status).toBe(401);
    expect((await revoke(m.cookie, id, "admin")).status).toBe(403);
    expect((await revoke(await owner(), id)).status).toBe(401);
    expect(await signedIn(m.cookie)).toBe(200);
  });
});

const FIRST = "first password one";
const SECOND = "second password two";
const setPassword = (cookie: string | undefined, body: unknown, site: "club" | "admin" = "club") =>
  t.put(site, "/api/club/profile/password", { cookie, body });

describe("the Customer's password", () => {
  it("sets a first password without a current one, ending every other session", async () => {
    const m = await signInByOtp(t, pg.db);
    const other = await anotherSession(m.phone);
    expect((await setPassword(m.cookie, { newPassword: FIRST })).status).toBe(204);
    expect(await signedIn(other)).toBe(401);
    expect(await signedIn(m.cookie)).toBe(200);
    expect((await profileOf(m.cookie)).hasPassword).toBe(true);

    const [entry] = await auditOf(m.me.customerId!, "auth.password_set");
    expect(entry).toMatchObject({
      actor: { id: m.me.id },
      target: { type: "login", id: m.me.id },
      after: { sessionsRevoked: 1 },
    });
  });

  it("changes it only with the current one", async () => {
    const m = await signInByOtp(t, pg.db);
    expect((await setPassword(m.cookie, { newPassword: FIRST })).status).toBe(204);
    const other = await anotherSession(m.phone);

    const missing = await setPassword(m.cookie, { newPassword: SECOND });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({ type: "/problems/current-password-required" });
    const wrong = await setPassword(m.cookie, { currentPassword: SECOND, newPassword: SECOND });
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ type: "/problems/wrong-password" });
    expect(await signedIn(other)).toBe(200);

    expect((await setPassword(m.cookie, { currentPassword: FIRST, newPassword: SECOND })).status).toBe(204);
    expect(await signedIn(other)).toBe(401);
    expect(await signedIn(m.cookie)).toBe(200);
    expect(await auditOf(m.me.customerId!, "auth.password_change_failed")).toHaveLength(1);
    expect(await auditOf(m.me.customerId!, "auth.password_changed")).toMatchObject([{ after: { sessionsRevoked: 1 } }]);
  });

  it("locks after 5 wrong current passwords", async () => {
    const m = await signInByOtp(t, pg.db);
    await setPassword(m.cookie, { newPassword: FIRST });
    for (let i = 0; i < 5; i++) {
      expect((await setPassword(m.cookie, { currentPassword: SECOND, newPassword: SECOND })).status).toBe(403);
    }
    const locked = await setPassword(m.cookie, { currentPassword: FIRST, newPassword: SECOND });
    expect(locked.status).toBe(429);
    expect(await auditOf(m.me.customerId!, "auth.locked")).toMatchObject([
      { after: { site: "club", scope: "password" } },
    ]);
  });

  it("refuses a weak password and changes nothing", async () => {
    const m = await signInByOtp(t, pg.db);
    for (const [newPassword, message] of [
      ["short one", "too-short"],
      ["1234567890", "common"],
    ]) {
      const res = await setPassword(m.cookie, { newPassword });
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        type: "/problems/weak-password",
        errors: [{ path: "newPassword", message }],
      });
    }
    expect((await profileOf(m.cookie)).hasPassword).toBe(false);
  });

  it("rejects bad input against the contract", async () => {
    const m = await signInByOtp(t, pg.db);
    for (const body of [
      {},
      { newPassword: "" },
      { newPassword: "x".repeat(257) },
      { newPassword: FIRST, loginId: m.me.id },
      { password: FIRST },
    ]) {
      expect((await setPassword(m.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await profileOf(m.cookie)).hasPassword).toBe(false);
  });

  it("is refused with no session, on the admin site, and to a Staff session", async () => {
    const m = await signInByOtp(t, pg.db);
    expect((await setPassword(undefined, { newPassword: FIRST })).status).toBe(401);
    expect((await setPassword(m.cookie, { newPassword: FIRST }, "admin")).status).toBe(403);
    expect((await setPassword(await owner(), { newPassword: FIRST })).status).toBe(401);
    expect((await profileOf(m.cookie)).hasPassword).toBe(false);
  });
});

describe("a Customer record merged into another", () => {
  it("is refused its Profile, sessions and password, and the record kept is untouched", async () => {
    const kept = await signInByOtp(t, pg.db);
    const merged = await signInByOtp(t, pg.db);
    const session = (await profileOf(merged.cookie)).sessions[0]!.id;
    await mergeInto(kept.me.customerId!, merged.me.customerId!);

    expect((await t.get("club", "/api/club/profile", { cookie: merged.cookie })).status).toBe(401);
    expect((await update(merged.cookie, { name: "Merged Test" })).status).toBe(401);
    expect((await revoke(merged.cookie, session)).status).toBe(401);
    expect((await setPassword(merged.cookie, { newPassword: FIRST })).status).toBe(401);
    expect(await profileOf(kept.cookie)).toMatchObject({ name: "", hasPassword: false });
  });
});
