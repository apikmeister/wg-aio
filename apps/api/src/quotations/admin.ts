import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
  adminQuotationIssueRoute,
  adminQuotationRequestsRoute,
  adminQuotationReviseRoute,
  adminQuotationRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { actorAudit } from "../http/actor-audit.js";
import { can } from "../auth/permissions.js";
import { booking, customer, photo, quotation, quotationRequest, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import {
  bookingsMade,
  insertQuotation,
  latestQuotations,
  linesPriceable,
  manageRefusal,
  mayManage,
  quotationView,
  requestedServices,
  takenUp,
} from "./quotes.js";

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
    const made = await bookingsMade(
      db,
      [...latest.values()].filter((q) => q.status === "accepted").map((q) => q.id),
    );
    const serviceOf = await requestedServices(
      db,
      rows.map(({ r }) => r.serviceId),
    );
    const requests = rows.map(({ r, customer, vehicle }) => ({
      id: r.id,
      status: r.status,
      branchId: r.branchId,
      coverage: r.coverage,
      service: serviceOf(r.serviceId),
      createdAt: r.createdAt.toISOString(),
      customer,
      vehicle,
      photoIds: photos.filter((p) => p.ownerId === r.id).map((p) => p.id),
      quotation: latest.get(r.id) ?? null,
      booking: made.get(latest.get(r.id)?.id ?? "") ?? null,
    }));
    return c.json({ requests }, 200);
  });

  app.openapi(adminQuotationIssueRoute, async (c) => {
    const { requestId, lines, daysNeeded } = c.req.valid("json");
    const [request] = await db.select().from(quotationRequest).where(eq(quotationRequest.id, requestId));
    const refused = manageRefusal(c, request);
    if (refused) return refused;
    if (!(await linesPriceable(db, lines))) return problem(c, 422, "service-not-offered");

    const now = await clock.now();
    const record = actorAudit(c, audit, request!);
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

  async function requestOf(quotationId: string) {
    const [found] = await db
      .select({ request: quotationRequest })
      .from(quotation)
      .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
      .where(eq(quotation.id, quotationId));
    return found?.request;
  }

  app.openapi(adminQuotationRoute, async (c) => {
    const { id } = c.req.valid("param");
    const refused = manageRefusal(c, await requestOf(id));
    if (refused) return refused;
    return c.json((await quotationView(db, id, await clock.now()))!, 200);
  });

  app.openapi(adminQuotationReviseRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { lines, daysNeeded } = c.req.valid("json");
    const request = await requestOf(id);
    const refused = manageRefusal(c, request);
    if (refused) return refused;
    if (!(await linesPriceable(db, lines))) return problem(c, 422, "service-not-offered");

    const now = await clock.now();
    const record = actorAudit(c, audit, request!);
    const made = await db
      .transaction(async (tx) => {
        // the same lock an accept takes, so one waits for the other
        const [old] = await tx.select().from(quotation).where(eq(quotation.id, id)).for("update");
        if (old?.status !== "issued" && old?.status !== "expired") throw new Conflict();
        // a Customer part way through paying the Deposit keeps the price they saw
        const [paying] = await tx.select({ id: booking.id }).from(booking).where(takenUp(id, now)).limit(1);
        if (paying) throw new Conflict();
        await tx.update(quotation).set({ status: "replaced" }).where(eq(quotation.id, id));
        const row = await insertQuotation(tx, {
          requestId: old.requestId,
          revision: old.revision + 1,
          replacesQuotationId: old.id,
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
            before: { quotationId: old.id, revision: old.revision, totalSen: old.totalSen },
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
}
