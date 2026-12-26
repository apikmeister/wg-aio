import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, gte, inArray, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import type { PublicListingStatus, Translated } from "@wg/contract";
import {
  publicBookingTermsRoute,
  publicBranchesRoute,
  publicCatalogueRoute,
  publicClockRoute,
  publicListingPhotoRoute,
  publicListingRoute,
  publicListingsRoute,
  publicPointsRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { depositRule } from "../bookings/pricing.js";
import { HOLD_MINUTES } from "../bookings/request.js";
import { depositRuleOf, termsInForce } from "../bookings/terms.js";
import { branchesByName, branchName } from "../branches/lookups.js";
import { serviceSummary } from "../catalogue.js";
import { branch, branchHours, closedDate, listing, photo, service, serviceRate, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { POINTS_RULE } from "../points.js";
import { numberSettings } from "../settings.js";
import { carTitle, onPublicSite, showroomContact, showroomFinance } from "../showroom/lookups.js";
import { specsOf } from "../showroom/specs.js";
import { hhmm, mytDay } from "../time.js";
import { LINK_EXPIRY_MS } from "../uploads/storage.js";

export function publicRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, storage } = deps;

  app.openapi(publicClockRoute, async (c) => c.json({ now: (await clock.now()).toISOString() }, 200));

  // staff-only Services such as the Inspection Visit stay off the public list
  app.openapi(publicCatalogueRoute, async (c) => {
    const services = await db
      .select()
      .from(service)
      .where(or(eq(service.bookableOnline, true), eq(service.pricing, "quotation")))
      .orderBy(asc(service.sort), asc(service.code));
    const rates = await db.select().from(serviceRate).orderBy(asc(serviceRate.sizeClass));
    return c.json(
      {
        services: services.map((s) => ({
          ...serviceSummary(s),
          pricing: s.pricing,
          fromSen: s.fromSen,
          rates: rates
            .filter((r) => r.serviceId === s.id)
            .map(({ sizeClass, priceSen, durationMin }) => ({ sizeClass, priceSen, durationMin })),
        })),
      },
      200,
    );
  });

  // no Stock or vehicle ids on the public site
  async function publicListings(where?: SQL) {
    const [contact, finance] = await Promise.all([showroomContact(db), showroomFinance(db)]);
    const rows = await db
      .select({ listing, vehicle })
      .from(listing)
      .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
      .where(and(onPublicSite, where))
      .orderBy(asc(listing.status), asc(listing.priceSen), asc(listing.id));
    const ids = rows.map((r) => r.listing.id);
    const photos = ids.length
      ? await db
          .select({ id: photo.id, ownerId: photo.ownerId })
          .from(photo)
          .where(and(eq(photo.purpose, "listing"), inArray(photo.ownerId, ids)))
          .orderBy(asc(photo.id))
      : [];
    return rows.map(({ listing: l, vehicle: v }) => ({
      id: l.id,
      status: l.status as z.infer<typeof PublicListingStatus>,
      title: [carTitle(v), l.variant].filter(Boolean).join(" "),
      make: v.make,
      model: v.model,
      year: v.year,
      priceSen: l.priceSen,
      mileageKm: l.mileageKm,
      body: l.body,
      colour: v.colour,
      transmission: l.transmission,
      description: l.description as z.infer<typeof Translated>,
      specs: specsOf(l),
      photos: photos
        .filter((p) => p.ownerId === l.id)
        .map((p) => ({ id: p.id, url: `/api/public/listings/${l.id}/photos/${p.id}` })),
      finance,
      listedAt: l.listedAt?.toISOString() ?? null,
      wasPriceSen: l.wasPriceSen,
      priceCutAt: l.priceCutAt?.toISOString() ?? null,
      showroom: contact,
    }));
  }

  app.openapi(publicListingsRoute, async (c) => c.json({ listings: await publicListings() }, 200));

  app.openapi(publicListingRoute, async (c) => {
    const [one] = await publicListings(eq(listing.id, c.req.valid("param").id));
    if (!one) return problem(c, 404, "not-found");
    return c.json(one, 200);
  });

  app.openapi(publicListingPhotoRoute, async (c) => {
    const { id, photoId } = c.req.valid("param");
    const [found] = await db
      .select({ objectKey: photo.objectKey })
      .from(photo)
      .innerJoin(listing, eq(listing.id, photo.ownerId))
      .where(and(eq(photo.id, photoId), eq(photo.purpose, "listing"), eq(listing.id, id), onPublicSite));
    if (!found) return problem(c, 404, "not-found");
    return c.redirect(await storage.presignGet(found.objectKey, LINK_EXPIRY_MS / 1000), 302);
  });

  app.openapi(publicBookingTermsRoute, async (c) => {
    const [terms, deposit] = await Promise.all([termsInForce(db, await clock.now()), depositRule(db)]);
    if (!terms) return problem(c, 404, "not-found");
    return c.json(
      {
        version: terms.version,
        body: terms.body as z.infer<typeof Translated>,
        publishedAt: terms.publishedAt.toISOString(),
        cutoffHours: terms.cutoffHours,
        depositRule: depositRuleOf(terms.depositRule),
        deposit,
        holdMinutes: HOLD_MINUTES,
      },
      200,
    );
  });

  app.openapi(publicPointsRoute, async (c) => {
    const s = await numberSettings(db, [
      "earn.detailing_points_per_rm",
      "earn.car_rm_per_point",
      "car_discount.cap_sen",
    ]);
    return c.json(
      {
        detailingPointsPerRm: s["earn.detailing_points_per_rm"],
        carRmPerPoint: s["earn.car_rm_per_point"],
        carDiscountCapSen: s["car_discount.cap_sen"],
        pointsRule: POINTS_RULE,
      },
      200,
    );
  });

  app.openapi(publicBranchesRoute, async (c) => {
    const today = mytDay(await clock.now());
    const branches = await branchesByName(db, {
      ...branchName,
      address: branch.address,
      phone: branch.phone,
      mapUrl: branch.mapUrl,
      appointmentRecommended: branch.appointmentRecommended,
    });
    const hours = await db.select().from(branchHours).orderBy(asc(branchHours.weekday));
    const closed = await db.select().from(closedDate).where(gte(closedDate.date, today)).orderBy(asc(closedDate.date));
    return c.json(
      {
        branches: branches.map((b) => ({
          ...b,
          address: b.address as z.infer<typeof Translated>,
          hours: hours
            .filter((h) => h.branchId === b.id)
            .map((h) => ({
              weekday: h.weekday,
              opensAt: h.opensAt && hhmm(h.opensAt),
              closesAt: h.closesAt && hhmm(h.closesAt),
            })),
          // a date with no Branch closes them all
          closedDates: closed
            .filter((d) => d.branchId === null || d.branchId === b.id)
            .map((d) => ({ date: d.date, reason: d.reason as z.infer<typeof Translated> })),
        })),
      },
      200,
    );
  });
}
