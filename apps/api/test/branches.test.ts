import { beforeAll, describe, expect, it } from "vitest";
import { createDemoReset } from "../src/demo/reset.js";
import type { DemoReset } from "../src/demo/reset.js";
import { freshIp, latestCode, sessionCookie } from "./auth-support.js";
import { useDb } from "./db.js";
import { both, DEMO, demoApp, enter } from "./demo-support.js";
import { memoryStorage } from "./memory-storage.js";
import { config } from "./support.js";

const pg = useDb();
let resetService: DemoReset;
const t = demoApp(pg, {}, () => ({ demoReset: (ctx) => resetService(ctx), storage: memoryStorage().storage }));

type Branch = { id: string; code: string; name: { en: string; ms?: string; "zh-CN"?: string }; doesFilm: boolean };

let access: { root: string; club: string; admin: string };
let all: Branch[];

async function staff(key: string) {
  const res = await t.post("admin", "/api/admin/auth/sign-in", {
    body: { identifier: `${key}@example.test`, password: DEMO.personaPassword },
    cookie: access.admin,
    ip: freshIp(),
  });
  expect(res.status).toBe(200);
  return both(access.admin, sessionCookie(res));
}

const branches = (cookie: string | undefined, site: "admin" | "club" | "root" = "admin", query = "") =>
  t.get(site, `/api/admin/branches${query}`, { cookie });

async function read(key: string) {
  const res = await branches(await staff(key));
  expect(res.status).toBe(200);
  return ((await res.json()) as { branches: Branch[] }).branches;
}

beforeAll(async () => {
  resetService = createDemoReset({
    databaseUrl: pg.resetUrl,
    personaPassword: DEMO.personaPassword,
    ipSalt: config.ipHashSalt,
    authSecret: config.authSecret,
    realNow: () => t.now(),
  });
  access = { root: await enter(t, "root"), club: await enter(t, "club"), admin: await enter(t, "admin") };
  expect((await t.post("root", "/api/demo/reset", { body: { confirm: "RESET" }, cookie: access.root })).status).toBe(
    200,
  );
  const { rows } = await pg.owner.query<Branch>(
    `SELECT id, code, name, does_film AS "doesFilm" FROM branch ORDER BY name->>'en'`,
  );
  all = rows;
}, 180_000);

describe("GET /api/admin/branches", () => {
  it("gives the Owner and Sales every Branch, named in each language", async () => {
    expect(all.map((b) => b.name.en)).toEqual(["Cheras", "Kota Damansara", "Old Klang Road"]);
    for (const key of ["owner", "marcus"]) expect(await read(key)).toEqual(all);
    for (const b of await read("owner")) expect(Object.keys(b.name).sort()).toEqual(["en", "ms", "zh-CN"]);
  });

  it("says which Branches do PPF and window film", async () => {
    const film = (await read("owner")).map((b) => [b.name.en, b.doesFilm]);
    expect(film).toEqual([
      ["Cheras", true],
      ["Kota Damansara", true],
      ["Old Klang Road", false],
    ]);
  });

  it("gives Branch staff their own Branch only", async () => {
    const own = (code: string) => all.filter((b) => b.code === code);
    for (const key of ["siewling", "nadia", "weijie"]) expect(await read(key)).toEqual(own("chr"));
    for (const key of ["farid", "joanne", "syafiq"]) expect(await read(key)).toEqual(own("kd"));
    expect(await read("kavitha")).toEqual(own("okr"));
  });

  it("is refused with no session, a club session, and on the club or root site", async () => {
    expect((await branches(access.admin)).status).toBe(401);

    const phone = "+601100001001";
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, cookie: access.club, ip });
    const verified = await t.post("club", "/api/club/auth/verify", {
      body: { phone, code: await latestCode(pg.db, phone) },
      cookie: access.club,
      ip,
    });
    expect(verified.status).toBe(200);
    expect((await branches(both(access.admin, sessionCookie(verified)))).status).toBe(401);
    expect((await branches(both(access.club, sessionCookie(verified)), "club")).status).toBe(403);

    const owner = await staff("owner");
    expect((await branches(both(access.club, owner), "club")).status).toBe(403);
    expect((await branches(both(access.root, owner), "root")).status).toBe(403);
  });

  it("takes no query fields", async () => {
    expect((await branches(await staff("owner"), "admin", "?all=true")).status).toBe(400);
  });
});
