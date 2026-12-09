import { expect } from "vitest";
import { freshIp, json, PASSWORD } from "./auth-support.js";
import type { AuthApp, Cookie } from "./auth-support.js";
import { problemType } from "./billing.js";
import type { ClubCustomer, Who } from "./billing.js";

export type Site = "root" | "club" | "admin";
type Call = (who: Cookie, site: Site) => Response | Promise<Response>;
type World = {
  staff: Record<"desk" | "manager" | "owner" | "detailer" | "sales", Who>;
  ownManager: Who;
  makeClubCustomer: () => Promise<ClubCustomer>;
};

export type AuditEntry = { action: string; actor: { id: string } | null; before: unknown; after: unknown };

export function settingsHelpers(t: AuthApp, { staff, ownManager, makeClubCustomer }: World) {
  const read = async <T>(site: Site, path: string, who: Cookie = {}) => {
    const res = await t.get(site, path, { cookie: who.cookie });
    expect(res.status, path).toBe(200);
    return json<T>(res);
  };

  const reauth = async (who: Cookie) => {
    const res = await t.post("admin", "/api/admin/auth/reauth", {
      cookie: who.cookie,
      body: { password: PASSWORD },
      ip: freshIp(),
    });
    expect(res.status).toBe(204);
  };

  const auditOf = async (action: string, who: Cookie = staff.owner) =>
    (await read<{ entries: AuditEntry[] }>("admin", `/api/admin/audit?action=${action}`, who)).entries;

  // the other sites, no session and a Member's
  async function refusedOffSite(call: Call, allowed: Cookie) {
    for (const site of ["root", "club"] as const) expect((await call(allowed, site)).status, site).toBe(403);
    expect((await call({}, "admin")).status).toBe(401);
    const member = await makeClubCustomer();
    expect((await call(member, "admin")).status).toBe(401);
    expect((await call(member, "club")).status).toBe(403);
  }

  async function refusedTo(call: Call, refused: Record<string, Cookie>) {
    for (const [name, who] of Object.entries(refused)) {
      await reauth(who);
      const res = await call(who, "admin");
      expect(res.status, name).toBe(403);
      expect(await problemType(res), name).toBe("/problems/forbidden");
    }
  }

  // every other role, even one who's a Customer too, then the other sites
  async function refusedToAllButOwner(call: Call) {
    const { manager, desk, sales, detailer } = staff;
    await refusedTo(call, { manager, desk, sales, detailer, ownManager });
    await reauth(staff.owner);
    await refusedOffSite(call, staff.owner);
  }

  return { read, reauth, auditOf, refusedTo, refusedOffSite, refusedToAllButOwner };
}
