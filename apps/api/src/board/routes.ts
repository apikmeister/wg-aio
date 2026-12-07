import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { AnyColumn } from "drizzle-orm";
import { BoardBookingStatus, BoardJobStep, boardRoute } from "@wg/contract";
import type { BoardItem } from "@wg/contract";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import {
  agreedWork,
  bay,
  booking,
  branch,
  branchHours,
  closedDate,
  customer,
  job,
  login,
  vehicle,
  walkInEntry,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { maskPhone } from "../phone.js";
import { DAY, mytAt, mytDay, mytIso } from "../time.js";
import { walkInWork } from "./work.js";

const epochMs = (bound: "lower" | "upper", range: AnyColumn) =>
  sql<number>`(extract(epoch FROM ${sql.raw(bound)}(${range})) * 1000)::float8`;

const vehicleAndCustomer = {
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

type AgreedWorkState = Extract<z.infer<typeof BoardItem>, { kind: "job" }>["agreedWork"];

// each Job's latest Agreed Work status, for its card
async function agreedWorkStates(db: Db, jobIds: string[]) {
  const rows = jobIds.length
    ? await db
        .selectDistinctOn([agreedWork.jobId], { jobId: agreedWork.jobId, status: agreedWork.status })
        .from(agreedWork)
        .where(inArray(agreedWork.jobId, jobIds))
        .orderBy(agreedWork.jobId, desc(agreedWork.version))
    : [];
  const states = new Map(rows.map((r) => [r.jobId, r.status]));
  return (jobId: string): AgreedWorkState => {
    const status = states.get(jobId);
    return status && status !== "superseded" ? status : null;
  };
}

// Jobs whose overrun left a Booking with no Bay to go to
async function clashingJobs(db: Db, jobIds: string[]) {
  const rows = jobIds.length
    ? await db
        .select({ jobId: booking.clashJobId })
        .from(booking)
        .where(and(inArray(booking.clashJobId, jobIds), inArray(booking.status, ["tentative", "confirmed"])))
    : [];
  return new Set(rows.map((r) => r.jobId));
}

// the Walk-in Queue in order, each car with the Bay type and time its work needs
async function waitingQueue(db: Db, branchId: string) {
  const rows = await db
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass, ...vehicleAndCustomer })
    .from(walkInEntry)
    .innerJoin(customer, eq(customer.id, walkInEntry.customerId))
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.branchId, branchId), eq(walkInEntry.status, "waiting")))
    .orderBy(asc(walkInEntry.position));
  return Promise.all(
    rows.map(async ({ entry, sizeClass, ...r }) => {
      const work = await walkInWork(db, entry.serviceIds, sizeClass);
      return {
        ...r,
        id: entry.id,
        position: entry.position,
        estimatedStart: entry.estimatedStart,
        bayType: work?.bayType ?? ("film" as const),
        durationMin: work?.workMin ?? 0,
      };
    }),
  );
}

export function boardRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  app.openapi(boardRoute, async (c) => {
    const { actor } = c.get("auth");
    const { branchId, date } = c.req.valid("query");
    const now = await clock.now();
    const decision = actor ? can(actor, "board.view", { branchId, isToday: date === mytDay(now) }) : null;
    if (!decision?.ok) return problem(c, 403, "forbidden");
    const [found] = await db.select({ id: branch.id }).from(branch).where(eq(branch.id, branchId));
    if (!found) return problem(c, 404, "not-found");

    const from = mytAt(date);
    const to = new Date(from.getTime() + DAY);
    const day = sql`tstzrange(${from.toISOString()}::timestamptz, ${to.toISOString()}::timestamptz)`;

    const [bays, bookings, jobs, hours] = await Promise.all([
      db
        .select({ id: bay.id, code: bay.code, type: bay.type, active: bay.active })
        .from(bay)
        .where(eq(bay.branchId, branchId))
        .orderBy(asc(bay.type), asc(bay.code)),
      db
        .select({
          id: booking.id,
          bayId: booking.bayId,
          status: booking.status,
          clashJobId: booking.clashJobId,
          start: epochMs("lower", booking.timeRange),
          end: epochMs("upper", booking.timeRange),
          ...vehicleAndCustomer,
        })
        .from(booking)
        .innerJoin(customer, eq(customer.id, booking.customerId))
        .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
        .where(
          and(
            eq(booking.branchId, branchId),
            inArray(booking.status, BoardBookingStatus.options),
            or(ne(booking.status, "tentative"), gt(booking.holdExpiresAt, now)),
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
          bookingId: job.bookingId,
          bookedEnd: epochMs("upper", booking.timeRange),
          detailerId: login.id,
          detailerName: login.staffDisplayName,
          ...vehicleAndCustomer,
        })
        .from(job)
        .innerJoin(customer, eq(customer.id, job.customerId))
        .innerJoin(vehicle, eq(vehicle.id, job.vehicleId))
        .leftJoin(booking, eq(booking.id, job.bookingId))
        .leftJoin(login, eq(login.id, job.assignedDetailerId))
        .where(and(eq(job.branchId, branchId), ne(job.step, "cancelled"), sql`${job.occupiedRange} && ${day}`)),
      openingHours(db, branchId, date),
    ]);

    const jobIds = jobs.map((j) => j.id);
    const [agreedWorkOf, clashing, queue] = await Promise.all([
      agreedWorkStates(db, jobIds),
      clashingJobs(db, jobIds),
      date === mytDay(now) ? waitingQueue(db, branchId) : [],
    ]);
    const view = decision.view === "full" ? "full" : "limited";
    const full = view === "full";
    type Shown = Pick<(typeof bookings)[number], "id" | "start" | "end" | keyof typeof vehicleAndCustomer>;
    const person = (r: Pick<Shown, "name" | "phone">) =>
      full ? { name: r.name, phone: maskPhone(r.phone) } : { name: r.name.split(" ")[0] ?? "", phone: null };
    const car = (r: Pick<Shown, "make" | "model" | "plate">) => ({ make: r.make, model: r.model, plate: r.plate });
    const shown = (r: Shown) => ({
      id: r.id,
      start: mytIso(new Date(r.start)),
      end: mytIso(new Date(r.end)),
      vehicle: car(r),
      customer: person(r),
    });
    const placed = [
      ...bookings.map((r) => ({
        bayId: r.bayId,
        item: {
          kind: "booking" as const,
          ...shown(r),
          clash: r.clashJobId !== null,
          status: BoardBookingStatus.parse(r.status),
        },
      })),
      ...jobs.map((r) => ({
        bayId: r.bayId,
        item: {
          kind: "job" as const,
          ...shown(r),
          clash: clashing.has(r.id),
          status: BoardJobStep.parse(r.status),
          booking: r.bookingId ? { id: r.bookingId, end: mytIso(new Date(r.bookedEnd)) } : null,
          agreedWork: agreedWorkOf(r.id),
          detailer: r.detailerId ? { id: r.detailerId, name: r.detailerName ?? "" } : null,
        },
      })),
    ].sort((a, b) => a.item.start.localeCompare(b.item.start));
    const itemsOn = (bayId: string) => placed.filter((p) => p.bayId === bayId).map((p) => p.item);

    const shownBays = bays.map((b) => ({ ...b, items: itemsOn(b.id) })).filter((b) => b.active || b.items.length > 0);
    const shownQueue = queue.map((q) => ({
      id: q.id,
      position: q.position,
      vehicle: car(q),
      customer: person(q),
      bayType: q.bayType,
      durationMin: q.durationMin,
      estimatedStart: q.estimatedStart ? mytIso(q.estimatedStart) : null,
    }));
    return c.json(
      { view, pickDay: !decision.todayOnly, date, now: mytIso(now), hours, bays: shownBays, queue: shownQueue },
      200,
    );
  });
}
