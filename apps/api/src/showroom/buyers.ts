import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Translated } from "@wg/contract";
import { buyerLookupRoute } from "@wg/contract";
import { and, asc, desc, eq, gt, ne } from "drizzle-orm";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { customerByPhone } from "../customers.js";
import type { Db } from "../db/client.js";
import { carSale, company, customer, listing, reward, vehicle, voucher } from "../db/schema/index.js";
import { freeLots } from "../jobs/bill.js";
import { showroomActor, showroomAudit } from "./access.js";
import { carTitle } from "./enquiries.js";

type Reader = Pick<Db, "select">;
type Name = z.infer<typeof Translated>;

export async function companyId(db: Reader, code: "wg_automotives" | "wg_detailing") {
  const [row] = await db.select({ id: company.id }).from(company).where(eq(company.code, code));
  return row!.id;
}

// a value Voucher of this Customer's that Wheelersgate Automotives takes off a car, with what it's worth
export async function carVouchers(db: Reader, customerId: string, now: Date) {
  const automotives = await companyId(db, "wg_automotives");
  const rows = await db
    .select({ voucher, name: reward.name })
    .from(voucher)
    .leftJoin(reward, eq(reward.id, voucher.rewardId))
    .where(
      and(
        eq(voucher.customerId, customerId),
        eq(voucher.companyId, automotives),
        eq(voucher.status, "active"),
        gt(voucher.expiresAt, now),
      ),
    )
    .orderBy(asc(voucher.expiresAt), asc(voucher.id));
  return rows.flatMap(({ voucher: v, name }) => {
    const valueSen = (v.covers as { valueSen?: unknown } | null)?.valueSen;
    return typeof valueSen === "number"
      ? [{ id: v.id, name: name as Name | null, valueSen, expiresAt: v.expiresAt }]
      : [];
  });
}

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
    const who = showroomActor(c, "showroom.recordSale");
    if ("refused" in who) return who.refused;
    const found = await customerByPhone(db, c.req.valid("json").phone);
    if (!found) return c.json({ status: "not_found" as const }, 200);
    const own = showroomActor(c, "showroom.recordSale", found.id);
    if ("refused" in own) return own.refused;
    await showroomAudit(c, audit)(
      {
        action: "customer.view",
        customerId: found.id,
        targetType: "customer",
        targetId: found.id,
        after: { via: "showroom" },
      },
      db,
    );
    return c.json({ status: "found" as const, customer: await salesCustomer(db, found, await clock.now()) }, 200);
  });
}
