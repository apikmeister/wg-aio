import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import type { AuditEntry, AuditWriter } from "../audit.js";
import type { Db } from "../db/client.js";

// null where there is none, like the showroom's Branch
export type Subject = { branchId: string | null; customerId: string | null };

// audit rows about one Customer at one Branch, written as one Login
export function auditAs(
  audit: AuditWriter,
  actorLoginId: string,
  { branchId, customerId }: Subject,
  ctx: { clientIp?: string | undefined } = {},
) {
  const by = { actorLoginId, branchId, customerId };
  return (entry: Omit<AuditEntry, keyof typeof by>, via: Pick<Db, "insert" | "select">) =>
    audit.write({ ...by, ...entry }, ctx, via);
}

// the same, as the signed-in Login
export const actorAudit = (c: Context<AppEnv>, audit: AuditWriter, subject: Subject) =>
  auditAs(audit, c.get("auth").login.id, subject, { clientIp: c.get("clientIp") });

export type ActorAudit = ReturnType<typeof auditAs>;
