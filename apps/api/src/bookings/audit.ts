import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import type { AuditEntry, AuditWriter } from "../audit.js";
import type { Db } from "../db/client.js";

type Subject = { branchId: string; customerId: string };

// audit rows about one Booking, written as the signed-in Customer
export function bookingAudit(c: Context<AppEnv>, audit: AuditWriter, { branchId, customerId }: Subject) {
  const by = { actorLoginId: c.get("auth").login.id, branchId, customerId };
  const ctx = { clientIp: c.get("clientIp") };
  return (entry: Omit<AuditEntry, keyof typeof by>, via: Pick<Db, "insert">) =>
    audit.write({ ...by, ...entry }, ctx, via);
}

export type BookingAudit = ReturnType<typeof bookingAudit>;
