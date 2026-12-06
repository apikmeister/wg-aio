import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, gt, inArray } from "drizzle-orm";
import { adminQuotationIssueRoute, adminQuotationRequestsRoute, adminQuotationReviseRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { bookingAudit } from "../bookings/audit.js";
import { can } from "../auth/permissions.js";
import { booking, customer, photo, quotation, quotationRequest, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { inspectionVisitRoutes } from "./inspection.js";
import { insertQuotation, latestQuotations, linesPriceable, mayManage, quotationView } from "./quotes.js";

class Conflict extends Error {}

export function adminQuotationRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  // the full phone is for Call and WhatsApp from the inbox
  app.openapi(adminQuotationRequestsRoute, async (c) => {
    const { branchId } = c.req.valid("query");
    const { actor } = c.get("auth");
    if (!actor || !can(actor, "quotation.manage", { branchId }).ok) return problem(c, 403, "forbidden");
    const rows = (
      await db
        .select({
          r: quotationRequest,
          customer: { id: customer.id, name: customer.name, phone: customer.phone },
          vehicle: {
            id: vehicle.id,
            plate: vehicle.plate,
            make: vehicle.make,
            model: vehicle.model,
            sizeClass: vehicle.sizeClass,
          },
        })
        .from(quotationRequest)
        .innerJoin(customer, eq(customer.id, quotationRequest.customerId))
        .innerJoin(vehicle, eq(vehicle.id, quotationRequest.vehicleId))
        .where(eq(quotationRequest.branchId, branchId))
        .orderBy(desc(quotationRequest.createdAt), desc(quotationRequest.id))
    ).filter(({ r }) => mayManage(c, r));
    const ids = rows.map(({ r }) => r.id);
    const photos = ids.length
      ? await db
          .select({ id: photo.id, ownerId: photo.ownerId })
          .from(photo)
          .where(and(eq(photo.purpose, "quotation_request"), inArray(photo.ownerId, ids)))
          .orderBy(asc(photo.id))
      : [];
    const latest = await latestQuotations(db, ids, await clock.now());
    const requests = rows.map(({ r, customer, vehicle }) => ({
      id: r.id,
      status: r.status,
      branchId: r.branchId,
      coverage: r.coverage,
      createdAt: r.createdAt.toISOString(),
      customer,
      vehicle,
      photoIds: photos.filter((p) => p.ownerId === r.id).map((p) => p.id),
      quotation: latest.get(r.id) ?? null,
    }));
    return c.json({ requests }, 200);
  });

  app.openapi(adminQuotationIssueRoute, async (c) => {
    const { requestId, lines, daysNeeded } = c.req.valid("json");
    const [request] = await db.select().from(quotationRequest).where(eq(quotationRequest.id, requestId));
    if (!request) return problem(c, 404, "not-found");
    if (!mayManage(c, request)) return problem(c, 403, "forbidden");
    if (!(await linesPriceable(db, lines))) return problem(c, 422, "service-not-offered");

    const now = await clock.now();
    const record = bookingAudit(c, audit, request);
    const made = await db
      .transaction(async (tx) => {
        const [locked] = await tx
          .select({ status: quotationRequest.status })
          .from(quotationRequest)
          .where(eq(quotationRequest.id, requestId))
          .for("update");
        if (locked!.status !== "open" && locked!.status !== "inspection_booked") throw new Conflict();
        const row = await insertQuotation(tx, {
          requestId,
          revision: 1,
          replacesQuotationId: null,
          issuedByLoginId: c.get("auth").login.id,
          lines,
          daysNeeded,
          now,
        });
        await tx.update(quotationRequest).set({ status: "quoted" }).where(eq(quotationRequest.id, requestId));
        await record(
          {
            action: "quotation.issue",
            targetType: "quotation",
            targetId: row.id,
            after: { requestId, revision: 1, totalSen: row.totalSen, daysNeeded, expiresAt: row.expiresAt },
          },
          tx,
        );
        return row;
      })
      .catch((e: unknown) => {
        if (e instanceof Conflict) return undefined;
        throw e;
      });
    if (!made) return problem(c, 409, "conflict");
    return c.json((await quotationView(db, made.id, now))!, 201);
  });

  app.openapi(adminQuotationReviseRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { lines, daysNeeded } = c.req.valid("json");
    const [found] = await db
      .select({ old: quotation, request: quotationRequest })
      .from(quotation)
      .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
      .where(eq(quotation.id, id));
    if (!found) return problem(c, 404, "not-found");
    if (!mayManage(c, found.request)) return problem(c, 403, "forbidden");
    if (!(await linesPriceable(db, lines))) return problem(c, 422, "service-not-offered");

    const now = await clock.now();
    const record = bookingAudit(c, audit, found.request);
    const made = await db
      .transaction(async (tx) => {
        await tx.select().from(quotationRequest).where(eq(quotationRequest.id, found.request.id)).for("update");
        // a Customer part way through paying the Deposit keeps the price they saw
        const [paying] = await tx
          .select({ id: booking.id })
          .from(booking)
          .where(and(eq(booking.quotationId, id), eq(booking.status, "tentative"), gt(booking.holdExpiresAt, now)));
        if (paying) throw new Conflict();
        const [replaced] = await tx
          .update(quotation)
          .set({ status: "replaced" })
          .where(and(eq(quotation.id, id), inArray(quotation.status, ["issued", "expired"])))
          .returning();
        if (!replaced) throw new Conflict();
        const row = await insertQuotation(tx, {
          requestId: replaced.requestId,
          revision: replaced.revision + 1,
          replacesQuotationId: replaced.id,
          issuedByLoginId: c.get("auth").login.id,
          lines,
          daysNeeded,
          now,
        });
        await record(
          {
            action: "quotation.issue",
            targetType: "quotation",
            targetId: row.id,
            before: { quotationId: replaced.id, revision: replaced.revision, totalSen: replaced.totalSen },
            after: { revision: row.revision, totalSen: row.totalSen, daysNeeded, expiresAt: row.expiresAt },
          },
          tx,
        );
        return row;
      })
      .catch((e: unknown) => {
        if (e instanceof Conflict) return undefined;
        throw e;
      });
    if (!made) return problem(c, 409, "quotation-closed");
    return c.json((await quotationView(db, made.id, now))!, 201);
  });

  inspectionVisitRoutes(app, deps);
}
