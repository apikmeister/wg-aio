import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Translated } from "@wg/contract";
import { adminListingsRoute, listingStatusRoute } from "@wg/contract";
import { and, asc, eq, ne } from "drizzle-orm";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { listing, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";

type Reader = Pick<Db, "select">;
type Status = (typeof listing.$inferSelect)["status"];

const listed = { listing, vehicle };

export const listingView = ({
  listing: l,
  vehicle: v,
}: {
  listing: typeof listing.$inferSelect;
  vehicle: typeof vehicle.$inferSelect;
}) => ({
  id: l.id,
  status: l.status,
  published: l.published,
  priceSen: l.priceSen,
  description: l.description as z.infer<typeof Translated>,
  body: l.body,
  transmission: l.transmission,
  mileageKm: l.mileageKm,
  vehicle: { id: v.id, make: v.make, model: v.model, year: v.year, colour: v.colour, sizeClass: v.sizeClass },
});

// only a draft is off the public site
export const publishedWhen = (status: Status) => status !== "draft";

export const findListing = async (db: Reader, id: string) =>
  (
    await db
      .select(listed)
      .from(listing)
      .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
      .where(eq(listing.id, id))
  )[0];

export function listingRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, audit, cache } = deps;

  app.openapi(adminListingsRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { status } = c.req.valid("query");
    const rows = await db
      .select(listed)
      .from(listing)
      .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
      .where(status ? eq(listing.status, status) : undefined)
      .orderBy(asc(listing.priceSen), asc(listing.id));
    return c.json({ listings: rows.map(listingView) }, 200);
  });

  app.openapi(listingStatusRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { id } = c.req.valid("param");
    const { status } = c.req.valid("json");
    const found = await findListing(db, id);
    if (!found) return problem(c, 404, "not-found");
    const record = actorAudit(c, audit, { branchId: null, customerId: null });
    const changed = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(listing)
        .set({ status, published: publishedWhen(status) })
        .where(and(eq(listing.id, id), ne(listing.status, "sold")))
        .returning();
      if (!row) return undefined;
      await record(
        {
          action: "listing.status",
          targetType: "listing",
          targetId: id,
          before: { status: found.listing.status, published: found.listing.published },
          after: { status, published: row.published },
        },
        tx,
      );
      return row;
    });
    if (!changed) return problem(c, 409, "listing-sold");
    await cache.refresh(["listings"]);
    return c.json(listingView({ listing: changed, vehicle: found.vehicle }), 200);
  });
}
