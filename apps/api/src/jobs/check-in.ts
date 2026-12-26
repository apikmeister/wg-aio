import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { randomInt } from "node:crypto";
import { checkInEditRoute, checkInLookupRoute, checkInRoute, checkInUndoRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { currentTerms } from "../bookings/terms.js";
import { resolveCheckInToken } from "../club/check-in-qr.js";
import { customerCard, vehicleCard } from "../customers.js";
import {
  agreedWork,
  agreedWorkLine,
  bay,
  bayClaim,
  booking,
  bookingLine,
  customer,
  job,
  jobEvent,
  ownershipTransfer,
  photo,
  quotationLine,
  service,
  termsAcceptance,
  vehicle,
} from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { normalisePlate } from "../plate.js";
import { addDays, mytAt, mytDay } from "../time.js";
import { jobLookup, refuseAtStep } from "./access.js";
import { addVersion, bookedLines, latestVersion, lockVersion, repriced, wasSent } from "./agreed-work.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import type { Acting } from "./change.js";
import { adminJobView } from "./view.js";

// no 0/O or 1/I, so it reads out loud at the counter
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const newJobCode = () =>
  `J${Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("")}`;

export function checkInRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, storage } = deps;
  const jobFor = jobLookup(deps);

  app.openapi(checkInLookupRoute, async (c) => {
    const body = c.req.valid("json");
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "checkin.perform", { branchId: body.branchId }).ok) return problem(c, 403, "forbidden");

    let match: SQL;
    if ("qrToken" in body) {
      const scanned = await resolveCheckInToken(db, body.qrToken);
      if (!scanned) return c.json({ bookings: [] }, 200);
      const [at] = await db
        .select({ branchId: booking.branchId })
        .from(booking)
        .where(eq(booking.id, scanned.bookingId));
      // a QR from another Branch, or for the actor's own Vehicle, is refused outright and says which
      if (at!.branchId !== body.branchId || !can(actor, "checkin.perform", { branchId: at!.branchId }).ok) {
        return problem(c, 403, "forbidden", { refusal: "other-branch" });
      }
      if (!can(actor, "checkin.perform", { branchId: at!.branchId, customerId: scanned.customerId }).ok) {
        return problem(c, 403, "forbidden", { refusal: "own-customer" });
      }
      match = eq(booking.id, scanned.bookingId);
    } else if ("phone" in body) {
      match = eq(customer.phone, body.phone);
    } else {
      match = eq(vehicle.plateNormalised, normalisePlate(body.plate));
    }

    const now = await clock.now();
    const today = mytDay(now);
    const rows = await db
      .select({
        booking,
        start: sql<string>`lower(${booking.timeRange})`,
        end: sql<string>`upper(${booking.timeRange})`,
        customer: customerCard,
        vehicle: vehicleCard,
        bay: { id: bay.id, code: bay.code },
      })
      .from(booking)
      .innerJoin(bay, eq(bay.id, booking.bayId))
      .innerJoin(customer, eq(customer.id, booking.customerId))
      .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
      .where(
        and(
          eq(booking.branchId, body.branchId),
          eq(booking.status, "confirmed"),
          sql`lower(${booking.timeRange}) >= ${mytAt(today).toISOString()}::timestamptz`,
          sql`lower(${booking.timeRange}) < ${mytAt(addDays(today, 1)).toISOString()}::timestamptz`,
          match,
        ),
      )
      .orderBy(sql`lower(${booking.timeRange})`);

    const allowed = rows.filter(
      (r) => can(actor, "checkin.perform", { branchId: r.booking.branchId, customerId: r.customer.id }).ok,
    );
    const vehicleIds = allowed.map((r) => r.vehicle.id);
    const held = vehicleIds.length
      ? await db
          .select({
            id: ownershipTransfer.id,
            vehicleId: ownershipTransfer.vehicleId,
            toCustomer: { id: customer.id, name: customer.name },
          })
          .from(ownershipTransfer)
          .innerJoin(customer, eq(customer.id, ownershipTransfer.toCustomerId))
          .where(and(inArray(ownershipTransfer.vehicleId, vehicleIds), eq(ownershipTransfer.status, "held")))
          .orderBy(ownershipTransfer.id)
      : [];
    const lines = allowed.length
      ? await db
          .select({
            bookingId: bookingLine.bookingId,
            priceSen: bookingLine.priceSen,
            serviceName: service.name,
            quotationName: quotationLine.description,
          })
          .from(bookingLine)
          .leftJoin(service, eq(service.id, bookingLine.serviceId))
          .leftJoin(quotationLine, eq(quotationLine.id, bookingLine.quotationLineId))
          .where(
            inArray(
              bookingLine.bookingId,
              allowed.map((r) => r.booking.id),
            ),
          )
          .orderBy(bookingLine.bookingId, bookingLine.seq)
      : [];
    const bookings = await Promise.all(
      allowed.map(async (r) => {
        const mine = lines.filter((l) => l.bookingId === r.booking.id);
        const terms = r.booking.termsVersionId ? undefined : await currentTerms(db, r.customer.id, now);
        return {
          id: r.booking.id,
          code: r.booking.code,
          kind: r.booking.kind,
          source: r.booking.source,
          start: new Date(r.start).toISOString(),
          readyAt: new Date(r.end).toISOString(),
          customer: r.customer,
          vehicle: r.vehicle,
          bay: r.bay,
          services: mine.flatMap((l) => {
            const name = l.serviceName ?? l.quotationName;
            return name ? [name as { en: string; ms?: string; "zh-CN"?: string }] : [];
          }),
          totalSen: mine.reduce((sum, l) => sum + l.priceSen, 0),
          termsToAccept: terms && !terms.acceptedAt ? terms.version : null,
          heldTransfers: held
            .filter((h) => h.vehicleId === r.vehicle.id)
            .map(({ id, toCustomer }) => ({ id, toCustomer })),
        };
      }),
    );
    return c.json({ bookings }, 200);
  });

  app.openapi(checkInRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { mileageKm, damageNotes, sizeClass, termsAcceptedVersion, confirmTransferId } = c.req.valid("json");
    const actor = c.get("auth").actor;
    const [found] = await db
      .select({ booking, start: sql<string>`lower(${booking.timeRange})` })
      .from(booking)
      .where(eq(booking.id, id));
    if (!found) return problem(c, 404, "not-found");
    const booked = found.booking;
    const target = { branchId: booked.branchId, customerId: booked.customerId };
    if (!actor || !can(actor, "checkin.perform", target).ok) return problem(c, 403, "forbidden");
    if (booked.status !== "confirmed") return problem(c, 409, "booking-not-confirmed");
    const now = await clock.now();
    if (mytDay(new Date(found.start)) !== mytDay(now)) return problem(c, 422, "not-today");

    // a staff-made Booking or Inspection Visit is bound to the Terms here, with the Customer at the counter
    const terms = booked.termsVersionId ? undefined : await currentTerms(db, booked.customerId, now);
    const accepting = terms && !terms.acceptedAt;
    if (accepting && termsAcceptedVersion !== terms.version) return problem(c, 422, "terms-not-accepted");

    // another Vehicle's transfer looks the same as one that isn't there
    const [transfer] = confirmTransferId
      ? await db
          .select()
          .from(ownershipTransfer)
          .where(
            and(
              eq(ownershipTransfer.id, confirmTransferId),
              eq(ownershipTransfer.vehicleId, booked.vehicleId),
              eq(ownershipTransfer.status, "held"),
            ),
          )
      : [];
    if (confirmTransferId && !transfer) {
      return problem(c, 422, "transfer-not-held", {
        errors: [{ path: "confirmTransferId", message: "Not a held transfer for this Vehicle" }],
      });
    }
    const parties = transfer ? [transfer.toCustomerId, transfer.fromCustomerId] : [];
    for (const customerId of parties) {
      if (customerId && !can(actor, "checkin.perform", { branchId: booked.branchId, customerId }).ok) {
        return problem(c, 403, "forbidden");
      }
    }

    const size = sizeClass ?? booked.sizeClass;
    const lines = await repriced(db, await bookedLines(db, booked.id), size);
    const acting: Acting = { actorId: actor.id, record: actorAudit(c, audit, target), now };
    let made: typeof job.$inferSelect | undefined;

    const conflict = await commitOrConflict(db, async (tx) => {
      const [checked] = await tx
        .update(booking)
        .set({ status: "checked_in", termsVersionId: booked.termsVersionId ?? terms?.id ?? null })
        .where(and(eq(booking.id, id), eq(booking.status, "confirmed")))
        .returning();
      if (!checked) throw new Conflict("booking-not-confirmed");
      const [row] = await tx
        .insert(job)
        .values({
          code: newJobCode(),
          branchId: booked.branchId,
          bayId: booked.bayId,
          bookingId: booked.id,
          customerId: booked.customerId,
          vehicleId: booked.vehicleId,
          step: "checked_in",
          sizeClass: size,
          mileageKm,
          damageNotes: damageNotes ?? null,
          occupiedRange: booked.timeRange,
        })
        .returning();
      await tx.update(bayClaim).set({ bookingId: null, jobId: row!.id }).where(eq(bayClaim.bookingId, booked.id));
      if (sizeClass) await tx.update(vehicle).set({ sizeClass }).where(eq(vehicle.id, booked.vehicleId));
      await addVersion(tx, row!.id, 1, lines);
      if (accepting) {
        await tx
          .insert(termsAcceptance)
          .values({
            customerId: booked.customerId,
            termsVersionId: terms.id,
            acceptedAt: now,
            channel: "at_checkin",
            recordedByLoginId: actor.id,
          })
          .onConflictDoNothing();
        await acting.record(
          {
            action: "terms.accept",
            targetType: "booking",
            targetId: booked.id,
            after: { version: terms.version, channel: "at_checkin" },
          },
          tx,
        );
      }
      if (transfer) {
        const [confirmed] = await tx
          .update(ownershipTransfer)
          .set({ status: "confirmed", confirmedByLoginId: actor.id, confirmedAt: now })
          .where(and(eq(ownershipTransfer.id, transfer.id), eq(ownershipTransfer.status, "held")))
          .returning();
        if (!confirmed) throw new Conflict("transfer-not-held");
        await tx
          .update(vehicle)
          .set({ ownerCustomerId: transfer.toCustomerId, isStock: false })
          .where(eq(vehicle.id, transfer.vehicleId));
        await actorAudit(c, audit, { branchId: booked.branchId, customerId: transfer.toCustomerId })(
          {
            action: "ownership.confirm",
            targetType: "ownership_transfer",
            targetId: transfer.id,
            before: { status: "held", ownerCustomerId: transfer.fromCustomerId },
            after: { status: "confirmed", ownerCustomerId: transfer.toCustomerId, vehicleId: transfer.vehicleId },
          },
          tx,
        );
        // the Vehicle has its owner now, so anyone else's claim on it ends here
        const cancelled = await tx
          .update(ownershipTransfer)
          .set({ status: "cancelled" })
          .where(and(eq(ownershipTransfer.vehicleId, transfer.vehicleId), eq(ownershipTransfer.status, "held")))
          .returning();
        for (const other of cancelled) {
          await actorAudit(c, audit, { branchId: booked.branchId, customerId: other.toCustomerId })(
            {
              action: "ownership.cancel",
              targetType: "ownership_transfer",
              targetId: other.id,
              before: { status: "held" },
              after: { status: "cancelled", confirmedTransferId: transfer.id, vehicleId: other.vehicleId },
            },
            tx,
          );
        }
      }
      await tx.insert(jobEvent).values(timelineRow(row!.id, acting, { kind: "step", data: { step: "checked_in" } }));
      await acting.record(
        {
          action: "job.checkin",
          targetType: "job",
          targetId: row!.id,
          before: { bookingStatus: "confirmed", sizeClass: booked.sizeClass },
          after: { bookingId: booked.id, step: "checked_in", sizeClass: size, mileageKm },
        },
        tx,
      );
      made = row!;
    });
    if (conflict) return problem(c, 409, conflict);
    return c.json(await adminJobView(db, made!), 201);
  });

  app.openapi(checkInEditRoute, async (c) => {
    const found = await jobFor(c, c.req.valid("param").id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    const notNow = refuseAtStep(c, row.step, { at: ["checked_in"] });
    if (notNow) return notNow;
    const typed = c.req.valid("json");
    let edited = row;
    const conflict = await commitOrConflict(db, async (tx) => {
      const [saved] = await tx
        .update(job)
        .set(typed)
        .where(and(eq(job.id, row.id), eq(job.step, "checked_in")))
        .returning();
      if (!saved) throw new Conflict("job-closed");
      await acting.record(
        {
          action: "job.checkin_edit",
          targetType: "job",
          targetId: row.id,
          before: { mileageKm: row.mileageKm, damageNotes: row.damageNotes },
          after: typed,
        },
        tx,
      );
      edited = saved;
    });
    if (conflict) return problem(c, 409, conflict);
    return c.json(await adminJobView(db, edited), 200);
  });

  // the Job goes for good; the audit log keeps what was recorded
  app.openapi(checkInUndoRoute, async (c) => {
    const found = await jobFor(c, c.req.valid("param").id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    const notNow = refuseAtStep(c, row.step, { at: ["checked_in"] });
    if (notNow) return notNow;
    const { bookingId } = row;
    if (!bookingId) return problem(c, 409, "job-closed");

    let photos: { key: string }[] = [];
    const conflict = await commitOrConflict(db, async (tx) => {
      const latest = await latestVersion(tx, row.id);
      // sending takes the same lock, so a Job the Customer was asked about never goes
      const open = latest && (await lockVersion(tx, latest.id, "proposed"));
      if (!open || open.version !== 1 || (await wasSent(tx, row.id, 1))) throw new Conflict("agreed-work-closed");

      await tx.update(bayClaim).set({ bookingId, jobId: null, bayId: row.bayId }).where(eq(bayClaim.jobId, row.id));
      // the car is here, so the no-show sweep mustn't take the Booking
      await tx
        .update(booking)
        .set({ status: "confirmed", noShowUndoneAt: acting.now })
        .where(eq(booking.id, bookingId));
      await tx.delete(agreedWorkLine).where(eq(agreedWorkLine.agreedWorkId, open.id));
      await tx.delete(agreedWork).where(eq(agreedWork.jobId, row.id));
      await tx.delete(jobEvent).where(eq(jobEvent.jobId, row.id));
      photos = await tx.delete(photo).where(eq(photo.ownerId, row.id)).returning({ key: photo.objectKey });
      const [gone] = await tx
        .delete(job)
        .where(and(eq(job.id, row.id), eq(job.step, "checked_in")))
        .returning({ id: job.id });
      if (!gone) throw new Conflict("job-closed");
      await acting.record(
        {
          action: "job.checkin_undo",
          targetType: "job",
          targetId: row.id,
          before: {
            bookingId,
            code: row.code,
            mileageKm: row.mileageKm,
            damageNotes: row.damageNotes,
            photos: photos.length,
          },
          after: { bookingId, bookingStatus: "confirmed" },
        },
        tx,
      );
    });
    if (conflict) return problem(c, 409, conflict);
    await Promise.allSettled(photos.map((p) => storage.remove(p.key)));
    return c.json({ bookingId }, 200);
  });
}
