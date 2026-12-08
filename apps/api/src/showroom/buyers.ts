import type { OpenAPIHono } from "@hono/zod-openapi";
import { buyerLookupRoute } from "@wg/contract";
import { and, desc, eq, ne } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { customerByPhone } from "../customers.js";
import type { Db } from "../db/client.js";
import { carSale, customer, listing, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { freeLots } from "../jobs/bill.js";
import { carTitle, carVouchers } from "./lookups.js";

type Reader = Pick<Db, "select">;

// what Sales sees: spendable Points, car Vouchers and the cars bought here, nothing about detailing
export async function salesCustomer(db: Reader, row: typeof customer.$inferSelect, now: Date) {
  const debt = row.pointsBalance < 0;
  const spendable = debt ? 0 : (await freeLots(db, row.id, now)).reduce((sum, l) => sum + l.free, 0);
  const bought = await db
    .select({ sale: carSale, vehicle })
    .from(carSale)
    .innerJoin(listing, eq(listing.id, carSale.listingId))
    .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
    .where(and(eq(carSale.buyerCustomerId, row.id), ne(carSale.status, "refunded")))
    .orderBy(desc(carSale.soldAt));
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    spendablePoints: spendable,
    pointsDebt: debt,
    vouchers: (await carVouchers(db, row.id, now)).map((v) => ({ ...v, expiresAt: v.expiresAt.toISOString() })),
    carsBought: bought.map(({ sale, vehicle: v }) => ({
      carSaleId: sale.id,
      listingId: sale.listingId,
      title: carTitle(v),
      priceSen: sale.priceSen,
      soldAt: sale.soldAt.toISOString(),
    })),
  };
}

export function buyerRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(buyerLookupRoute, async (c) => {
    const who = permittedActor(c, "showroom.recordSale");
    if ("refused" in who) return who.refused;
    const found = await customerByPhone(db, c.req.valid("json").phone);
    if (!found) return c.json({ status: "not_found" as const }, 200);
    const own = permittedActor(c, "showroom.recordSale", { customerId: found.id });
    if ("refused" in own) return own.refused;
    await actorAudit(c, audit, { branchId: null, customerId: found.id })(
      { action: "customer.view", targetType: "customer", targetId: found.id, after: { via: "showroom" } },
      db,
    );
    return c.json({ status: "found" as const, customer: await salesCustomer(db, found, await clock.now()) }, 200);
  });
}
