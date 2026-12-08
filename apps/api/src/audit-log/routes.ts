import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, desc, eq, gte, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { auditLogRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { branchRef } from "../club/branch-ref.js";
import { auditLog, branch, customer, login } from "../db/schema/index.js";
import { badCursor, decodeCursor, encodeCursor, micros } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { addDays, mytAt, mytIso } from "../time.js";

const PAGE = 50;
const ID = /^\d{1,18}$/;

const actor = alias(login, "actor");
const actorCustomer = alias(customer, "actor_customer");
const approver = alias(login, "approver");
const demoMicros = micros(auditLog.demoAt);

type Snapshot = Record<string, unknown> | null;

// the Owner reads the whole log; a Branch Manager only their own Branch's entries, whatever they filter by
export function auditLogRoutes(app: OpenAPIHono<AppEnv>, { db }: Pick<Deps, "db">) {
  app.openapi(auditLogRoute, async (c) => {
    const who = c.get("auth").actor;
    if (!who || !holdsPermission(who, "audit.view")) return problem(c, 403, "forbidden");
    const q = c.req.valid("query");
    const after = q.cursor === undefined ? undefined : decodeCursor(q.cursor, ID);
    if (q.cursor !== undefined && !after) return badCursor(c);

    // no Branch in the target means every Branch, which only the Owner holds
    const branchId = q.branchId ?? (can(who, "audit.view", {}).ok ? undefined : who.branchId);
    if (!can(who, "audit.view", branchId ? { branchId } : {}).ok) return problem(c, 403, "forbidden");

    const limit = q.limit ?? PAGE;
    const rows = await db
      .select({
        e: auditLog,
        demoMicros,
        actorName: sql<string | null>`coalesce(${actor.staffDisplayName}, ${actorCustomer.name})`,
        approverName: approver.staffDisplayName,
        branch: { id: branch.id, code: branch.code, name: branch.name },
        customerName: customer.name,
      })
      .from(auditLog)
      .leftJoin(actor, eq(actor.id, auditLog.actorLoginId))
      .leftJoin(actorCustomer, eq(actorCustomer.id, actor.customerId))
      .leftJoin(approver, eq(approver.id, auditLog.approverLoginId))
      .leftJoin(branch, eq(branch.id, auditLog.branchId))
      .leftJoin(customer, eq(customer.id, auditLog.customerId))
      .where(
        and(
          branchId ? eq(auditLog.branchId, branchId) : undefined,
          // a person is in an entry whether they did it or approved it
          q.actorId ? or(eq(auditLog.actorLoginId, q.actorId), eq(auditLog.approverLoginId, q.actorId)) : undefined,
          q.customerId ? eq(auditLog.customerId, q.customerId) : undefined,
          q.action ? eq(auditLog.action, q.action) : undefined,
          q.from ? gte(auditLog.demoAt, mytAt(q.from)) : undefined,
          q.to ? lt(auditLog.demoAt, mytAt(addDays(q.to, 1))) : undefined,
          after
            ? sql`(${demoMicros}::bigint, ${auditLog.id}) < (${after.micros}::bigint, ${after.id}::bigint)`
            : undefined,
        ),
      )
      .orderBy(desc(auditLog.demoAt), desc(auditLog.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json(
      {
        entries: page.map(({ e, ...r }) => ({
          id: e.id,
          action: e.action,
          actor: e.actorLoginId ? { id: e.actorLoginId, name: r.actorName } : null,
          approver: e.approverLoginId ? { id: e.approverLoginId, name: r.approverName } : null,
          branch: r.branch ? branchRef(r.branch) : null,
          customer: e.customerId ? { id: e.customerId, name: r.customerName } : null,
          target: e.targetType ? { type: e.targetType, id: e.targetId } : null,
          before: e.before as Snapshot,
          after: e.after as Snapshot,
          reason: e.reason,
          realAt: mytIso(e.realAt),
          demoAt: mytIso(e.demoAt),
        })),
        nextCursor: rows.length > limit && last ? encodeCursor(last.demoMicros, last.e.id) : null,
      },
      200,
    );
  });
}
