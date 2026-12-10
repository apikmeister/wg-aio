import { beforeAll, describe, expect, it } from "vitest";
import * as s from "../src/db/schema/index.js";
import { authApp, makeStaff, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeOrg } from "./fixtures.js";
import type { Org } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);

let org: Org;
let member: string;
const KD_PHONE = fakePhone();

beforeAll(async () => {
  org = await makeOrg(pg.db);
  await pg.db.insert(s.branch).values({
    companyId: org.company.id,
    code: "kd",
    name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
    address: { en: "Jalan Test" },
    phone: KD_PHONE,
    appointmentRecommended: true,
    doesFilm: false,
  });
  member = (await signInByOtp(t, pg.db)).cookie;
});

const branches = (cookie: string | undefined, site: "club" | "admin" | "root" = "club", query = "") =>
  t.get(site, `/api/club/branches${query}`, { cookie });

describe("GET /api/club/branches", () => {
  it("lists every Branch to book at, named in each language", async () => {
    const res = await branches(member);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      branches: [
        {
          id: org.branch.id,
          code: org.branch.code,
          name: { en: "Cheras" },
          appointmentRecommended: false,
          doesFilm: true,
          phone: org.branch.phone,
          whatsapp: org.branch.phone,
        },
        {
          id: expect.any(String),
          code: "kd",
          name: { en: "Kota Damansara", ms: "Kota Damansara", "zh-CN": "哥打白沙罗" },
          appointmentRecommended: true,
          doesFilm: false,
          phone: KD_PHONE,
          whatsapp: KD_PHONE,
        },
      ],
    });
  });

  it("is refused with no session, on the admin site and on the root site", async () => {
    expect((await branches(undefined)).status).toBe(401);
    expect((await branches(member, "admin")).status).toBe(403);
    expect((await branches(member, "root")).status).toBe(403);
  });

  it("is refused to Staff, who sign in on the admin side", async () => {
    const owner = await makeStaff(pg.db, "owner", null);
    const cookie = await signInStaff(t, owner.email!);
    expect((await branches(cookie)).status).toBe(401);
    expect((await branches(cookie, "admin")).status).toBe(403);
  });

  it("takes no query fields", async () => {
    expect((await branches(member, "club", "?all=true")).status).toBe(400);
  });
});
