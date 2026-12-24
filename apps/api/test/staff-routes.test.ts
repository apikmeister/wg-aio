import { beforeAll, describe, expect, it } from "vitest";
import type { login } from "../src/db/schema/index.js";
import { authApp, freshIp, inbox, makeStaff, PASSWORD, signInByOtp, signInStaff } from "./auth-support.js";
import { useDb } from "./db.js";
import { fakePhone, makeOrg } from "./fixtures.js";
import type { Org } from "./fixtures.js";

const pg = useDb();
const t = authApp(pg);
let org: Org;
let other: Org;
beforeAll(async () => {
  org = await makeOrg(pg.db);
  other = await makeOrg(pg.db);
});

type Role = NonNullable<(typeof login.$inferSelect)["staffRole"]>;
type Body = Record<string, unknown>;
const UNKNOWN_ID = "0190f0a0-0000-7000-8000-000000000000";

const branchFor = (role: Role, o = org) => (role === "owner" || role === "sales" ? null : o.branch.id);

async function signedIn(role: Role, o = org) {
  const row = await makeStaff(pg.db, role, branchFor(role, o));
  return { row, cookie: await signInStaff(t, row.email!) };
}

const reauth = (cookie: string) => t.post("admin", "/api/admin/auth/reauth", { cookie, body: { password: PASSWORD } });
const me = (site: "club" | "admin", cookie: string) => t.get(site, `/api/${site}/auth/me`, { cookie });

const list = (cookie: string, site: "admin" | "club" = "admin") => t.get(site, "/api/admin/staff", { cookie });

describe("GET /api/admin/staff", () => {
  it("shows the Owner every Staff member, with phones masked", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id, { phone: "+601100001001" });
    const away = await makeStaff(pg.db, "branch_manager", other.branch.id);
    const res = await list(cookie);
    expect(res.status).toBe(200);
    const { staff } = (await res.json()) as { staff: { id: string; phone: string | null }[] };
    const ids = staff.map((s) => s.id);
    expect(ids).toEqual(expect.arrayContaining([desk.id, away.id]));
    expect(staff.find((s) => s.id === desk.id)).toEqual({
      id: desk.id,
      displayName: desk.staffDisplayName,
      role: "front_desk",
      branchId: org.branch.id,
      email: desk.email,
      phone: "+60 11-•••• 1001",
      status: "active",
      actions: { changeRole: true, changeBranch: true, resetPassword: true, deactivate: true },
    });
    expect(JSON.stringify(staff)).not.toContain("+601100001001");
  });

  it("shows a Branch Manager only their own Branch's Front Desk and Detailers", async () => {
    const solo = await makeOrg(pg.db);
    const { row: manager, cookie } = await signedIn("branch_manager", solo);
    const desk = await makeStaff(pg.db, "front_desk", solo.branch.id);
    const detailer = await makeStaff(pg.db, "detailer", solo.branch.id);
    await makeStaff(pg.db, "branch_manager", solo.branch.id);
    await makeStaff(pg.db, "front_desk", other.branch.id);
    await makeStaff(pg.db, "sales", null);
    const res = await list(cookie);
    expect(res.status).toBe(200);
    const { staff } = (await res.json()) as { staff: { id: string }[] };
    expect(staff.map((s) => s.id).sort()).toEqual([desk.id, detailer.id].sort());
    expect(staff.map((s) => s.id)).not.toContain(manager.id);
  });

  it("says which roles the actor may give, and what they may do to each person", async () => {
    const all = [
      { role: "owner", needsBranch: false },
      { role: "branch_manager", needsBranch: true },
      { role: "front_desk", needsBranch: true },
      { role: "detailer", needsBranch: true },
      { role: "sales", needsBranch: false },
    ];
    const owner = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const sales = await makeStaff(pg.db, "sales", null);
    const ownerView = (await (await list(owner.cookie)).json()) as Listed;
    expect(ownerView.assignableRoles).toEqual(all);
    expect(ownerView.staff.find((s) => s.id === sales.id)?.actions.changeBranch).toBe(false);

    const manager = await signedIn("branch_manager");
    const managerView = (await (await list(manager.cookie)).json()) as Listed;
    expect(managerView.assignableRoles).toEqual([
      { role: "front_desk", needsBranch: true },
      { role: "detailer", needsBranch: true },
    ]);
    // a Branch Manager can't send anyone to another Branch
    expect(managerView.staff.find((s) => s.id === desk.id)?.actions).toEqual({
      changeRole: true,
      changeBranch: false,
      resetPassword: true,
      deactivate: true,
    });
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      const res = await list(cookie);
      expect(res.status).toBe(403);
    }
  });

  it("is refused with a club session, and on the club site", async () => {
    const { cookie } = await signInByOtp(t, pg.db);
    expect((await list(cookie)).status).toBe(401);
    expect((await list(cookie, "club")).status).toBe(403);
    const owner = await signedIn("owner");
    expect((await list(owner.cookie, "club")).status).toBe(403);
  });
});

type Listed = {
  staff: { id: string; actions: Record<string, boolean> }[];
  assignableRoles: { role: Role; needsBranch: boolean }[];
};

const read = (cookie: string, id: string, site: "admin" | "club" = "admin") =>
  t.get(site, `/api/admin/staff/${id}`, { cookie });

describe("GET /api/admin/staff/{id}", () => {
  it("shows one person the actor manages, with what may be done", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id, { phone: "+601100001002" });
    const res = await read(cookie, desk.id);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { member: unknown; assignableRoles: { role: Role }[] };
    expect(body.member).toEqual({
      id: desk.id,
      displayName: desk.staffDisplayName,
      role: "front_desk",
      branchId: org.branch.id,
      email: desk.email,
      phone: "+60 11-•••• 1002",
      status: "active",
      actions: { changeRole: true, changeBranch: true, resetPassword: true, deactivate: true },
    });
    expect(body.assignableRoles.map((r) => r.role)).toHaveLength(5);
  });

  it("gives a Branch Manager their own Front Desk and Detailers, and a 404 for anyone else", async () => {
    const { row: manager, cookie } = await signedIn("branch_manager");
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    const res = await read(cookie, desk.id);
    expect(res.status).toBe(200);
    expect(((await res.json()) as Listed).assignableRoles.map((r) => r.role)).toEqual(["front_desk", "detailer"]);

    const away = await makeStaff(pg.db, "front_desk", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const sales = await makeStaff(pg.db, "sales", null);
    const customer = await signInByOtp(t, pg.db);
    for (const id of [away.id, peer.id, sales.id, manager.id, customer.me.id, UNKNOWN_ID]) {
      const refused = await read(cookie, id);
      expect(refused.status, id).toBe(404);
      expect(await refused.json()).toMatchObject({ type: "/problems/not-found" });
    }
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      expect((await read(cookie, desk.id)).status).toBe(403);
    }
  });

  it("is refused on oneself, the actor's own linked Customer included", async () => {
    const owner = await customerStaff("owner");
    expect((await read(owner.admin, owner.me.id)).status).toBe(404);
  });

  it("is refused with no session, a club session, and on the club site", async () => {
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    expect((await t.get("admin", `/api/admin/staff/${desk.id}`)).status).toBe(401);
    const club = await signInByOtp(t, pg.db);
    expect((await read(club.cookie, desk.id)).status).toBe(401);
    const { cookie } = await signedIn("owner");
    expect((await read(cookie, desk.id, "club")).status).toBe(403);
  });

  it("rejects an invalid id", async () => {
    const { cookie } = await signedIn("owner");
    expect((await read(cookie, "nope")).status).toBe(400);
  });
});

// a Staff member who is also a Customer, signed in on both sites
async function customerStaff(role: Role, o = org) {
  const club = await signInByOtp(t, pg.db);
  await pg.owner.query(
    `UPDATE login SET staff_role = $1, staff_branch_id = $2, staff_active = true, staff_display_name = 'Linked',
       password_hash = (SELECT password_hash FROM login WHERE email IS NOT NULL AND password_hash IS NOT NULL LIMIT 1)
     WHERE id = $3`,
    [role, branchFor(role, o), club.me.id],
  );
  return { ...club, admin: await signInStaff(t, club.phone) };
}

let n = 0;
const newEmail = () => `invitee${++n}@example.test`;
const invite = (cookie: string, body: Body, site: "admin" | "club" = "admin") =>
  t.post(site, "/api/admin/staff", { cookie, body });
const inviteBody = (over: Body = {}): Body => ({
  role: "front_desk",
  branchId: org.branch.id,
  displayName: "Nur",
  email: newEmail(),
  language: "en",
  ...over,
});

describe("POST /api/admin/staff", () => {
  it("lets the Owner invite any role, with the link in the Dev Inbox", async () => {
    const { row: owner, cookie } = await signedIn("owner");
    for (const role of ["owner", "branch_manager", "front_desk", "detailer", "sales"] as const) {
      const email = newEmail();
      const res = await invite(cookie, inviteBody({ role, branchId: branchFor(role, other), email }));
      expect(res.status).toBe(201);
      const { id } = (await res.json()) as { id: string };
      const [msg] = await inbox(pg.db, email);
      expect(msg).toMatchObject({ channel: "email", event: "auth.staff_invite", toLoginId: id });
      expect(msg!.body).toMatch(/\/invite\?t=/);
    }
    const { rows } = await pg.owner.query(
      "SELECT ip_hash FROM audit_log WHERE action = 'staff.invited' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows).toHaveLength(5);
    expect(rows[0].ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("sends the link by WhatsApp when there's only a phone, and lists the person as invited", async () => {
    const { cookie } = await signedIn("owner");
    const phone = fakePhone();
    const res = await invite(cookie, inviteBody({ email: undefined, phone, displayName: "Wei" }));
    expect(res.status).toBe(201);
    const { id } = (await res.json()) as { id: string };
    expect((await inbox(pg.db, phone))[0]).toMatchObject({ channel: "whatsapp", event: "auth.staff_invite" });
    const { staff } = (await (await list(cookie)).json()) as { staff: { id: string; status: string }[] };
    expect(staff.find((s) => s.id === id)?.status).toBe("invited");
  });

  it("lets a Branch Manager invite Front Desk and Detailers for their own Branch", async () => {
    const { cookie } = await signedIn("branch_manager");
    expect((await invite(cookie, inviteBody())).status).toBe(201);
    expect((await invite(cookie, inviteBody({ role: "detailer" }))).status).toBe(201);
  });

  it("refuses a Branch Manager creating a Branch Manager, Sales, or Staff at another Branch", async () => {
    const { cookie } = await signedIn("branch_manager");
    const tries = [
      inviteBody({ role: "branch_manager" }),
      inviteBody({ role: "owner", branchId: null }),
      inviteBody({ role: "sales", branchId: null }),
      inviteBody({ branchId: other.branch.id }),
    ];
    for (const body of tries) {
      const res = await invite(cookie, body);
      expect(res.status).toBe(403);
      expect(await inbox(pg.db, body.email as string)).toHaveLength(0);
    }
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      expect((await invite(cookie, inviteBody({ role: "detailer" }))).status).toBe(403);
    }
  });

  it("is refused with a club session, and on the club site", async () => {
    const club = await signInByOtp(t, pg.db);
    expect((await invite(club.cookie, inviteBody())).status).toBe(401);
    const { cookie } = await signedIn("owner");
    expect((await invite(cookie, inviteBody(), "club")).status).toBe(403);
  });

  it("can't make the actor's own linked Customer into new Staff", async () => {
    const owner = await customerStaff("owner");
    const body = inviteBody({ role: "sales", branchId: null, email: undefined, phone: owner.phone });
    expect((await invite(owner.admin, body)).status).toBe(409);
    expect((await inbox(pg.db, owner.phone)).filter((m) => m.event === "auth.staff_invite")).toHaveLength(0);
  });

  it("refuses someone who is already Staff", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await invite(cookie, inviteBody({ email: desk.email }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ type: "/problems/already-staff" });
  });

  it("rejects invalid input", async () => {
    const { cookie } = await signedIn("owner");
    const bad: Body[] = [
      inviteBody({ extra: true }),
      inviteBody({ email: undefined }),
      inviteBody({ role: "sales" }),
      inviteBody({ role: "front_desk", branchId: null }),
      inviteBody({ role: "cleaner" }),
      inviteBody({ phone: "0123456789" }),
      inviteBody({ email: "not-an-email" }),
      inviteBody({ displayName: "  " }),
      inviteBody({ language: "fr" }),
      inviteBody({ branchId: "not-a-uuid" }),
      inviteBody({ branchId: UNKNOWN_ID }),
    ];
    for (const body of bad) {
      const res = await invite(cookie, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it("names an unknown Branch as its own problem", async () => {
    const { cookie } = await signedIn("owner");
    const res = await invite(cookie, inviteBody({ branchId: UNKNOWN_ID }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ type: "/problems/unknown-branch" });
  });

  it("invites a person once when two invites race", async () => {
    const { cookie } = await signedIn("owner");
    const email = newEmail();
    const results = await Promise.all([invite(cookie, inviteBody({ email })), invite(cookie, inviteBody({ email }))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await inbox(pg.db, email)).toHaveLength(1);

    const club = await signInByOtp(t, pg.db);
    const body = inviteBody({ role: "sales", branchId: null, email: undefined, phone: club.phone });
    const again = await Promise.all([invite(cookie, body), invite(cookie, body)]);
    expect(again.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await inbox(pg.db, club.phone)).filter((m) => m.event === "auth.staff_invite")).toHaveLength(1);
  });
});

// holds the target's row so a request queues behind it, then changes the row as someone else would
async function meanwhile(loginId: string, request: () => Response | Promise<Response>, change: string) {
  const client = await pg.owner.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT 1 FROM login WHERE id = $1 FOR UPDATE", [loginId]);
    const pending = Promise.resolve(request());
    for (let i = 0; i < 200; i++) {
      const { rows } = await pg.owner.query(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE 'update \"login\"%'",
      );
      if (rows[0].n > 0) break;
      await new Promise((r) => setTimeout(r, 10));
    }
    await client.query(change, [loginId]);
    await client.query("COMMIT");
    return await pending;
  } finally {
    client.release();
  }
}

const changeRole = (cookie: string, id: string, body: Body, site: "admin" | "club" = "admin") =>
  t.put(site, `/api/admin/staff/${id}/role`, { cookie, body });

describe("PUT /api/admin/staff/{id}/role", () => {
  it("changes the role after password re-entry, ends every session the person has, and audits", async () => {
    const { row: owner, cookie } = await signedIn("owner");
    const target = await customerStaff("front_desk");
    await reauth(cookie);
    const res = await changeRole(cookie, target.me.id, { role: "branch_manager", branchId: other.branch.id });
    expect(res.status).toBe(204);
    expect((await me("admin", target.admin)).status).toBe(401);
    expect((await me("club", target.cookie)).status).toBe(401);
    const { rows } = await pg.owner.query(
      "SELECT before, after, ip_hash FROM audit_log WHERE action = 'staff.role_changed' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows[0]).toMatchObject({
      before: { role: "front_desk", branchId: org.branch.id },
      after: { role: "branch_manager", branchId: other.branch.id },
    });
    expect(rows[0].ip_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("needs the password re-entered in the last 5 minutes", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const body = { role: "detailer", branchId: org.branch.id };
    const res = await changeRole(cookie, desk.id, body);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ type: "/problems/reauth-required" });
    await reauth(cookie);
    t.advance(5 * 60_000 + 1000);
    expect((await changeRole(cookie, desk.id, body)).status).toBe(403);
  });

  it("keeps a Branch Manager to their own Front Desk and Detailers", async () => {
    const { cookie } = await signedIn("branch_manager");
    await reauth(cookie);
    const ownDesk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const otherDesk = await makeStaff(pg.db, "front_desk", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const to = (role: Role, branchId: string | null = org.branch.id) => ({ role, branchId });
    expect((await changeRole(cookie, ownDesk.id, to("detailer"))).status).toBe(204);
    expect((await changeRole(cookie, ownDesk.id, to("branch_manager"))).status).toBe(403);
    expect((await changeRole(cookie, ownDesk.id, to("detailer", other.branch.id))).status).toBe(403);
    expect((await changeRole(cookie, ownDesk.id, to("sales", null))).status).toBe(403);
    expect((await changeRole(cookie, otherDesk.id, to("detailer", other.branch.id))).status).toBe(403);
    expect((await changeRole(cookie, peer.id, to("detailer"))).status).toBe(403);
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      await reauth(cookie);
      expect((await changeRole(cookie, desk.id, { role: "front_desk", branchId: org.branch.id })).status).toBe(403);
    }
  });

  it("is refused on oneself, the actor's own linked Customer included", async () => {
    const owner = await customerStaff("owner");
    await reauth(owner.admin);
    expect((await changeRole(owner.admin, owner.me.id, { role: "sales", branchId: null })).status).toBe(403);
  });

  it("is refused with a club session, and on the club site", async () => {
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const body = { role: "detailer", branchId: org.branch.id };
    const club = await signInByOtp(t, pg.db);
    expect((await changeRole(club.cookie, desk.id, body)).status).toBe(401);
    const { cookie } = await signedIn("owner");
    await reauth(cookie);
    expect((await changeRole(cookie, desk.id, body, "club")).status).toBe(403);
  });

  it("rejects invalid input", async () => {
    const { cookie } = await signedIn("owner");
    await reauth(cookie);
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const bad: Body[] = [
      { role: "detailer", branchId: org.branch.id, extra: 1 },
      { role: "sales", branchId: org.branch.id },
      { role: "detailer", branchId: null },
      { role: "detailer" },
      { role: "boss", branchId: null },
      { role: "detailer", branchId: UNKNOWN_ID },
    ];
    for (const body of bad) expect((await changeRole(cookie, desk.id, body)).status, JSON.stringify(body)).toBe(400);
    expect((await changeRole(cookie, "nope", { role: "sales", branchId: null })).status).toBe(400);
    expect((await changeRole(cookie, UNKNOWN_ID, { role: "sales", branchId: null })).status).toBe(404);
  });

  it("is refused when someone else changed the person meanwhile", async () => {
    const { cookie } = await signedIn("branch_manager");
    await reauth(cookie);
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await meanwhile(
      desk.id,
      () => changeRole(cookie, desk.id, { role: "detailer", branchId: org.branch.id }),
      "UPDATE login SET staff_role = 'branch_manager' WHERE id = $1",
    );
    expect(res.status).toBe(409);
    const { rows } = await pg.owner.query("SELECT staff_role FROM login WHERE id = $1", [desk.id]);
    expect(rows[0].staff_role).toBe("branch_manager");
  });
});

const changeBranch = (cookie: string, id: string, body: Body, site: "admin" | "club" = "admin") =>
  t.put(site, `/api/admin/staff/${id}/branch`, { cookie, body });

describe("PUT /api/admin/staff/{id}/branch", () => {
  it("moves the person to another Branch, which their session picks up straight away", async () => {
    const { row: owner, cookie } = await signedIn("owner");
    const { row: desk, cookie: deskCookie } = await signedIn("front_desk");
    const res = await changeBranch(cookie, desk.id, { branchId: other.branch.id });
    expect(res.status).toBe(204);
    const now = await me("admin", deskCookie);
    expect(now.status).toBe(200);
    expect(((await now.json()) as { staff: { branchId: string } }).staff.branchId).toBe(other.branch.id);
    const { rows } = await pg.owner.query(
      "SELECT before, after, branch_id FROM audit_log WHERE action = 'staff.branch_changed' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows[0]).toMatchObject({
      before: { role: "front_desk", branchId: org.branch.id },
      after: { role: "front_desk", branchId: other.branch.id },
    });
  });

  it("keeps a Branch Manager to their own Branch", async () => {
    const { cookie } = await signedIn("branch_manager");
    const ownDesk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const otherDesk = await makeStaff(pg.db, "detailer", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    expect((await changeBranch(cookie, ownDesk.id, { branchId: other.branch.id })).status).toBe(403);
    expect((await changeBranch(cookie, otherDesk.id, { branchId: org.branch.id })).status).toBe(403);
    expect((await changeBranch(cookie, peer.id, { branchId: other.branch.id })).status).toBe(403);
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      expect((await changeBranch(cookie, desk.id, { branchId: other.branch.id })).status).toBe(403);
    }
  });

  it("is refused on oneself, the actor's own linked Customer included", async () => {
    const manager = await customerStaff("branch_manager");
    expect((await changeBranch(manager.admin, manager.me.id, { branchId: other.branch.id })).status).toBe(403);
  });

  it("is refused with a club session, and on the club site", async () => {
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const club = await signInByOtp(t, pg.db);
    expect((await changeBranch(club.cookie, desk.id, { branchId: other.branch.id })).status).toBe(401);
    const { cookie } = await signedIn("owner");
    expect((await changeBranch(cookie, desk.id, { branchId: other.branch.id }, "club")).status).toBe(403);
  });

  it("rejects invalid input, and roles that have no Branch", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const sales = await makeStaff(pg.db, "sales", null);
    for (const body of [{}, { branchId: null }, { branchId: "x" }, { branchId: other.branch.id, role: "detailer" }]) {
      expect((await changeBranch(cookie, desk.id, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await changeBranch(cookie, desk.id, { branchId: UNKNOWN_ID })).status).toBe(400);
    expect((await changeBranch(cookie, sales.id, { branchId: org.branch.id })).status).toBe(400);
    expect((await changeBranch(cookie, UNKNOWN_ID, { branchId: org.branch.id })).status).toBe(404);
  });

  it("is refused when someone else changed the person meanwhile", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await meanwhile(
      desk.id,
      () => changeBranch(cookie, desk.id, { branchId: other.branch.id }),
      "UPDATE login SET staff_role = 'detailer' WHERE id = $1",
    );
    expect(res.status).toBe(409);
  });
});

const deactivate = (cookie: string, id: string, site: "admin" | "club" = "admin") =>
  t.post(site, `/api/admin/staff/${id}/deactivate`, { cookie });

describe("POST /api/admin/staff/{id}/deactivate", () => {
  it("ends Admin sessions only: the Member App stays, and Admin sign-in stops", async () => {
    const { row: owner, cookie } = await signedIn("owner");
    const target = await customerStaff("detailer");
    expect((await deactivate(cookie, target.me.id)).status).toBe(204);
    expect((await me("admin", target.admin)).status).toBe(401);
    expect((await me("club", target.cookie)).status).toBe(200);
    const again = await t.post("admin", "/api/admin/auth/sign-in", {
      body: { identifier: target.phone, password: PASSWORD },
      ip: freshIp(),
    });
    expect(again.status).toBe(401);
    const { staff } = (await (await list(cookie)).json()) as { staff: { id: string }[] };
    expect(staff.map((s) => s.id)).not.toContain(target.me.id);
    const { rows } = await pg.owner.query(
      "SELECT before FROM audit_log WHERE action = 'staff.deactivated' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows[0].before).toEqual({ role: "detailer", branchId: org.branch.id });
  });

  it("spends an invite that was never accepted", async () => {
    const { cookie } = await signedIn("owner");
    const email = newEmail();
    const { id } = (await (await invite(cookie, inviteBody({ email }))).json()) as { id: string };
    const token = /\/invite\?t=([A-Za-z0-9_-]+)/.exec((await inbox(pg.db, email))[0]!.body)![1]!;
    expect((await deactivate(cookie, id)).status).toBe(204);
    const accept = await t.post("admin", "/api/admin/auth/invite/accept", {
      body: { token, password: "a brand new password" },
    });
    expect(accept.status).toBe(400);
  });

  it("lets a Branch Manager deactivate their own Front Desk and Detailers only", async () => {
    const { cookie } = await signedIn("branch_manager");
    const ownDesk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const otherDesk = await makeStaff(pg.db, "front_desk", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const sales = await makeStaff(pg.db, "sales", null);
    expect((await deactivate(cookie, ownDesk.id)).status).toBe(204);
    for (const row of [otherDesk, peer, sales]) expect((await deactivate(cookie, row.id)).status).toBe(403);
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      expect((await deactivate(cookie, desk.id)).status).toBe(403);
    }
  });

  it("is refused on oneself, the actor's own linked Customer included", async () => {
    const owner = await customerStaff("owner");
    expect((await deactivate(owner.admin, owner.me.id)).status).toBe(403);
    expect((await me("admin", owner.admin)).status).toBe(200);
  });

  it("is refused with a club session, and on the club site", async () => {
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const club = await signInByOtp(t, pg.db);
    expect((await deactivate(club.cookie, desk.id)).status).toBe(401);
    const { cookie } = await signedIn("owner");
    expect((await deactivate(cookie, desk.id, "club")).status).toBe(403);
  });

  it("rejects an invalid id, and answers 404 for someone who isn't Staff", async () => {
    const { cookie } = await signedIn("owner");
    expect((await deactivate(cookie, "x")).status).toBe(400);
    expect((await deactivate(cookie, UNKNOWN_ID)).status).toBe(404);
    const club = await signInByOtp(t, pg.db);
    expect((await deactivate(cookie, club.me.id)).status).toBe(404);
  });

  it("happens once when two requests race", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const results = await Promise.all([deactivate(cookie, desk.id), deactivate(cookie, desk.id)]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses[0]).toBe(204);
    expect([404, 409]).toContain(statuses[1]);
    const { rows } = await pg.owner.query(
      "SELECT 1 FROM audit_log WHERE action = 'staff.deactivated' AND target_id = $1",
      [desk.id],
    );
    expect(rows).toHaveLength(1);
  });

  it("is refused when someone else changed the person meanwhile", async () => {
    const { cookie } = await signedIn("branch_manager");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await meanwhile(
      desk.id,
      () => deactivate(cookie, desk.id),
      "UPDATE login SET staff_role = 'branch_manager' WHERE id = $1",
    );
    expect(res.status).toBe(409);
  });
});

const forceReset = (cookie: string, id: string, site: "admin" | "club" = "admin") =>
  t.post(site, `/api/admin/staff/${id}/password-reset`, { cookie });

async function resetLink(address: string) {
  const [msg] = (await inbox(pg.db, address)).filter((m) => m.event === "auth.password_reset");
  const token = msg && /\/reset\?t=([A-Za-z0-9_-]+)/.exec(msg.body)?.[1];
  if (!token) throw new Error("no reset link in the Dev Inbox");
  return { msg: msg!, token };
}

const signIn = (identifier: string, password = PASSWORD) =>
  t.post("admin", "/api/admin/auth/sign-in", { body: { identifier, password }, ip: freshIp() });

describe("POST /api/admin/staff/{id}/password-reset", () => {
  it("stops the old password, ends every session, and sends a reset link", async () => {
    const { row: owner, cookie } = await signedIn("owner");
    const target = await customerStaff("branch_manager");
    const email = newEmail();
    await pg.owner.query("UPDATE login SET email = $1 WHERE id = $2", [email, target.me.id]);

    expect((await forceReset(cookie, target.me.id)).status).toBe(204);
    expect((await me("admin", target.admin)).status).toBe(401);
    expect((await me("club", target.cookie)).status).toBe(401);
    expect((await signIn(email)).status).toBe(401);

    const { msg, token } = await resetLink(email);
    expect(msg).toMatchObject({ channel: "email", toLoginId: target.me.id });
    const reset = await t.post("admin", "/api/admin/auth/reset", { body: { token, password: "a brand new password" } });
    expect(reset.status).toBe(204);
    expect((await signIn(email, "a brand new password")).status).toBe(200);

    const { rows } = await pg.owner.query(
      "SELECT target_id FROM audit_log WHERE action = 'staff.password_reset_forced' AND actor_login_id = $1",
      [owner.id],
    );
    expect(rows).toEqual([{ target_id: target.me.id }]);
  });

  it("sends the link by WhatsApp when the person has no email", async () => {
    const { cookie } = await signedIn("owner");
    const sales = await makeStaff(pg.db, "sales", null, { email: null });
    expect((await forceReset(cookie, sales.id)).status).toBe(204);
    expect((await resetLink(sales.phone!)).msg.channel).toBe("whatsapp");
  });

  it("lets a Branch Manager force one for their own Front Desk and Detailers only", async () => {
    const { cookie } = await signedIn("branch_manager");
    const ownDesk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const ownDetailer = await makeStaff(pg.db, "detailer", org.branch.id);
    const otherDesk = await makeStaff(pg.db, "front_desk", other.branch.id);
    const peer = await makeStaff(pg.db, "branch_manager", org.branch.id);
    const sales = await makeStaff(pg.db, "sales", null);
    for (const row of [ownDesk, ownDetailer]) expect((await forceReset(cookie, row.id)).status).toBe(204);
    for (const row of [otherDesk, peer, sales]) {
      expect((await forceReset(cookie, row.id)).status).toBe(403);
      expect((await signIn(row.email!)).status).toBe(200);
    }
  });

  it("is refused to Front Desk, Detailers and Sales", async () => {
    const desk = await makeStaff(pg.db, "detailer", org.branch.id);
    for (const role of ["front_desk", "detailer", "sales"] as const) {
      const { cookie } = await signedIn(role);
      expect((await forceReset(cookie, desk.id)).status).toBe(403);
    }
    expect(await inbox(pg.db, desk.email!)).toHaveLength(0);
  });

  it("is refused on oneself, the actor's own linked Customer included", async () => {
    const owner = await customerStaff("owner");
    expect((await forceReset(owner.admin, owner.me.id)).status).toBe(403);
    expect((await me("admin", owner.admin)).status).toBe(200);
  });

  it("is refused with a club session, and on the club site", async () => {
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const club = await signInByOtp(t, pg.db);
    expect((await forceReset(club.cookie, desk.id)).status).toBe(401);
    const { cookie } = await signedIn("owner");
    expect((await forceReset(cookie, desk.id, "club")).status).toBe(403);
  });

  it("rejects an invalid id, and answers 404 for someone who isn't Staff", async () => {
    const { cookie } = await signedIn("owner");
    expect((await forceReset(cookie, "x")).status).toBe(400);
    expect((await forceReset(cookie, UNKNOWN_ID)).status).toBe(404);
  });

  it("leaves a working link when forced twice at once", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const results = await Promise.all([forceReset(cookie, desk.id), forceReset(cookie, desk.id)]);
    expect(results.map((r) => r.status)).toEqual([204, 204]);
    const { token } = await resetLink(desk.email!);
    const reset = await t.post("admin", "/api/admin/auth/reset", { body: { token, password: "a brand new password" } });
    expect(reset.status).toBe(204);
  });

  it("is refused when someone else changed the person meanwhile", async () => {
    const { cookie } = await signedIn("branch_manager");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    const res = await meanwhile(
      desk.id,
      () => forceReset(cookie, desk.id),
      "UPDATE login SET staff_role = 'branch_manager' WHERE id = $1",
    );
    expect(res.status).toBe(409);
    expect((await signIn(desk.email!)).status).toBe(200);
  });
});

const statusOf = async (cookie: string, id: string) => {
  const { staff } = (await (await list(cookie)).json()) as { staff: { id: string; status: string }[] };
  return staff.find((s) => s.id === id)?.status;
};

const inviteToken = async (address: string) =>
  /\/invite\?t=([A-Za-z0-9_-]+)/.exec(
    (await inbox(pg.db, address)).find((m) => m.event === "auth.staff_invite")!.body,
  )![1]!;

describe("Staff list status", () => {
  it("keeps an active member active after a forced reset", async () => {
    const { cookie } = await signedIn("owner");
    const desk = await makeStaff(pg.db, "front_desk", org.branch.id);
    expect((await forceReset(cookie, desk.id)).status).toBe(204);
    expect(await statusOf(cookie, desk.id)).toBe("active");
  });

  it("shows an invited Customer who already has a password as invited until they accept", async () => {
    const { cookie } = await signedIn("owner");
    const club = await signInByOtp(t, pg.db);
    await pg.owner.query(
      "UPDATE login SET password_hash = (SELECT password_hash FROM login WHERE password_hash IS NOT NULL LIMIT 1) WHERE id = $1",
      [club.me.id],
    );
    const body = inviteBody({ role: "sales", branchId: null, email: undefined, phone: club.phone });
    expect((await invite(cookie, body)).status).toBe(201);
    expect(await statusOf(cookie, club.me.id)).toBe("invited");

    const token = await inviteToken(club.phone);
    const accept = await t.post("admin", "/api/admin/auth/invite/accept", {
      body: { token, password: "a brand new password" },
    });
    expect(accept.status).toBe(204);
    expect(await statusOf(cookie, club.me.id)).toBe("active");
  });

  it("stays invited after the invite expires", async () => {
    const { cookie } = await signedIn("owner");
    const email = newEmail();
    const { id } = (await (await invite(cookie, inviteBody({ email }))).json()) as { id: string };
    await pg.owner.query("UPDATE auth_token SET expires_at = now() - interval '1 hour' WHERE login_id = $1", [id]);
    expect(await statusOf(cookie, id)).toBe("invited");
  });

  it("counts a password set from a reset link as taking up the invite, and spends the invite link", async () => {
    const { cookie } = await signedIn("owner");
    const email = newEmail();
    const { id } = (await (await invite(cookie, inviteBody({ email }))).json()) as { id: string };
    const invited = await inviteToken(email);
    expect((await forceReset(cookie, id)).status).toBe(204);
    const { token } = await resetLink(email);
    const reset = await t.post("admin", "/api/admin/auth/reset", { body: { token, password: "a brand new password" } });
    expect(reset.status).toBe(204);
    expect(await statusOf(cookie, id)).toBe("active");

    const accept = await t.post("admin", "/api/admin/auth/invite/accept", {
      body: { token: invited, password: "another new password" },
    });
    expect(accept.status).toBe(400);
  });
});
