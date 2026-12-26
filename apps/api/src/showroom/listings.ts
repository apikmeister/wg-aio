import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Translated } from "@wg/contract";
import { adminListingsRoute, listingCreateRoute, listingEditRoute, listingStatusRoute } from "@wg/contract";
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import type { Db } from "../db/client.js";
import { listing, photo, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { DAY, mytDay } from "../time.js";
import { LINK_EXPIRY_MS } from "../uploads/storage.js";
import { priceChange, recondProblem, specsOf } from "./specs.js";

type Status = (typeof listing.$inferSelect)["status"];
type Row = { listing: typeof listing.$inferSelect; vehicle: typeof vehicle.$inferSelect };
type PhotoLink = { id: string; url: string; expiresAt: string };

const listed = { listing, vehicle };

const listingView = ({ listing: l, vehicle: v }: Row, photos: PhotoLink[], now: Date) => ({
  id: l.id,
  status: l.status,
  published: l.published,
  priceSen: l.priceSen,
  wasPriceSen: l.wasPriceSen,
  priceCutOn: l.priceCutAt && mytDay(l.priceCutAt),
  daysListed: l.listedAt && l.published && l.status !== "sold" ? daysBetween(l.listedAt, now) : null,
  description: l.description as z.infer<typeof Translated>,
  body: l.body,
  transmission: l.transmission,
  mileageKm: l.mileageKm,
  specs: specsOf(l),
  vehicle: { id: v.id, make: v.make, model: v.model, year: v.year, colour: v.colour, sizeClass: v.sizeClass },
  photos,
});

const daysBetween = (from: Date, to: Date) => (Date.parse(mytDay(to)) - Date.parse(mytDay(from))) / DAY;

// only a draft is off the public site
const publishedWhen = (status: Status) => status !== "draft";

const selectListings = (db: Pick<Db, "select">) =>
  db.select(listed).from(listing).innerJoin(vehicle, eq(vehicle.id, listing.vehicleId));

export function listingRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, audit, cache, clock, storage } = deps;
  const auditListing = (c: Parameters<typeof actorAudit>[0]) =>
    actorAudit(c, audit, { branchId: null, customerId: null });

  // each Listing's photos, oldest first, behind links that last 5 minutes
  async function views(rows: Row[]) {
    const ids = rows.map((r) => r.listing.id);
    const photos = ids.length
      ? await db
          .select()
          .from(photo)
          .where(and(eq(photo.purpose, "listing"), inArray(photo.ownerId, ids)))
          .orderBy(asc(photo.id))
      : [];
    const expiresAt = new Date(clock.realNow().getTime() + LINK_EXPIRY_MS).toISOString();
    const links = await Promise.all(
      photos.map(async (p) => ({
        ownerId: p.ownerId,
        link: { id: p.id, url: await storage.presignGet(p.objectKey, LINK_EXPIRY_MS / 1000), expiresAt },
      })),
    );
    const now = await clock.now();
    return rows.map((r) =>
      listingView(
        r,
        links.filter((l) => l.ownerId === r.listing.id).map((l) => l.link),
        now,
      ),
    );
  }

  app.openapi(adminListingsRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { status } = c.req.valid("query");
    const rows = await selectListings(db)
      .where(status ? eq(listing.status, status) : undefined)
      .orderBy(asc(listing.priceSen), asc(listing.id));
    return c.json({ listings: await views(rows) }, 200);
  });

  app.openapi(listingCreateRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { vehicle: car, status = "draft", specs = {}, ...details } = c.req.valid("json");
    const wrong = recondProblem(null, specs);
    if (wrong?.length) return problem(c, 422, "validation", { errors: wrong });
    const record = auditListing(c);
    const now = await clock.now();
    const listedAt = publishedWhen(status) ? now : null;
    const made = await db.transaction(async (tx) => {
      const [stock] = await tx
        .insert(vehicle)
        .values({ ...car, isStock: true })
        .returning();
      const [row] = await tx
        .insert(listing)
        .values({ vehicleId: stock!.id, ...details, ...specs, status, published: publishedWhen(status), listedAt })
        .returning();
      await record(
        {
          action: "listing.create",
          targetType: "listing",
          targetId: row!.id,
          after: { vehicleId: stock!.id, priceSen: row!.priceSen, status, published: row!.published },
        },
        tx,
      );
      return { listing: row!, vehicle: stock! };
    });
    await cache.refresh(["listings"]);
    return c.json(listingView(made, [], now), 201);
  });

  app.openapi(listingEditRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { id } = c.req.valid("param");
    const edit = c.req.valid("json");
    const { vehicle: car, specs = {}, ...rest } = edit;
    const details = { ...rest, ...specs };
    const record = auditListing(c);
    const now = await clock.now();
    const edited = await db.transaction(async (tx) => {
      const [found] = await selectListings(tx).where(eq(listing.id, id)).for("update");
      if (!found) return "missing" as const;
      if (found.listing.status === "sold") return "sold" as const;
      const wrong = recondProblem(found.listing, specs);
      if (wrong?.length) return { wrong };
      const [row] = Object.keys(details).length
        ? await tx
            .update(listing)
            .set({ ...details, ...(found.listing.published ? priceChange(found.listing, rest.priceSen, now) : {}) })
            .where(eq(listing.id, id))
            .returning()
        : [found.listing];
      const [stock] =
        car && Object.keys(car).length
          ? await tx.update(vehicle).set(car).where(eq(vehicle.id, found.vehicle.id)).returning()
          : [found.vehicle];
      const was = <T extends object>(from: T, keys: object) =>
        Object.fromEntries(Object.keys(keys).map((k) => [k, from[k as keyof T]]));
      await record(
        {
          action: "listing.edit",
          targetType: "listing",
          targetId: id,
          before: { ...was(found.listing, details), ...(car ? { vehicle: was(found.vehicle, car) } : {}) },
          after: edit,
        },
        tx,
      );
      return { listing: row!, vehicle: stock! };
    });
    if (edited === "missing") return problem(c, 404, "not-found");
    if (edited === "sold") return problem(c, 409, "listing-sold");
    if ("wrong" in edited) return problem(c, 422, "validation", { errors: edited.wrong });
    await cache.refresh(["listings"]);
    return c.json((await views([edited]))[0]!, 200);
  });

  app.openapi(listingStatusRoute, async (c) => {
    const who = permittedActor(c, "showroom.listings");
    if ("refused" in who) return who.refused;
    const { id } = c.req.valid("param");
    const { status } = c.req.valid("json");
    const [found] = await selectListings(db).where(eq(listing.id, id));
    if (!found) return problem(c, 404, "not-found");
    const record = auditListing(c);
    const listedAt = found.listing.listedAt ?? (publishedWhen(status) ? await clock.now() : null);
    const changed = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(listing)
        .set({ status, published: publishedWhen(status), listedAt })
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
    return c.json((await views([{ listing: changed, vehicle: found.vehicle }]))[0]!, 200);
  });
}
