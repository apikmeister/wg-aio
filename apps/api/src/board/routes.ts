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
  agreedWorkLine,
  bay,
  bookingLine,
  booking,
  branch,
  branchHours,
  closedDate,
  customer,
  job,
  login,
  quotationLine,
  service,
  vehicle,
  walkInEntry,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { mayCheckIn } from "../bookings/checks-in.js";
import { maskPhone } from "../phone.js";
import { DAY, hhmm, mytAt, mytDay, mytIso } from "../time.js";
import { estimateStarts } from "../walk-ins/queue.js";
import { loadBranch, ON_THE_BOARD } from "../bookings/schedule.js";
import type { BranchSchedule } from "../bookings/schedule.js";
import { jobsWithProblems } from "../jobs/problems.js";
import { bookingWork, walkInWork } from "../scheduling/work.js";

const epochMs = (bound: "lower" | "upper", range: AnyColumn) =>
  sql<number>`(extract(epoch FROM ${sql.raw(bound)}(${range})) * 1000)::float8`;

const vehicleAndCustomer = {
  make: vehicle.make,
  model: vehicle.model,
  plate: vehicle.plate,
  customerId: customer.id,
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
  return h?.opensAt && h.closesAt ? { opensAt: hhmm(h.opensAt), closesAt: hhmm(h.closesAt) } : null;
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

type Name = z.infer<typeof BoardItem>["services"][number];
type Work = { services: Name[]; totalSen: number };

const addLine = (work: Map<string, Work>, key: string, name: Name | null, priceSen: number) => {
  const w = work.get(key) ?? { services: [], totalSen: 0 };
  if (name) w.services.push(name);
  w.totalSen += priceSen;
  work.set(key, w);
};

// what each car is in for: a Job's latest Agreed Work if it has one, else the lines it was booked with
async function workOf(db: Db, bookingIds: string[], jobs: { id: string; bookingId: string | null }[]) {
  const booked = new Map<string, Work>();
  const agreed = new Map<string, Work>();
  const ids = [...new Set([...bookingIds, ...jobs.flatMap((j) => j.bookingId ?? [])])];
  const latest = jobs.length
    ? await db
        .selectDistinctOn([agreedWork.jobId], { id: agreedWork.id, jobId: agreedWork.jobId, status: agreedWork.status })
        .from(agreedWork)
        .where(
          inArray(
            agreedWork.jobId,
            jobs.map((j) => j.id),
          ),
        )
        .orderBy(agreedWork.jobId, desc(agreedWork.version))
    : [];
  const versions = latest.filter((v) => v.status !== "superseded");
  const [bookedRows, agreedRows] = await Promise.all([
    ids.length
      ? db
          .select({
            bookingId: bookingLine.bookingId,
            priceSen: bookingLine.priceSen,
            serviceName: service.name,
            quotationName: quotationLine.description,
          })
          .from(bookingLine)
          .leftJoin(service, eq(service.id, bookingLine.serviceId))
          .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
          .where(inArray(bookingLine.bookingId, ids))
          .orderBy(asc(bookingLine.bookingId), asc(bookingLine.seq))
      : [],
    versions.length
      ? db
          .select({
            agreedWorkId: agreedWorkLine.agreedWorkId,
            priceSen: agreedWorkLine.priceSen,
            custom: agreedWorkLine.customDescription,
            serviceName: service.name,
            quotationName: quotationLine.description,
          })
          .from(agreedWorkLine)
          .leftJoin(service, eq(service.id, agreedWorkLine.serviceId))
          .leftJoin(quotationLine, eq(quotationLine.id, agreedWorkLine.quotationLineId))
          .where(
            inArray(
              agreedWorkLine.agreedWorkId,
              versions.map((v) => v.id),
            ),
          )
          .orderBy(asc(agreedWorkLine.id))
      : [],
  ]);
  for (const r of bookedRows)
    addLine(booked, r.bookingId, (r.serviceName ?? r.quotationName) as Name | null, r.priceSen);
  const jobOf = new Map(versions.map((v) => [v.id, v.jobId]));
  for (const r of agreedRows) {
    const name = (r.serviceName ?? r.quotationName ?? (r.custom ? { en: r.custom } : null)) as Name | null;
    addLine(agreed, jobOf.get(r.agreedWorkId)!, name, r.priceSen);
  }
  const none: Work = { services: [], totalSen: 0 };
  return {
    booking: (id: string) => booked.get(id) ?? none,
    job: (j: { id: string; bookingId: string | null }) =>
      agreed.get(j.id) ?? (j.bookingId ? booked.get(j.bookingId) : undefined) ?? none,
  };
}

// Jobs whose overrun left a Booking with no Bay to go to
async function clashingJobs(db: Db, jobIds: string[]) {
  const rows = jobIds.length
    ? await db
        .select({ jobId: booking.clashJobId })
        .from(booking)
        .where(and(inArray(booking.clashJobId, jobIds), inArray(booking.status, ON_THE_BOARD)))
    : [];
  return new Set(rows.map((r) => r.jobId));
}

// the Walk-in Queue in order, each car with the Bay type and time its work needs and when it could start
async function waitingQueue(db: Db, schedule: BranchSchedule, branchId: string, now: Date) {
  const rows = await db
    .select({ entry: walkInEntry, sizeClass: vehicle.sizeClass, ...vehicleAndCustomer })
    .from(walkInEntry)
    .innerJoin(customer, eq(customer.id, walkInEntry.customerId))
    .innerJoin(vehicle, eq(vehicle.id, walkInEntry.vehicleId))
    .where(and(eq(walkInEntry.branchId, branchId), eq(walkInEntry.status, "waiting")))
    .orderBy(asc(walkInEntry.position));
  const works = await Promise.all(rows.map((r) => walkInWork(db, r.entry.serviceIds, r.sizeClass)));
  const starts = await estimateStarts(db, schedule, now, works);
  return rows.map((r, i) => ({
    id: r.entry.id,
    position: r.entry.position,
    make: r.make,
    model: r.model,
    plate: r.plate,
    customerId: r.customerId,
    name: r.name,
    phone: r.phone,
    estimatedStart: starts[i] ?? null,
    bayType: works[i]?.bayType ?? ("film" as const),
    durationMin: works[i]?.workMin ?? 0,
  }));
}

// a clashing Booking can go to a suitable Bay that is free for its whole time
async function suggestedMoves(
  db: Db,
  schedule: BranchSchedule,
  clashing: { id: string; start: number; end: number }[],
) {
  const moves = new Map<string, { bayId: string; start: string }>();
  for (const b of clashing) {
    const { bayType } = await bookingWork(db, b.id);
    const slot = { start: new Date(b.start), end: new Date(b.end) };
    const [free] = await schedule.withFreeBays(db, [slot], bayType);
    if (free) moves.set(b.id, { bayId: free.bay.id, start: mytIso(slot.start) });
  }
  return moves;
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
    const clashingBookings = bookings.filter((b) => b.clashJobId !== null);
    const isToday = date === mytDay(now);
    const schedule = isToday || clashingBookings.length > 0 ? await loadBranch(db, branchId, now) : undefined;
    const [agreedWorkOf, clashing, flagged, queue, moves, work] = await Promise.all([
      agreedWorkStates(db, jobIds),
      clashingJobs(db, jobIds),
      jobsWithProblems(db, jobIds),
      isToday && schedule ? waitingQueue(db, schedule, branchId, now) : [],
      schedule ? suggestedMoves(db, schedule, clashingBookings) : new Map<string, { bayId: string; start: string }>(),
      workOf(
        db,
        bookings.map((b) => b.id),
        jobs,
      ),
    ]);
    const view = decision.view === "full" ? "full" : "limited";
    const full = view === "full";
    type Shown = Pick<(typeof bookings)[number], "id" | "start" | "end" | keyof typeof vehicleAndCustomer>;
    const customerShown = (r: Pick<Shown, "customerId" | "name" | "phone">) =>
      full
        ? { id: r.customerId, name: r.name, phone: maskPhone(r.phone) }
        : { id: null, name: r.name.split(" ")[0] ?? "", phone: null };
    const vehicleShown = (r: Pick<Shown, "make" | "model" | "plate">) => ({
      make: r.make,
      model: r.model,
      plate: r.plate,
    });
    const shown = (r: Shown, w: Work) => ({
      id: r.id,
      start: mytIso(new Date(r.start)),
      end: mytIso(new Date(r.end)),
      vehicle: vehicleShown(r),
      customer: customerShown(r),
      services: w.services,
      totalSen: full ? w.totalSen : null,
    });
    const placed = [
      ...bookings.map((r) => ({
        bayId: r.bayId,
        item: {
          kind: "booking" as const,
          ...shown(r, work.booking(r.id)),
          clash: r.clashJobId !== null,
          status: BoardBookingStatus.parse(r.status),
          suggestedMove: moves.get(r.id) ?? null,
          canCheckIn: mayCheckIn(actor, { ...r, branchId }, new Date(r.start), now),
        },
      })),
      ...jobs.map((r) => ({
        bayId: r.bayId,
        item: {
          kind: "job" as const,
          ...shown(r, work.job(r)),
          clash: clashing.has(r.id),
          status: BoardJobStep.parse(r.status),
          booking: r.bookingId ? { id: r.bookingId, end: mytIso(new Date(r.bookedEnd)) } : null,
          agreedWork: agreedWorkOf(r.id),
          detailer: r.detailerId ? { id: r.detailerId, name: r.detailerName ?? "" } : null,
          openProblem: flagged.has(r.id),
        },
      })),
    ].sort((a, b) => a.item.start.localeCompare(b.item.start));
    const itemsOn = (bayId: string) => placed.filter((p) => p.bayId === bayId).map((p) => p.item);

    const shownBays = bays.map((b) => ({ ...b, items: itemsOn(b.id) })).filter((b) => b.active || b.items.length > 0);
    const shownQueue = queue.map((q) => ({
      id: q.id,
      position: q.position,
      vehicle: vehicleShown(q),
      customer: customerShown(q),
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
