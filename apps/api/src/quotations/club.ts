import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { desc, eq } from "drizzle-orm";
import {
  clubQuotationAcceptRoute,
  clubQuotationAvailabilityRoute,
  clubQuotationDeclineRoute,
  clubQuotationRequestCreateRoute,
  clubQuotationRequestsRoute,
  clubQuotationRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { actorAudit } from "../http/actor-audit.js";
import { HOLD_MINUTES } from "../bookings/request.js";
import { loadBranch } from "../bookings/schedule.js";
import { claimHeldBy, claimSlot, holdOrConfirm, nextStarts } from "../bookings/service.js";
import type { Claim } from "../bookings/service.js";
import { currentTerms } from "../bookings/terms.js";
import {
  booking,
  branch,
  quotation,
  quotationLine,
  quotationRequest,
  termsAcceptance,
  vehicle,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { MINUTE, mytDay } from "../time.js";
import { acceptQuotation } from "./accepted.js";
import {
  depositFor,
  isOpen,
  latestQuotations,
  quotationView,
  requestableService,
  requestedServices,
  statusAt,
  takenUp,
} from "./quotes.js";
import type { QuotationSummary, RequestedService } from "./quotes.js";

type Ctx = Context<AppEnv>;
type Found = { q: typeof quotation.$inferSelect; request: typeof quotationRequest.$inferSelect };

class Closed extends Error {}

// whole minutes shared out over the lines, which run one after another
const shareOut = (total: number, parts: number) =>
  Array.from({ length: parts }, (_, i) => Math.floor((total * (i + 1)) / parts) - Math.floor((total * i) / parts));

const requestView = (
  r: typeof quotationRequest.$inferSelect,
  service: RequestedService | null,
  latest: QuotationSummary | null,
) => ({
  id: r.id,
  status: r.status,
  branchId: r.branchId,
  vehicleId: r.vehicleId,
  coverage: r.coverage,
  service,
  createdAt: r.createdAt.toISOString(),
  quotation: latest,
});

export function clubQuotationRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  // someone else's Quotation looks the same as one that isn't there
  async function findOwn(c: Ctx, id: string, permission: "quotation.view" | "quotation.act") {
    const [row] = await db
      .select({ q: quotation, request: quotationRequest })
      .from(quotation)
      .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
      .where(eq(quotation.id, id));
    return row && can(c.get("member"), permission, { customerId: row.request.customerId }).ok ? row : undefined;
  }

  const notOpen = (c: Ctx, q: Found["q"], now: Date) =>
    statusAt(q, now) === "expired" ? problem(c, 409, "quotation-expired") : problem(c, 409, "quotation-closed");

  // "days needed" means that many open days, each by its own opening hours
  async function startsFor({ q, request }: Found, day: string, now: Date) {
    const { "booking.lead_minutes": leadMin } = await numberSettings(db, ["booking.lead_minutes"]);
    const schedule = await loadBranch(db, request.branchId, now);
    const workMin = schedule.openMinutes(day, q.daysNeeded);
    return { schedule, slots: workMin > 0 ? schedule.slotsOn(day, workMin, leadMin * MINUTE) : [], workMin };
  }

  app.openapi(clubQuotationRequestCreateRoute, async (c) => {
    const { branchId, vehicleId, serviceId, coverage } = c.req.valid("json");
    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, vehicleId));
    const customerId = car?.ownerCustomerId;
    if (!customerId || !can(c.get("member"), "quotation.act", { customerId }).ok) {
      if (car && (await claimHeldBy(db, car.id, c.get("member").customerId))) return problem(c, 409, "vehicle-held");
      return problem(c, 404, "not-found");
    }
    const [place] = await db.select({ doesFilm: branch.doesFilm }).from(branch).where(eq(branch.id, branchId));
    if (!place) return problem(c, 404, "not-found");
    if (!place.doesFilm) return problem(c, 422, "no-film-here");
    const wanted = serviceId ? await requestableService(db, serviceId, branchId) : null;
    if (serviceId && !wanted) return problem(c, 422, "service-not-offered");

    // shown as when it was asked, so it goes by the Demo Clock
    const createdAt = await clock.now();
    const [row] = await db
      .insert(quotationRequest)
      .values({ branchId, customerId, vehicleId, serviceId: wanted?.id ?? null, coverage, status: "open", createdAt })
      .returning();
    return c.json(requestView(row!, wanted, null), 201);
  });

  app.openapi(clubQuotationRequestsRoute, async (c) => {
    const member = c.get("member");
    const { customerId } = member;
    if (!customerId || !can(member, "quotation.view", { customerId }).ok) return problem(c, 404, "not-found");
    const rows = await db
      .select()
      .from(quotationRequest)
      .where(eq(quotationRequest.customerId, customerId))
      .orderBy(desc(quotationRequest.createdAt), desc(quotationRequest.id));
    const latest = await latestQuotations(
      db,
      rows.map((r) => r.id),
      await clock.now(),
    );
    const serviceOf = await requestedServices(
      db,
      rows.map((r) => r.serviceId),
    );
    return c.json({ requests: rows.map((r) => requestView(r, serviceOf(r.serviceId), latest.get(r.id) ?? null)) }, 200);
  });

  app.openapi(clubQuotationRoute, async (c) => {
    const found = await findOwn(c, c.req.valid("param").id, "quotation.view");
    if (!found) return problem(c, 404, "not-found");
    return c.json((await quotationView(db, found.q.id, await clock.now()))!, 200);
  });

  app.openapi(clubQuotationAvailabilityRoute, async (c) => {
    const found = await findOwn(c, c.req.valid("param").id, "quotation.view");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);
    const { date } = c.req.valid("query");
    const { schedule, slots } = await startsFor(found, date, now);
    const free = await schedule.withFreeBays(db, slots, "film");
    return c.json(
      {
        date,
        daysNeeded: found.q.daysNeeded,
        starts: free.map((s) => ({ start: s.start.toISOString(), readyAt: s.end.toISOString() })),
        totalSen: found.q.totalSen,
        depositSen: await depositFor(db, found.q.totalSen),
        holdMinutes: HOLD_MINUTES,
      },
      200,
    );
  });

  app.openapi(clubQuotationAcceptRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await findOwn(c, id, "quotation.act");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);
    const { q, request } = found;
    const { customerId } = request;

    const [car] = await db.select().from(vehicle).where(eq(vehicle.id, request.vehicleId));
    if (car?.ownerCustomerId !== customerId) {
      if (car && (await claimHeldBy(db, car.id, customerId))) return problem(c, 409, "vehicle-held");
      return problem(c, 404, "not-found");
    }

    const { start: startAt, acceptTermsVersion } = c.req.valid("json");
    const start = new Date(startAt);
    const { schedule, slots, workMin } = await startsFor(found, mytDay(start), now);
    const slot = slots.find((s) => s.start.getTime() === start.getTime());
    if (!slot) return problem(c, 422, "start-not-offered");
    const terms = await currentTerms(db, customerId, now);
    if (terms && !terms.acceptedAt && acceptTermsVersion !== terms.version) {
      return problem(c, 422, "terms-not-accepted");
    }

    const depositSen = await depositFor(db, q.totalSen);
    const holdExpiresAt = depositSen > 0 ? new Date(now.getTime() + HOLD_MINUTES * MINUTE) : null;
    const quoted = await db
      .select()
      .from(quotationLine)
      .where(eq(quotationLine.quotationId, id))
      .orderBy(quotationLine.id);
    const minutes = shareOut(workMin, quoted.length);
    const record = actorAudit(c, audit, request);
    const claim: Claim = {
      schedule,
      slot,
      bayType: "film",
      booking: {
        branchId: request.branchId,
        customerId,
        vehicleId: car.id,
        kind: "quotation_work",
        status: holdExpiresAt ? "tentative" : "confirmed",
        holdExpiresAt,
        sizeClass: car.sizeClass,
        termsVersionId: terms?.id ?? null,
        quotationId: id,
        depositRequiredSen: depositSen,
        source: "online",
        createdByLoginId: c.get("auth").login.id,
      },
      lines: quoted.map((l, i) => ({
        serviceId: l.serviceId,
        quotationLineId: l.id,
        priceSen: l.priceSen,
        durationMin: minutes[i]!,
      })),
    };
    const made = await claimSlot(db, claim, {
      before: async (tx) => {
        const [locked] = await tx.select().from(quotation).where(eq(quotation.id, id)).for("update");
        if (!isOpen(locked!, now)) throw new Closed();
        const [taken] = await tx.select({ id: booking.id }).from(booking).where(takenUp(id, now)).limit(1);
        if (taken) throw new Closed();
        if (terms && !terms.acceptedAt) {
          await tx
            .insert(termsAcceptance)
            .values({ customerId, termsVersionId: terms.id, acceptedAt: now, channel: "online" })
            .onConflictDoNothing();
        }
      },
      after: async (tx, { row, bay }) => {
        await record(
          {
            action: "booking.create",
            targetType: "booking",
            targetId: row.id,
            after: { status: row.status, quotationId: id, bay: bay.code, start: slot.start, end: slot.end, depositSen },
          },
          tx,
        );
        const checkoutId = await holdOrConfirm(tx, outbox, row);
        if (!checkoutId) await acceptQuotation(tx, id, record);
        return { row, bay, checkoutId };
      },
    }).catch((e: unknown) => {
      if (e instanceof Closed) return "closed" as const;
      throw e;
    });
    if (made === "closed") return problem(c, 409, "quotation-closed");
    if (!made) {
      return problem(c, 409, "just-taken", { nextStarts: await nextStarts(db, schedule, slots, slot.start, "film") });
    }

    const { row, bay, checkoutId } = made;
    return c.json(
      {
        id: row.id,
        code: row.code,
        kind: row.kind,
        status: row.status,
        branchId: row.branchId,
        vehicleId: row.vehicleId,
        bay,
        start: slot.start.toISOString(),
        readyAt: slot.end.toISOString(),
        holdExpiresAt: holdExpiresAt?.toISOString() ?? null,
        totalSen: q.totalSen,
        depositSen,
        checkoutId,
        termsVersion: terms?.version ?? null,
      },
      201,
    );
  });

  app.openapi(clubQuotationDeclineRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await findOwn(c, id, "quotation.act");
    if (!found) return problem(c, 404, "not-found");
    const now = await clock.now();
    if (!isOpen(found.q, now)) return notOpen(c, found.q, now);

    const record = actorAudit(c, audit, found.request);
    const declined = await db.transaction(async (tx) => {
      const [locked] = await tx.select().from(quotation).where(eq(quotation.id, id)).for("update");
      if (!isOpen(locked!, now)) return false;
      // a Deposit being paid right now settles it first
      const [taken] = await tx.select({ id: booking.id }).from(booking).where(takenUp(id, now)).limit(1);
      if (taken) return false;
      await tx.update(quotation).set({ status: "declined" }).where(eq(quotation.id, id));
      await tx.update(quotationRequest).set({ status: "closed" }).where(eq(quotationRequest.id, found.request.id));
      await record(
        {
          action: "quotation.decline",
          targetType: "quotation",
          targetId: id,
          before: { status: "issued" },
          after: { status: "declined" },
        },
        tx,
      );
      return true;
    });
    if (!declined) return problem(c, 409, "quotation-closed");
    return c.json((await quotationView(db, id, now))!, 200);
  });
}
