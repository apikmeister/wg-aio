import type { OpenAPIHono } from "@hono/zod-openapi";
import { adminEnquiriesRoute, enquiryCloseRoute, enquiryReopenRoute, publicEnquiryRoute } from "@wg/contract";
import { and, desc, eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { createLimiter } from "../auth/limits.js";
import type { Check, Rule } from "../auth/limits.js";
import { keyed } from "../auth/tokens.js";
import type { Config } from "../config.js";
import { customerByPhone } from "../customers.js";
import type { Db } from "../db/client.js";
import { enquiry, listing, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { malaysianMobile } from "../phone.js";
import { HOUR } from "../time.js";
import { carTitle, onPublicSite } from "./lookups.js";

const PER_IP: Rule = { limit: 10, windowMs: HOUR };
const PER_PHONE: Rule = { limit: 3, windowMs: HOUR };

type Row = {
  enquiry: typeof enquiry.$inferSelect;
  listing: typeof listing.$inferSelect;
  vehicle: typeof vehicle.$inferSelect;
};

const enquiryView = ({ enquiry: e, listing: l, vehicle: v }: Row) => ({
  id: e.id,
  listing: { id: l.id, title: carTitle(v), status: l.status },
  name: e.name,
  phone: e.phone,
  wantsTestDrive: e.wantsTestDrive,
  customerId: e.customerId,
  status: e.status,
  receivedAt: e.createdAt.toISOString(),
});

const withListing = (db: Pick<Db, "select">) =>
  db
    .select({ enquiry, listing, vehicle })
    .from(enquiry)
    .innerJoin(listing, eq(listing.id, enquiry.listingId))
    .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId));

export function enquiryRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit } = deps;
  const limiter = createLimiter(db);
  const bucket = (name: string, value: string) => `${name}:${keyed(config.authSecret, value).toString("hex")}`;

  app.openapi(publicEnquiryRoute, async (c) => {
    const { listingId, name, phone: typed, wantsTestDrive } = c.req.valid("json");
    const now = clock.realNow();
    const ip = c.get("clientIp");
    const phone = malaysianMobile(typed);
    const checks: Check[] = [
      [ip && bucket("enquiry:ip", ip), PER_IP],
      [phone && bucket("enquiry:phone", phone), PER_PHONE],
    ];
    const wait = await limiter.waitFor(checks, now);
    if (wait > 0) return problem(c, 429, "too-many-requests", { retryAfterSeconds: wait });
    await limiter.hitAll(checks, now);
    if (!phone) return problem(c, 422, "invalid-phone");

    const [car] = await db
      .select({ status: listing.status })
      .from(listing)
      .where(and(eq(listing.id, listingId), onPublicSite));
    if (!car) return problem(c, 404, "not-found");
    if (car.status === "sold") return problem(c, 422, "listing-not-available");
    const known = await customerByPhone(db, phone);
    // Sales see when it came in, on the Demo Clock like the rest of their day
    const createdAt = await clock.now();
    await db
      .insert(enquiry)
      .values({ listingId, name, phone, wantsTestDrive, customerId: known?.id ?? null, status: "open", createdAt });
    return c.json({ name }, 201);
  });

  app.openapi(adminEnquiriesRoute, async (c) => {
    const who = permittedActor(c, "showroom.enquiries");
    if ("refused" in who) return who.refused;
    const { status } = c.req.valid("query");
    const rows = await withListing(db)
      .where(status ? eq(enquiry.status, status) : undefined)
      .orderBy(desc(enquiry.createdAt), desc(enquiry.id));
    return c.json({ enquiries: rows.map(enquiryView) }, 200);
  });

  app.openapi(enquiryCloseRoute, async (c) => {
    const who = permittedActor(c, "showroom.enquiries");
    if ("refused" in who) return who.refused;
    const { id } = c.req.valid("param");
    const [found] = await withListing(db).where(eq(enquiry.id, id));
    if (!found) return problem(c, 404, "not-found");
    const record = actorAudit(c, audit, { branchId: null, customerId: found.enquiry.customerId });
    const closed = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(enquiry)
        .set({ status: "closed" })
        .where(and(eq(enquiry.id, id), eq(enquiry.status, "open")))
        .returning();
      if (!row) return undefined;
      await record(
        {
          action: "enquiry.close",
          targetType: "enquiry",
          targetId: id,
          before: { status: "open" },
          after: { status: "closed" },
        },
        tx,
      );
      return row;
    });
    if (!closed) return problem(c, 409, "enquiry-closed");
    return c.json(enquiryView({ ...found, enquiry: closed }), 200);
  });

  app.openapi(enquiryReopenRoute, async (c) => {
    const who = permittedActor(c, "showroom.enquiries");
    if ("refused" in who) return who.refused;
    const { id } = c.req.valid("param");
    const [found] = await withListing(db).where(eq(enquiry.id, id));
    if (!found) return problem(c, 404, "not-found");
    const record = actorAudit(c, audit, { branchId: null, customerId: found.enquiry.customerId });
    const reopened = await db.transaction(async (tx) => {
      const [row] = await tx
        .update(enquiry)
        .set({ status: "open" })
        .where(and(eq(enquiry.id, id), eq(enquiry.status, "closed")))
        .returning();
      if (!row) return undefined;
      await record(
        {
          action: "enquiry.reopen",
          targetType: "enquiry",
          targetId: id,
          before: { status: "closed" },
          after: { status: "open" },
        },
        tx,
      );
      return row;
    });
    if (!reopened) return problem(c, 409, "enquiry-open");
    return c.json(enquiryView({ ...found, enquiry: reopened }), 200);
  });
}
