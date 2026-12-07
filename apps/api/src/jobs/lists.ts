import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { BoardJobStep, jobListRoute, todayJobsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import { bay, branch, customer, job, login, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { addDays, mytAt, mytDay, mytIso } from "../time.js";
import { jobTarget } from "./access.js";

const PAGE = 25;
const startMicros = sql<string>`(extract(epoch FROM lower(${job.occupiedRange})) * 1000000)::bigint::text`;

const columns = {
  id: job.id,
  code: job.code,
  step: job.step,
  branchId: job.branchId,
  customerId: job.customerId,
  assignedDetailerId: job.assignedDetailerId,
  start: sql<string>`lower(${job.occupiedRange})`,
  end: sql<string>`upper(${job.occupiedRange})`,
  startMicros,
  bay: { id: bay.id, code: bay.code },
  vehicle: { make: vehicle.make, model: vehicle.model, plate: vehicle.plate },
  customerName: customer.name,
  detailerName: login.staffDisplayName,
};

const encodeCursor = (micros: string, id: string) => Buffer.from(`${micros}:${id}`).toString("base64url");
const CURSOR = /^(\d{1,17}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
function decodeCursor(cursor: string) {
  const m = CURSOR.exec(Buffer.from(cursor, "base64url").toString());
  return m ? { micros: m[1]!, id: m[2]! } : undefined;
}

type Ctx = Context<AppEnv>;

export function jobListRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  // which of the Branch's Jobs the actor sees, as SQL, or the refusal
  async function scopeFor(c: Ctx, branchId: string) {
    const { actor } = c.get("auth");
    if (!actor || !can(actor, "job.view", { branchId, assignedDetailerId: actor.id }).ok) {
      return { refused: problem(c, 403, "forbidden") };
    }
    const [found] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!found) return { refused: problem(c, 404, "not-found") };
    const where: (SQL | undefined)[] = [
      eq(job.branchId, branchId),
      // a Detailer sees only what they're assigned
      can(actor, "job.view", { branchId }).ok ? undefined : eq(job.assignedDetailerId, actor.id),
      actor.customerId ? ne(job.customerId, actor.customerId) : undefined,
    ];
    return { actor, where };
  }

  const fetch = (where: (SQL | undefined)[]) =>
    db
      .select(columns)
      .from(job)
      .innerJoin(bay, eq(bay.id, job.bayId))
      .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
      .innerJoin(customer, eq(customer.id, job.customerId))
      .leftJoin(login, eq(login.id, job.assignedDetailerId))
      .where(and(...where));

  const shownAs = (actor: Actor) => {
    const fullName = holdsPermission(actor, "customer.view");
    return (r: Awaited<ReturnType<typeof fetch>>[number]) => ({
      id: r.id,
      code: r.code,
      step: r.step,
      start: mytIso(new Date(r.start)),
      end: mytIso(new Date(r.end)),
      bay: r.bay,
      vehicle: r.vehicle,
      customer: { name: fullName ? r.customerName : (r.customerName.trim().split(/\s+/)[0] ?? "") },
      detailer: r.assignedDetailerId ? { id: r.assignedDetailerId, name: r.detailerName ?? "" } : null,
    });
  };

  app.openapi(todayJobsRoute, async (c) => {
    const { branchId, step } = c.req.valid("query");
    const scope = await scopeFor(c, branchId);
    if ("refused" in scope) return scope.refused;
    const day = mytDay(await clock.now());
    const rows = (
      await fetch([
        ...scope.where,
        ne(job.step, "cancelled"),
        sql`${job.occupiedRange} && tstzrange(${mytAt(day).toISOString()}::timestamptz, ${mytAt(addDays(day, 1)).toISOString()}::timestamptz)`,
      ]).orderBy(sql`lower(${job.occupiedRange})`, asc(job.id))
    ).filter((r) => can(scope.actor, "job.view", jobTarget(r)).ok);

    const counts = Object.fromEntries(BoardJobStep.options.map((s) => [s, rows.filter((r) => r.step === s).length]));
    const show = shownAs(scope.actor);
    return c.json(
      {
        date: day,
        counts: counts as Record<(typeof BoardJobStep.options)[number], number>,
        jobs: rows.filter((r) => !step || r.step === step).map(show),
      },
      200,
    );
  });

  app.openapi(jobListRoute, async (c) => {
    const { branchId, step, from, to, cursor, limit = PAGE } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor);
    if (cursor !== undefined && !after) {
      return problem(c, 400, "validation", { errors: [{ path: "cursor", message: "Not a cursor from this list" }] });
    }
    const scope = await scopeFor(c, branchId);
    if ("refused" in scope) return scope.refused;

    const rows = await fetch([
      ...scope.where,
      step ? eq(job.step, step) : undefined,
      from ? sql`lower(${job.occupiedRange}) >= ${mytAt(from).toISOString()}::timestamptz` : undefined,
      to ? sql`lower(${job.occupiedRange}) < ${mytAt(addDays(to, 1)).toISOString()}::timestamptz` : undefined,
      after ? sql`(${startMicros}::bigint, ${job.id}) < (${after.micros}::bigint, ${after.id}::uuid)` : undefined,
    ])
      .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const show = shownAs(scope.actor);
    return c.json(
      {
        jobs: page.filter((r) => can(scope.actor, "job.view", jobTarget(r)).ok).map(show),
        nextCursor: rows.length > limit && last ? encodeCursor(last.startMicros, last.id) : null,
      },
      200,
    );
  });
}
