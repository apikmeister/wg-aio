import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { routes } from "@wg/contract";
import { authApp, DAY, freshIp, makeStaff, MINUTE, PASSWORD, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { accessCookie, both, DEMO, demoApp, enter } from "./demo-support.js";

const pg = useDb();
const t = demoApp(pg);

const sha256 = (s: string) => createHash("sha256").update(s).digest();
const tokenOf = (cookie: string) => cookie.split("=")[1]!;
const accessCheck = (site: "root" | "club" | "admin", cookie?: string, app = t) =>
  app.post(site, "/api/demo/access-check", { cookie });

const demoRoutes = routes.filter((r) => r.path.startsWith("/api/demo/"));
const pathOf = (path: string) => path.replace("{id}", "0193b6c0-0000-7000-8000-000000000000");

describe("Demo Mode off", () => {
  const off = authApp(pg);

  it("answers 404 on every /api/demo route", async () => {
    expect(demoRoutes.length).toBeGreaterThanOrEqual(9);
    for (const route of demoRoutes) {
      const res = await (route.method === "get" ? off.get : off.post)("root", pathOf(route.path), {
        body: route.method === "get" ? undefined : {},
      });
      expect(res.status, `${route.method} ${route.path}`).toBe(404);
    }
  });

  it("doesn't put the access gate in front of anything else", async () => {
    const res = await off.post("club", "/api/club/auth/otp", { body: { phone: "+60110000" + "9001" } });
    expect(res.status).toBe(202);
  });
});

describe("the Access Code gate", () => {
  it("refuses every /api area without an access cookie, a staff session included", async () => {
    const gated = demoRoutes.filter((r) => !["/api/demo/enter", "/api/demo/hop/redeem"].includes(r.path));
    for (const route of gated) {
      const res = await (route.method === "get" ? t.get : t.post)("root", pathOf(route.path), {
        body: route.method === "get" ? undefined : {},
      });
      expect(res.status, `${route.method} ${route.path}`).toBe(403);
    }
    expect((await t.post("club", "/api/club/auth/otp", { body: { phone: "+601100009002" } })).status).toBe(403);
    expect((await t.get("root", "/api/public/catalogue")).status).toBe(403);

    // a real admin session doesn't stand in for the access cookie
    const staff = await makeStaff(pg.db, "owner", null);
    const admin = await enter(t, "admin");
    const signIn = { identifier: staff.email!, password: PASSWORD };
    expect((await t.post("admin", "/api/admin/auth/sign-in", { body: signIn })).status).toBe(403);
    const session = sessionCookie(await t.post("admin", "/api/admin/auth/sign-in", { body: signIn, cookie: admin }));
    expect((await t.get("admin", "/api/admin/auth/me", { cookie: both(admin, session) })).status).toBe(200);
    expect((await t.get("admin", "/api/admin/auth/me", { cookie: session })).status).toBe(403);
  });

  it("sets a 30-day access cookie for the right code and stores only the token's hash", async () => {
    const res = await t.post("root", "/api/demo/enter", { body: { code: DEMO.accessCode }, ip: freshIp() });
    expect(res.status).toBe(204);
    const header = res.headers.get("set-cookie")!;
    expect(header).toMatch(/__Host-wg_access=/);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/Secure/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).toMatch(/Path=\//);
    expect(header).toMatch(/Max-Age=2592000/);

    const cookie = accessCookie(res)!;
    const { rows } = await pg.owner.query("SELECT * FROM access_token WHERE token_hash = $1", [
      sha256(tokenOf(cookie)),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].site).toBe("root");
    expect(rows[0].expires_at).toEqual(new Date(t.now().getTime() + 30 * DAY));
    const everything = JSON.stringify((await pg.owner.query("SELECT * FROM access_token")).rows);
    expect(everything).not.toContain(DEMO.accessCode);
    expect(everything).not.toContain(tokenOf(cookie));

    expect((await accessCheck("root", cookie)).status).toBe(204);
  });

  it("gives the same answer for every wrong code and locks an IP out after 10", async () => {
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const res = await t.post("root", "/api/demo/enter", { body: { code: `wrong-${i}` }, ip });
      expect(res.status).toBe(401);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    const locked = await t.post("root", "/api/demo/enter", { body: { code: DEMO.accessCode }, ip });
    expect(locked.status).toBe(429);
    expect(accessCookie(locked)).toBeUndefined();
    // another IP is unaffected
    expect((await t.post("root", "/api/demo/enter", { body: { code: DEMO.accessCode }, ip: freshIp() })).status).toBe(
      204,
    );
  });

  it("runs on real time: the cookie dies after 30 days, whatever the Demo Clock does", async () => {
    const cookie = await enter(t);
    await pg.owner.query(
      "INSERT INTO demo_state (id, clock_offset_ms) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET clock_offset_ms = $1",
      [90 * DAY],
    );
    try {
      expect((await accessCheck("root", cookie)).status).toBe(204);
      t.advance(30 * DAY - MINUTE);
      expect((await accessCheck("root", cookie)).status).toBe(204);
      t.advance(MINUTE);
      expect((await accessCheck("root", cookie)).status).toBe(403);
    } finally {
      await pg.owner.query("UPDATE demo_state SET clock_offset_ms = 0");
    }
  });

  it("locks everyone out when the Access Code changes", async () => {
    const cookie = await enter(t);
    const changed = demoApp(pg, { accessCode: "a-brand-new-access-code" });
    expect((await accessCheck("root", cookie, changed)).status).toBe(403);
    expect((await accessCheck("root", cookie)).status).toBe(204);
  });

  it("binds a cookie to the site it was set on", async () => {
    const root = await enter(t, "root");
    expect((await accessCheck("club", root)).status).toBe(403);
    expect((await accessCheck("admin", root)).status).toBe(403);
    const club = await enter(t, "club");
    expect((await accessCheck("club", club)).status).toBe(204);
  });

  it("refuses a made-up cookie", async () => {
    expect((await accessCheck("root", "__Host-wg_access=not-a-real-token-at-all-not-at-all")).status).toBe(403);
  });

  it("rejects unknown fields and bad input", async () => {
    const extra = await t.post("root", "/api/demo/enter", { body: { code: DEMO.accessCode, admin: true } });
    expect(extra.status).toBe(400);
    expect((await t.post("root", "/api/demo/enter", { body: { code: "" } })).status).toBe(400);
    const cookie = await enter(t);
    expect((await t.post("root", "/api/demo/hop", { body: { site: "evil" }, cookie })).status).toBe(400);
    expect((await t.post("root", "/api/demo/hop", { body: { site: "club", x: 1 }, cookie })).status).toBe(400);
  });
});

describe("hopping between sites", () => {
  const hop = async (cookie: string, site: "root" | "club" | "admin", from: "root" | "club" | "admin" = "root") => {
    const res = await t.post(from, "/api/demo/hop", { body: { site }, cookie });
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; expiresInSeconds: number };
  };
  const redeem = (site: "root" | "club" | "admin", token: string) =>
    t.post(site, "/api/demo/hop/redeem", { body: { token } });

  it("carries access to another site with a one-use token", async () => {
    const root = await enter(t);
    const { token, expiresInSeconds } = await hop(root, "club");
    expect(expiresInSeconds).toBe(60);

    const res = await redeem("club", token);
    expect(res.status).toBe(204);
    const club = accessCookie(res)!;
    expect((await accessCheck("club", club)).status).toBe(204);
    expect((await redeem("club", token)).status).toBe(401);
  });

  it("needs access to issue one", async () => {
    expect((await t.post("root", "/api/demo/hop", { body: { site: "club" } })).status).toBe(403);
  });

  it("only works on the site it was issued for", async () => {
    const { token } = await hop(await enter(t), "admin");
    expect((await redeem("club", token)).status).toBe(401);
    expect((await redeem("root", token)).status).toBe(401);
    expect((await redeem("admin", token)).status).toBe(204);
  });

  it("lasts 60 seconds of real time", async () => {
    const { token } = await hop(await enter(t), "club");
    t.advance(61_000);
    expect((await redeem("club", token)).status).toBe(401);
  });

  it("stores only the token's hash", async () => {
    const { token } = await hop(await enter(t), "admin");
    const { rows } = await pg.owner.query("SELECT * FROM auth_token WHERE kind = 'site_hop'");
    expect(JSON.stringify(rows)).not.toContain(token);
  });
});
