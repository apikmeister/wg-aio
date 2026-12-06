import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import { boardRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { bay, booking, branch, branchHours, closedDate, customer, job, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { maskPhone } from "../phone.js";
import { DAY, mytAt, mytDay, mytIso } from "../time.js";

const ON_BOARD = ["tentative", "confirmed", "no_show"] as const;

const epochMs = (bound: "lower" | "upper", range: AnyColumn) =>
  sql<number>`(extract(epoch FROM ${sql.raw(bound)}(${range})) * 1000)::float8`;

const people = {
  make: vehicle.make,
  model: vehicle.model,
  plate: vehicle.plate,
  name: customer.name,
  phone: customer.phone,
};

async function openingHours(db: Db, branchId: string, date: string) {
  const [closed] = await db
    .select({ id: closedDate.id })
    .from(closedDate)
    .where(and(eq(closedDate.date, date), or(eq(closedDate.branchId, branchId), isNull(closedDate.branchId))));
  if (closed) return null;
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const [h] = await db
    .select({ opensAt: branchHours.opensAt, closesAt: branchHours.closesAt })
    .from(branchHours)
    .where(and(eq(branchHours.branchId, branchId), eq(branchHours.weekday, weekday)));
  return h?.opensAt && h.closesAt ? { opensAt: h.opensAt.slice(0, 5), closesAt: h.closesAt.slice(0, 5) } : null;
}

export function boardRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  app.openapi(boardRoute, async (c) => {
    const { actor } = c.get("auth");
    const { branchId, date } = c.req.valid("query");
    const now = await clock.now();
    if (!actor || !can(actor, "board.view", { branchId, isToday: date === mytDay(now) }).ok) {
      return problem(c, 403, "forbidden");
    }
    const [found] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!found) return problem(c, 404, "not-found");

    const from = mytAt(date);
    const to = new Date(from.getTime() + DAY);
    const day = sql`tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`;

    const [bays, bookings, jobs, hours] = await Promise.all([
      db
        .select({ id: bay.id, code: bay.code, type: bay.type })
        .from(bay)
        .where(and(eq(bay.branchId, branchId), eq(bay.active, true)))
        .orderBy(asc(bay.type), asc(bay.code)),
      db
        .select({
          id: booking.id,
          bayId: booking.bayId,
          status: booking.status,
          start: epochMs("lower", booking.timeRange),
          end: epochMs("upper", booking.timeRange),
          ...people,
        })
        .from(booking)
        .innerJoin(customer, eq(customer.id, booking.customerId))
        .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
        .where(
          and(
            eq(booking.branchId, branchId),
            inArray(booking.status, [...ON_BOARD]),
            sql`${booking.timeRange} && ${day}`,
          ),
        ),
      db
        .select({
          id: job.id,
          bayId: job.bayId,
          status: job.step,
          start: epochMs("lower", job.occupiedRange),
          end: epochMs("upper", job.occupiedRange),
          ...people,
        })
        .from(job)
        .innerJoin(customer, eq(customer.id, job.customerId))
        .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
        .where(and(eq(job.branchId, branchId), ne(job.step, "cancelled"), sql`${job.occupiedRange} && ${day}`)),
      openingHours(db, branchId, date),
    ]);

    // a Detailer gets the first name and never a phone
    const full = holdsPermission(actor, "customer.view");
    const shown = (r: Omit<(typeof bookings)[number], "status">) => ({
      id: r.id,
      start: mytIso(new Date(r.start)),
      end: mytIso(new Date(r.end)),
      vehicle: { make: r.make, model: r.model, plate: r.plate },
      customer: full ? { name: r.name, phone: maskPhone(r.phone) } : { name: r.name.split(" ")[0] ?? "", phone: null },
    });
    const placed = [
      ...bookings.map((r) => ({
        bayId: r.bayId,
        item: { kind: "booking" as const, ...shown(r), status: r.status as (typeof ON_BOARD)[number] },
      })),
      ...jobs.map((r) => ({
        bayId: r.bayId,
        item: { kind: "job" as const, ...shown(r), status: r.status as Exclude<typeof r.status, "cancelled"> },
      })),
    ].sort((a, b) => a.item.start.localeCompare(b.item.start));
    const itemsOn = (bayId: string) => placed.filter((p) => p.bayId === bayId).map((p) => p.item);

    return c.json({ date, now: mytIso(now), hours, bays: bays.map((b) => ({ ...b, items: itemsOn(b.id) })) }, 200);
  });
}
