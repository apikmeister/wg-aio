import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import type { AuditEntry, AuditWriter } from "../audit.js";
import { can } from "../auth/permissions.js";
import type { Permission } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { problem } from "../http/problem.js";

type Ctx = Context<AppEnv>;

// the showroom has no Branch; a buyer who is the actor's own Customer is refused like a missing permission
export function showroomActor(c: Ctx, permission: Permission, customerId?: string) {
  const actor = c.get("auth").actor;
  if (!actor || !can(actor, permission, customerId ? { customerId } : {}).ok) {
    return { refused: problem(c, 403, "forbidden") };
  }
  return { actor };
}

export type ShowroomAudit = (
  entry: Omit<AuditEntry, "actorLoginId" | "branchId">,
  via: Pick<Db, "insert">,
) => Promise<void>;

// audit rows written as the signed-in Login, with no Branch
export function showroomAudit(c: Ctx, audit: AuditWriter): ShowroomAudit {
  const actorLoginId = c.get("auth").login.id;
  const ctx = { clientIp: c.get("clientIp") };
  return (entry, via) => audit.write({ actorLoginId, branchId: null, ...entry }, ctx, via);
}
