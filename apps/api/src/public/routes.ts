import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, gte, inArray, ne, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { z } from "zod";
import type { Translated } from "@wg/contract";
import {
  publicBookingTermsRoute,
  publicBranchesRoute,
  publicCatalogueRoute,
  publicClockRoute,
  publicListingPhotoRoute,
  publicListingRoute,
  publicListingsRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { termsInForce } from "../bookings/terms.js";
import { branchesByName, branchName } from "../branches/routes.js";
import { serviceSummary } from "../catalogue.js";
import { branch, branchHours, closedDate, listing, photo, service, serviceRate, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { carTitle } from "../showroom/lookups.js";
import { mytDay } from "../time.js";

// Postgres gives times as HH:MM:SS
const hhmm = (time: string | null) => time?.slice(0, 5) ?? null;

const onPublicSite = and(eq(listing.published, true), ne(listing.status, "draft"));
const PHOTO_LINK_SECONDS = 5 * 60;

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
          rates: rates
            .filter((r) => r.serviceId === s.id)
            .map(({ sizeClass, priceSen, durationMin }) => ({ sizeClass, priceSen, durationMin })),
        })),
      },
      200,
    );
  });

  // only what the drawer shows: no Stock or vehicle ids
  async function publicListings(where?: SQL) {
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
    return rows.map(({ listing: l, vehicle: v }) => {
      const first = photos.find((p) => p.ownerId === l.id);
      return {
        id: l.id,
        status: l.status as "available" | "reserved" | "sold",
        title: carTitle(v),
        priceSen: l.priceSen,
        mileageKm: l.mileageKm,
        body: l.body,
        colour: v.colour,
        transmission: l.transmission,
        photo: first ? { id: first.id, url: `/api/public/listings/${l.id}/photos/${first.id}` } : null,
      };
    });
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
    return c.redirect(await storage.presignGet(found.objectKey, PHOTO_LINK_SECONDS), 302);
  });

  app.openapi(publicBookingTermsRoute, async (c) => {
    const terms = await termsInForce(db, await clock.now());
    if (!terms) return problem(c, 404, "not-found");
    return c.json(
      {
        version: terms.version,
        body: terms.body as z.infer<typeof Translated>,
        publishedAt: terms.publishedAt.toISOString(),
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
            .map((h) => ({ weekday: h.weekday, opensAt: hhmm(h.opensAt), closesAt: hhmm(h.closesAt) })),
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
