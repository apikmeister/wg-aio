import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import {
  authApp,
  freshIp,
  inbox,
  json,
  makeStaff,
  PASSWORD,
  sessionCookie,
  signInByOtp,
  signInStaff,
} from "./auth-support.js";
import * as s from "../src/db/schema/index.js";
import { useDb } from "./db.js";
import { fakePhone, makeOrg } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
let first: string;
let manager: string;
let branchId: string;

beforeAll(async () => {
  const org = await makeOrg(pg.db);
  branchId = org.branch.id;
  first = await signInStaff(t, (await makeStaff(pg.db, "owner", null)).email!);
  manager = await signInStaff(t, (await makeStaff(pg.db, "branch_manager", branchId)).email!);
});

const adminMe = async (cookie: string) => (await t.get("admin", "/api/admin/auth/me", { cookie })).status;
const signIn = (identifier: string) =>
  t.post("admin", "/api/admin/auth/sign-in", { body: { identifier, password: PASSWORD }, ip: freshIp() });

const loginStatus = async (customerId: string) => {
  const res = await t.get("admin", `/api/admin/customers/${customerId}`, { cookie: first });
  return (await json<{ login: { status: string } }>(res)).login.status;
};

// a Member who is then invited as Staff, so one Login is both, all over HTTP
async function memberWhoIsStaff(role: "owner" | "front_desk") {
  const member = await signInByOtp(t, pg.db);
  const invited = await t.post("admin", "/api/admin/staff", {
    cookie: first,
    body: {
      role,
      branchId: role === "owner" ? null : branchId,
      displayName: "Aina",
      phone: member.phone,
      language: "en",
    },
  });
  expect(invited.status).toBe(201);
  const token = /\/invite\?t=([A-Za-z0-9_-]+)/.exec((await inbox(pg.db, member.phone))[0]!.body)![1];
  const accepted = await t.post("admin", "/api/admin/auth/invite/accept", { body: { token, password: PASSWORD } });
  expect(accepted.status).toBe(204);
  const res = await signIn(member.phone);
  expect(res.status).toBe(200);
  const cookie = sessionCookie(res)!;
  expect(await adminMe(cookie)).toBe(200);
  return { phone: member.phone, customerId: member.me.customerId!, cookie };
}

const mergeAsManager = (survivorId: string, otherId: string) =>
  t.post("admin", "/api/admin/customers/merge", {
    cookie: manager,
    body: { survivorId, otherId, password: PASSWORD, confirmed: true },
  });

async function refusesFor(survivorId: string, staffCustomerId: string) {
  const res = await mergeAsManager(survivorId, staffCustomerId);
  expect(res.status).toBe(409);
  expect((await json<{ blockers: unknown[] }>(res)).blockers).toEqual([
    { reason: "staff_login", customerId: staffCustomerId },
  ]);
}

describe("merging the Customer record of someone who is also Staff", () => {
  for (const role of ["owner", "front_desk"] as const) {
    it(`keeps the admin access of the ${role} when both records have a Login`, async () => {
      const aina = await memberWhoIsStaff(role);
      const second = await signInByOtp(t, pg.db);
      await refusesFor(second.me.customerId!, aina.customerId);
      expect({
        session: await adminMe(aina.cookie),
        signIn: (await signIn(aina.phone)).status,
        disabled: (await loginStatus(aina.customerId)) === "disabled",
      }).toEqual({ session: 200, signIn: 200, disabled: false });
    });
  }

  it("keeps the Owner's admin access when their own record is the one kept", async () => {
    const owner = await memberWhoIsStaff("owner");
    const second = await signInByOtp(t, pg.db);
    expect((await mergeAsManager(owner.customerId, second.me.customerId!)).status).toBe(200);
    expect(await adminMe(owner.cookie)).toBe(200);
    expect((await signIn(owner.phone)).status).toBe(200);
  });

  it("never sends the Owner's admin reset link to a phone the Branch Manager typed in", async () => {
    const owner = await memberWhoIsStaff("owner");
    const spare = fakePhone();
    const made = await t.post("admin", "/api/admin/customers", {
      cookie: manager,
      body: { phone: spare, name: "Spare", messageLanguage: "en" },
    });
    expect(made.status).toBe(201);
    await refusesFor((await json<{ id: string }>(made)).id, owner.customerId);

    const forgot = await t.post("admin", "/api/admin/auth/forgot", { body: { identifier: spare }, ip: freshIp() });
    expect(forgot.status).toBe(202);
    expect((await inbox(pg.db, spare)).some((m) => m.event === "auth.password_reset")).toBe(false);
  });

  it("never puts the other record's email on a Staff Login", async () => {
    const owner = await memberWhoIsStaff("owner");
    const second = await signInByOtp(t, pg.db);
    await pg.db
      .update(s.login)
      .set({ email: "spare@example.test", emailVerifiedAt: new Date() })
      .where(eq(s.login.customerId, second.me.customerId!));
    expect((await mergeAsManager(owner.customerId, second.me.customerId!)).status).toBe(200);
    const [kept] = await pg.db.select().from(s.login).where(eq(s.login.customerId, owner.customerId));
    expect(kept!.email).toBeNull();
  });
});
