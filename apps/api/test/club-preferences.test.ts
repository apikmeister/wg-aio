import { beforeAll, describe, expect, it } from "vitest";
import { authApp, makeStaff, meOf, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";

const pg = useDb();
const t = authApp(pg);

let member: Awaited<ReturnType<typeof signInByOtp>>;

beforeAll(async () => {
  member = await signInByOtp(t, pg.db);
});

const save = (cookie: string | undefined, body: unknown, site: "club" | "admin" = "club") =>
  t.put(site, "/api/club/profile/preferences", { cookie, body });
const me = async (cookie: string) => meOf(await t.get("club", "/api/club/auth/me", { cookie }));

describe("PUT /api/club/profile/preferences", () => {
  it("saves the language and theme to the Member's Login and returns them signed in", async () => {
    const res = await save(member.cookie, { uiLanguage: "zh-CN", theme: "dark" });
    expect(res.status).toBe(200);
    const updated = await meOf(res);
    expect(updated).toEqual({ ...member.me, uiLanguage: "zh-CN", theme: "dark" });
    expect(await me(member.cookie)).toEqual(updated);
  });

  it('follows the phone until a theme is picked, and goes back to it on "system"', async () => {
    const someone = await signInByOtp(t, pg.db);
    expect(someone.me.theme).toBe("system");
    expect((await meOf(await save(someone.cookie, { theme: "dark" }))).theme).toBe("dark");
    expect((await meOf(await save(someone.cookie, { theme: "system" }))).theme).toBe("system");
    const { rows } = await pg.owner.query("SELECT theme FROM login WHERE id = $1", [someone.me.id]);
    expect(rows).toEqual([{ theme: null }]);
  });

  it("audits what changed, from what, against the Member's own Login", async () => {
    const someone = await signInByOtp(t, pg.db);
    expect((await save(someone.cookie, { uiLanguage: "ms" })).status).toBe(200);
    const { rows } = await pg.owner.query(
      `SELECT actor_login_id, customer_id, target_type, target_id, before, after, ip_hash
         FROM audit_log WHERE action = 'profile.update' AND actor_login_id = $1`,
      [someone.me.id],
    );
    expect(rows).toEqual([
      {
        actor_login_id: someone.me.id,
        customer_id: someone.me.customerId,
        target_type: "login",
        target_id: someone.me.id,
        before: { uiLanguage: "en" },
        after: { uiLanguage: "ms" },
        ip_hash: expect.any(String),
      },
    ]);
  });

  it("rejects unknown languages, themes and fields, and a body with nothing to save", async () => {
    const someone = await signInByOtp(t, pg.db);
    for (const body of [
      { uiLanguage: "fr" },
      { uiLanguage: "zh" },
      { theme: "sepia" },
      { uiLanguage: "ms", messageLanguage: "ms" },
      { uiLanguage: "ms", loginId: member.me.id },
      {},
    ]) {
      expect((await save(someone.cookie, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(await me(someone.cookie)).toEqual(someone.me);
  });

  it("audits nothing when nothing changes", async () => {
    const someone = await signInByOtp(t, pg.db);
    const res = await save(someone.cookie, { uiLanguage: "en", theme: "system" });
    expect(res.status).toBe(200);
    expect(await meOf(res)).toEqual(someone.me);
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'profile.update' AND actor_login_id = $1",
      [someone.me.id],
    );
    expect(rows).toEqual([]);
  });

  it("only ever changes the caller's own Login", async () => {
    const a = await signInByOtp(t, pg.db);
    const b = await signInByOtp(t, pg.db);
    expect((await save(a.cookie, { theme: "dark" })).status).toBe(200);
    expect(await me(b.cookie)).toEqual(b.me);
  });

  it("is refused with no session, on the admin site, and to Staff signed in on the admin side", async () => {
    expect((await save(undefined, { uiLanguage: "ms" })).status).toBe(401);
    expect((await save(member.cookie, { uiLanguage: "ms" }, "admin")).status).toBe(403);
    const owner = await makeStaff(pg.db, "owner", null);
    const staff = await signInStaff(t, owner.email!);
    expect((await save(staff, { uiLanguage: "ms" })).status).toBe(401);
    expect((await save(staff, { uiLanguage: "ms" }, "admin")).status).toBe(403);
    const { rows } = await pg.owner.query("SELECT ui_language FROM login WHERE id = $1", [owner.id]);
    expect(rows).toEqual([{ ui_language: "en" }]);
  });
});
