import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { checkInJobRoute, clubJobRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { addOnRules, bookable, menuFor } from "../bookings/menu.js";
import { branchRef } from "../club/branch-ref.js";
import type { Db } from "../db/client.js";
import { bay, branch, job, jobEvent, login, payment, photo, pointsLot, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { LINK_EXPIRY_MS } from "../uploads/storage.js";
import { withContact } from "../branches/lookups.js";
import { agreedServices } from "../club/garage.js";
import { agreedWorkView } from "./agreed-work.js";
import { keptOn } from "./bill.js";
import { activeDetailers, bookingCode, customerName } from "./lookups.js";
import { adminJobView } from "./view.js";

type Purpose = (typeof photo.$inferSelect)["purpose"];
type Step = (typeof job.$inferSelect)["step"];

// a Job's photos of the given kinds, each with a link that lasts 5 minutes
export function jobPhotoLinks({ db, clock, storage }: Pick<Deps, "db" | "clock" | "storage">) {
  return async (jobId: string, purposes: Purpose[]) => {
    const rows = await db
      .select()
      .from(photo)
      .where(and(eq(photo.ownerId, jobId), inArray(photo.purpose, purposes)))
      .orderBy(asc(photo.id));
    const expiresAt = new Date(clock.realNow().getTime() + LINK_EXPIRY_MS).toISOString();
    return Promise.all(
      rows.map(async (p) => ({
        id: p.id,
        purpose: p.purpose,
        url: await storage.presignGet(p.objectKey, LINK_EXPIRY_MS / 1000),
        expiresAt,
      })),
    );
  };
}

// what a collected Job came to in money kept, and the Points it earned
async function receiptOf(db: Db, row: typeof job.$inferSelect) {
  const deposit = row.bookingId
    ? await keptOn(db, and(eq(payment.bookingId, row.bookingId), eq(payment.kind, "deposit")))
    : 0;
  const balance = await keptOn(db, and(eq(payment.jobId, row.id), eq(payment.kind, "balance")));
  const [earned] = await db
    .select({ points: sql<number>`coalesce(sum(${pointsLot.amount}), 0)::int` })
    .from(pointsLot)
    .where(and(eq(pointsLot.jobId, row.id), eq(pointsLot.category, "job_payment")));
  return { paidSen: deposit + balance, pointsEarned: earned!.points };
}

// what the check-in screen and the Member's Job tracker read
export function jobReadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db } = deps;
  const photoLinks = jobPhotoLinks(deps);

  const vehicleOf = async (id: string) => {
    const [row] = await db
      .select({ id: vehicle.id, plate: vehicle.plate, make: vehicle.make, model: vehicle.model })
      .from(vehicle)
      .where(eq(vehicle.id, id));
    return row!;
  };

  app.openapi(checkInJobRoute, async (c) => {
    const [row] = await db
      .select()
      .from(job)
      .where(eq(job.id, c.req.valid("param").id));
    if (!row) return problem(c, 404, "not-found");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "checkin.perform", { branchId: row.branchId, customerId: row.customerId }).ok) {
      return problem(c, 403, "forbidden");
    }

    const [jobBay] = await db.select({ id: bay.id, code: bay.code }).from(bay).where(eq(bay.id, row.bayId));
    const menu = await menuFor(db, row.branchId, row.sizeClass, { onlineOnly: false });

    return c.json(
      {
        job: await adminJobView(db, row),
        bookingCode: await bookingCode(db, row.bookingId),
        customer: await customerName(db, row.customerId),
        vehicle: await vehicleOf(row.vehicleId),
        bay: jobBay!,
        photos: await photoLinks(row.id, ["job_before"]),
        services: menu.map(bookable),
        addOnRules: addOnRules(menu),
        detailers: await activeDetailers(db, row.branchId),
      },
      200,
    );
  });

  // someone else's Job looks the same as one that isn't there
  app.openapi(clubJobRoute, async (c) => {
    const [found] = await db
      .select({ job, branch, readyAround: sql<string>`upper(${job.occupiedRange})` })
      .from(job)
      .innerJoin(branch, eq(branch.id, job.branchId))
      .where(eq(job.id, c.req.valid("param").id));
    if (!found || !can(c.get("member"), "club.view", { customerId: found.job.customerId }).ok) {
      return problem(c, 404, "not-found");
    }
    const row = found.job;

    const events = await db
      .select({ at: jobEvent.at, data: jobEvent.data })
      .from(jobEvent)
      .where(and(eq(jobEvent.jobId, row.id), eq(jobEvent.kind, "step")))
      .orderBy(asc(jobEvent.at), asc(jobEvent.id));
    const [detailer] = row.assignedDetailerId
      ? await db.select({ name: login.staffDisplayName }).from(login).where(eq(login.id, row.assignedDetailerId))
      : [];
    const work = await agreedWorkView(db, row);
    const services = await agreedServices(db, [row.id]);

    return c.json(
      {
        id: row.id,
        code: row.code,
        step: row.step,
        branch: withContact({ ...branchRef(found.branch), phone: found.branch.phone }),
        vehicle: await vehicleOf(row.vehicleId),
        readyAround: new Date(found.readyAround).toISOString(),
        steps: events.map((e) => ({ step: (e.data as { step: Step }).step, at: e.at.toISOString() })),
        detailerName: detailer?.name ?? null,
        agreedWork: { version: work.version, status: work.status, awaitingCustomer: work.awaitingCustomer },
        photos: await photoLinks(row.id, ["job_before", "job_after"]),
        ...services.again(row.id),
        receipt: row.step === "collected" ? await receiptOf(db, row) : null,
      },
      200,
    );
  });
}
