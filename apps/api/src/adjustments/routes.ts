import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, desc, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { ADJUSTMENT_LIMIT, adjustmentDecideRoute, adjustmentListRoute, adjustmentRaiseRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import { checkOwnPassword } from "../auth/password-check.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import { recentlyReauthed } from "../auth/sessions.js";
import { branchRef } from "../club/branch-ref.js";
import type { Config } from "../config.js";
import { adjustmentRequest, branch, customer, login } from "../db/schema/index.js";
import { badCursor, decodeCursor, encodeCursor, micros, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { commitOrConflict, Conflict } from "../jobs/change.js";
import { mytIso } from "../time.js";
import { applyAdjustment } from "./apply.js";
import type { AdjustmentRow } from "./apply.js";

type Ctx = Context<AppEnv>;

const PAGE = 50;

const requester = alias(login, "requester");
const decider = alias(login, "decider");
const requestedMicros = micros(adjustmentRequest.createdAt);

function selectAdjustments(db: Deps["db"], where: (SQL | undefined)[]) {
  return db
    .select({
      r: adjustmentRequest,
      customerName: customer.name,
      requesterName: requester.staffDisplayName,
      branch: { id: branch.id, code: branch.code, name: branch.name },
      deciderName: decider.staffDisplayName,
      requestedMicros,
    })
    .from(adjustmentRequest)
    .innerJoin(customer, eq(customer.id, adjustmentRequest.customerId))
    .innerJoin(requester, eq(requester.id, adjustmentRequest.requestedByLoginId))
    .leftJoin(branch, eq(branch.id, requester.staffBranchId))
    .leftJoin(decider, eq(decider.id, adjustmentRequest.decidedByLoginId))
    .where(and(...where));
}

type Row = Awaited<ReturnType<typeof selectAdjustments>>[number];

const viewFor = (actor: Actor) => (row: Row) => {
  const { r } = row;
  return {
    id: r.id,
    customer: { id: r.customerId, name: row.customerName },
    points: r.points,
    category: r.category,
    qualifying: r.qualifying,
    reason: r.reason,
    status: r.status,
    requester: { id: r.requestedByLoginId, name: row.requesterName ?? "" },
    branch: row.branch ? branchRef(row.branch) : null,
    requestedAt: mytIso(r.createdAt),
    decidedBy: r.decidedByLoginId ? { id: r.decidedByLoginId, name: row.deciderName ?? "" } : null,
    decidedAt: r.decidedAt ? mytIso(r.decidedAt) : null,
    canApprove: r.status === "pending" && can(actor, "points.adjust.approve", { customerId: r.customerId }).ok,
    // the Owner may turn down a request for their own linked Customer, just not approve it
    canReject: r.status === "pending" && holdsPermission(actor, "points.adjust.approve"),
  };
};

// Adjustment Requests: small ones apply at once, larger ones wait for the Owner's password
export function adjustmentRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const kit = createAuthKit(config, deps);
  const { db, clock, audit } = deps;
  const { auditCtx } = kit;

  const one = async (actor: Actor, id: string) => {
    const [row] = await selectAdjustments(db, [eq(adjustmentRequest.id, id)]);
    return viewFor(actor)(row!);
  };

  // undefined once the password is right, or the refusal
  async function passwordRefusal(c: Ctx, password: string | undefined) {
    if (password === undefined) return problem(c, 403, "reauth-required");
    const checked = await checkOwnPassword(kit, c, c.get("auth").login, password, "auth.reauth_failed");
    if (checked.result === "locked") return problem(c, 429, "locked", { retryAfterSeconds: checked.retryAfterSeconds });
    return checked.result === "wrong" ? problem(c, 403, "wrong-password") : undefined;
  }

  app.openapi(adjustmentRaiseRoute, async (c) => {
    const { actor } = c.get("auth");
    const body = c.req.valid("json");
    const decision = actor && can(actor, "points.adjust", { customerId: body.customerId, amount: body.points });
    if (!actor || !decision?.ok) return problem(c, 403, "forbidden");
    if (body.qualifying && !can(actor, "points.adjust.approve", { customerId: body.customerId }).ok) {
      return problem(c, 403, "forbidden");
    }
    const [target] = await db.select().from(customer).where(eq(customer.id, body.customerId));
    if (!target) return problem(c, 404, "not-found");

    const waits = decision.needs === "ownerApproval";
    // a password re-entered in the last few minutes counts too
    if (
      !waits &&
      Math.abs(body.points) > ADJUSTMENT_LIMIT &&
      !recentlyReauthed(c.get("auth").reauthAt, clock.realNow())
    ) {
      const refused = await passwordRefusal(c, body.password);
      if (refused) return refused;
    }

    const now = await clock.now();
    let id = "";
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const [row] = await tx
          .insert(adjustmentRequest)
          .values({
            customerId: body.customerId,
            points: body.points,
            category: body.category,
            qualifying: body.qualifying ?? false,
            reason: body.reason,
            requestedByLoginId: actor.id,
            status: waits ? "pending" : "applied",
          })
          .returning();
        id = row!.id;
        if (!waits) {
          await applyAdjustment(tx, deps, {
            request: row!,
            branchId: actor.branchId,
            approverLoginId: null,
            now,
            ...auditCtx(c),
          });
          return;
        }
        await audit.write(
          {
            action: "points.adjustment_request",
            actorLoginId: actor.id,
            branchId: actor.branchId,
            customerId: body.customerId,
            targetType: "adjustment_request",
            targetId: row!.id,
            after: { points: body.points, category: body.category, qualifying: row!.qualifying },
            reason: body.reason,
          },
          auditCtx(c),
          tx,
        );
      },
      "conflict",
    );
    if (refused) return problem(c, 409, refused);
    return c.json(await one(actor, id), 201);
  });

  app.openapi(adjustmentListRoute, async (c) => {
    const { actor } = c.get("auth");
    if (!actor || !holdsPermission(actor, "points.adjust")) return problem(c, 403, "forbidden");
    const { status, cursor, limit = PAGE } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);

    // the Owner sees every Branch's; anyone else only what their own Branch raised
    const everywhere = holdsPermission(actor, "points.adjust.approve");
    const rows = await selectAdjustments(db, [
      everywhere ? undefined : actor.branchId ? eq(requester.staffBranchId, actor.branchId) : sql`false`,
      status ? eq(adjustmentRequest.status, status) : undefined,
      after
        ? sql`(${requestedMicros}::bigint, ${adjustmentRequest.id}) < (${after.micros}::bigint, ${after.id}::uuid)`
        : undefined,
    ])
      .orderBy(desc(adjustmentRequest.createdAt), desc(adjustmentRequest.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json(
      {
        adjustments: page.map(viewFor(actor)),
        nextCursor: rows.length > limit && last ? encodeCursor(last.requestedMicros, last.r.id) : null,
      },
      200,
    );
  });

  app.openapi(adjustmentDecideRoute, async (c) => {
    const { actor } = c.get("auth");
    const { id } = c.req.valid("param");
    const body = c.req.valid("json");
    if (!actor || !holdsPermission(actor, "points.adjust.approve")) return problem(c, 403, "forbidden");
    const [found] = await db.select().from(adjustmentRequest).where(eq(adjustmentRequest.id, id));
    if (!found) return problem(c, 404, "not-found");
    if (body.decision === "approve" && !can(actor, "points.adjust.approve", { customerId: found.customerId }).ok) {
      return problem(c, 403, "forbidden");
    }
    const wrong = await passwordRefusal(c, body.password);
    if (wrong) return wrong;

    const now = await clock.now();
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const [requestedBy] = await tx
          .select({ branchId: login.staffBranchId })
          .from(login)
          .where(eq(login.id, found.requestedByLoginId));
        const branchId = requestedBy?.branchId ?? null;
        // the Customer first, as every Points change does, then the request, which must still be waiting
        await tx.select({ id: customer.id }).from(customer).where(eq(customer.id, found.customerId)).for("update");
        const [current] = await tx.select().from(adjustmentRequest).where(eq(adjustmentRequest.id, id)).for("update");
        if (current!.status !== "pending") throw new Conflict("request-closed");

        if (body.decision === "approve") {
          const request: AdjustmentRow = { ...current!, qualifying: body.qualifying ?? current!.qualifying };
          if (request.qualifying !== current!.qualifying) {
            await tx
              .update(adjustmentRequest)
              .set({ qualifying: request.qualifying })
              .where(eq(adjustmentRequest.id, id));
          }
          await applyAdjustment(tx, deps, {
            request,
            branchId,
            approverLoginId: actor.id,
            now,
            ...auditCtx(c),
          });
          return;
        }
        await tx
          .update(adjustmentRequest)
          .set({ status: "rejected", decidedByLoginId: actor.id, decidedAt: now })
          .where(eq(adjustmentRequest.id, id));
        await audit.write(
          {
            action: "points.adjustment_reject",
            actorLoginId: actor.id,
            branchId,
            customerId: current!.customerId,
            targetType: "adjustment_request",
            targetId: id,
            before: { status: "pending" },
            after: {
              status: "rejected",
              points: current!.points,
              category: current!.category,
              requestedBy: current!.requestedByLoginId,
            },
            reason: current!.reason,
          },
          auditCtx(c),
          tx,
        );
      },
      "request-closed",
    );
    if (refused) return problem(c, 409, refused);
    return c.json(await one(actor, id), 200);
  });
}
