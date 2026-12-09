import { expect } from "vitest";
import type { z } from "zod";
import type { AuditEntryView, ClubProfile } from "@wg/contract";
import type { Db } from "../src/db/client.js";
import { freshIp, json, latestCode, makeStaff, MINUTE, PASSWORD, sessionCookie, signInStaff } from "./auth-support.js";
import type { AuthApp } from "./auth-support.js";

export type Profile = z.infer<typeof ClubProfile>;
type Entry = z.infer<typeof AuditEntryView>;

// what the Member App tests share: the Customer's own reads, and the Owner's audit log and Customer Merge
export function clubTools(t: AuthApp, pg: { db: Db }) {
  let ownerEmail: string | undefined;
  // a fresh session each time, since the test clock jumps past an Admin session's life
  const owner = async () => signInStaff(t, (ownerEmail ??= (await makeStaff(pg.db, "owner", null)).email!));

  const profileOf = async (cookie: string) => {
    const res = await t.get("club", "/api/club/profile", { cookie });
    expect(res.status).toBe(200);
    return json<Profile>(res);
  };

  const signedIn = async (cookie: string) => (await t.get("club", "/api/club/auth/me", { cookie })).status;

  async function auditOf(customerId: string, action: string) {
    const res = await t.get("admin", `/api/admin/audit?customerId=${customerId}&action=${action}`, {
      cookie: await owner(),
    });
    expect(res.status).toBe(200);
    return (await json<{ entries: Entry[] }>(res)).entries;
  }

  // the same Customer signing in again on another device
  async function anotherSession(phone: string, device?: string) {
    t.advance(MINUTE);
    const ip = freshIp();
    await t.post("club", "/api/club/auth/otp", { body: { phone }, ip });
    const res = await t.post("club", "/api/club/auth/verify", {
      body: { phone, code: await latestCode(pg.db, phone) },
      ip,
      ...(device ? { headers: { "user-agent": device } } : {}),
    });
    expect(res.status).toBe(200);
    return sessionCookie(res)!;
  }

  // the other record is kept on as merged into the survivor, and its Login is disabled
  async function mergeInto(survivorId: string, otherId: string) {
    const res = await t.post("admin", "/api/admin/customers/merge", {
      cookie: await owner(),
      body: { survivorId, otherId, password: PASSWORD, confirmed: true },
    });
    expect(res.status).toBe(200);
  }

  return { owner, profileOf, signedIn, auditOf, anotherSession, mergeInto };
}
