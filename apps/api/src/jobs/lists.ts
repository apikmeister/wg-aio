import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, desc, eq, inArray, like, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { BoardJobStep, jobListRoute, todayJobsRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, jobsVisibleAt } from "../auth/permissions.js";
import type { Login as Actor } from "../auth/permissions.js";
import { customerMatching } from "../customers/matching.js";
import { bay, branch, customer, job, login, vehicle } from "../db/schema/index.js";
import { badCursor, decodeCursor, encodeCursor, micros, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { addDays, mytAt, mytDay, mytIso } from "../time.js";
import { firstName } from "./detailer-view.js";
import { jobIdsWithProblems, jobsWithProblems } from "./problems.js";

const PAGE = 25;
const startMicros = micros(sql`lower(${job.occupiedRange})`);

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

type Ctx = Context<AppEnv>;

// Owner, Branch Manager and Front Desk; a Detailer gets a first name only
const seesFullCustomer = (actor: Actor) => {
  const view = can(actor, "customer.view", {});
  return view.ok && view.view === "full";
};

export function jobListRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  // which of the Branch's Jobs the actor sees, as SQL, or the refusal
  async function scopeFor(c: Ctx, branchId: string) {
    const { actor } = c.get("auth");
    const visible = actor && jobsVisibleAt(actor, branchId);
    if (!actor || !visible) return { refused: problem(c, 403, "forbidden") };
    const [found] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!found) return { refused: problem(c, 404, "not-found") };
    const where: (SQL | undefined)[] = [
      eq(job.branchId, branchId),
      visible === "assigned" ? eq(job.assignedDetailerId, actor.id) : undefined,
      // nobody sees their own linked Customer's Jobs here
      actor.customerId ? ne(job.customerId, actor.customerId) : undefined,
    ];
    return { actor, where };
  }

  const selectJobs = (where: (SQL | undefined)[]) =>
    db
      .select(columns)
      .from(job)
      .innerJoin(bay, eq(bay.id, job.bayId))
      .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
      .innerJoin(customer, eq(customer.id, job.customerId))
      .leftJoin(login, eq(login.id, job.assignedDetailerId))
      .where(and(...where));

  async function shownTo(actor: Actor, rows: Awaited<ReturnType<typeof selectJobs>>) {
    const fullName = seesFullCustomer(actor);
    const flagged = await jobsWithProblems(
      db,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      id: r.id,
      code: r.code,
      step: r.step,
      start: mytIso(new Date(r.start)),
      end: mytIso(new Date(r.end)),
      bay: r.bay,
      vehicle: r.vehicle,
      customer: { firstName: firstName(r.customerName), name: fullName ? r.customerName : null },
      detailer: r.assignedDetailerId ? { id: r.assignedDetailerId, name: r.detailerName ?? "" } : null,
      openProblem: flagged.has(r.id),
    }));
  }

  app.openapi(todayJobsRoute, async (c) => {
    const { branchId, step } = c.req.valid("query");
    const scope = await scopeFor(c, branchId);
    if ("refused" in scope) return scope.refused;
    const day = mytDay(await clock.now());
    const rows = await selectJobs([
      ...scope.where,
      ne(job.step, "cancelled"),
      sql`${job.occupiedRange} && tstzrange(${mytAt(day).toISOString()}::timestamptz, ${mytAt(addDays(day, 1)).toISOString()}::timestamptz)`,
    ]).orderBy(sql`lower(${job.occupiedRange})`, asc(job.id));

    const counts = Object.fromEntries(BoardJobStep.options.map((s) => [s, rows.filter((r) => r.step === s).length]));
    return c.json(
      {
        date: day,
        counts: counts as Record<(typeof BoardJobStep.options)[number], number>,
        jobs: await shownTo(
          scope.actor,
          rows.filter((r) => !step || r.step === step),
        ),
      },
      200,
    );
  });

  app.openapi(jobListRoute, async (c) => {
    const { branchId, step, problem: withProblem, from, to, q, cursor, limit = PAGE } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);
    const scope = await scopeFor(c, branchId);
    if ("refused" in scope) return scope.refused;
    // a search by phone or full name gives away as much as the full name does
    if (q && !seesFullCustomer(scope.actor)) return problem(c, 403, "forbidden");

    const rows = await selectJobs([
      ...scope.where,
      step ? eq(job.step, step) : undefined,
      withProblem ? inArray(job.id, jobIdsWithProblems(db)) : undefined,
      q
        ? customerMatching(q, {
            name: customer.name,
            phone: customer.phone,
            plateStartsWith: (plate) => like(vehicle.plateNormalised, `${plate}%`),
          })
        : undefined,
      from ? sql`lower(${job.occupiedRange}) >= ${mytAt(from).toISOString()}::timestamptz` : undefined,
      to ? sql`lower(${job.occupiedRange}) < ${mytAt(addDays(to, 1)).toISOString()}::timestamptz` : undefined,
      after ? sql`(${startMicros}::bigint, ${job.id}) < (${after.micros}::bigint, ${after.id}::uuid)` : undefined,
    ])
      .orderBy(desc(sql`lower(${job.occupiedRange})`), desc(job.id))
      .limit(limit + 1);

    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return c.json(
      {
        jobs: await shownTo(scope.actor, page),
        nextCursor: rows.length > limit && last ? encodeCursor(last.startMicros, last.id) : null,
      },
      200,
    );
  });
}
