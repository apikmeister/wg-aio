import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { mySalesRoute, salePreviewRoute, saleRecordRoute } from "@wg/contract";
import { desc, eq } from "drizzle-orm";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { refreshAfterAnswer } from "../cache.js";
import type { Config } from "../config.js";
import { carSale, customer, listing, login, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse, Conflict } from "../jobs/change.js";
import { raiseState } from "../refunds/raise-state.js";
import { refundSubject } from "../refunds/refund-of.js";
import { carTitle } from "./lookups.js";
import { priceSale, recordSale, SaleNotFound } from "./sale.js";
import type { SaleChoice } from "./sale.js";

type Ctx = Context<AppEnv>;

export function saleRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit, outbox, cache } = deps;

  // the role first, then the buyer, who can't be the actor's own Customer; then the sale rules
  async function priced(c: Ctx, choice: SaleChoice) {
    const who = permittedActor(c, "showroom.recordSale");
    if ("refused" in who) return { refused: who.refused };
    const own = permittedActor(c, "showroom.recordSale", { customerId: choice.buyerCustomerId });
    if ("refused" in own) return { refused: own.refused };
    const now = await clock.now();
    try {
      return { now, actorId: who.actor.id, ...(await priceSale(db, choice, now)) };
    } catch (e) {
      if (e instanceof SaleNotFound) return { refused: problem(c, 404, "not-found") };
      if (e instanceof Conflict) return { refused: problem(c, 422, e.slug) };
      throw e;
    }
  }

  app.openapi(salePreviewRoute, async (c) => {
    const sale = await priced(c, c.req.valid("json"));
    if ("refused" in sale) return sale.refused;
    return c.json(sale.view, 200);
  });

  app.openapi(saleRecordRoute, async (c) => {
    const { payments, ...choice } = c.req.valid("json");
    const checked = await priced(c, choice);
    if ("refused" in checked) return checked.refused;
    const { now, actorId } = checked;
    const record = actorAudit(c, audit, { branchId: null, customerId: choice.buyerCustomerId });
    const result = await commitOrRefuse(
      db,
      (tx) =>
        recordSale(
          tx,
          { outbox, audit, clubOrigin: config.origins.club, authSecret: config.authSecret },
          { ...choice, payments, actorId, now, record },
        ),
      "listing-not-available",
    );
    if ("refused" in result) return problem(c, 422, result.refused);
    refreshAfterAnswer(c, cache.refresh(["listings"]));
    const s = result.done;
    return c.json(
      {
        id: s.id,
        listingId: s.listingId,
        buyerCustomerId: s.buyerCustomerId,
        priceSen: s.priceSen,
        points: s.points,
        pointsValueSen: s.pointsValueSen,
        voucher: s.voucher,
        netSen: s.netSen,
        pointsEarned: s.pointsEarned,
        pointsAvailableAt: s.pointsAvailableAt.toISOString(),
        soldAt: s.soldAt.toISOString(),
        payments: s.payments.map((p) => ({
          id: p.id,
          method: p.method as (typeof payments)[number]["method"],
          amountSen: p.amountSen,
          reference: p.reference ?? "",
        })),
        welcomeVoucher: { id: s.welcomeVoucher.id, expiresAt: s.welcomeVoucher.expiresAt.toISOString() },
      },
      201,
    );
  });

  app.openapi(mySalesRoute, async (c) => {
    const who = permittedActor(c, "reports.view", { report: "mySales" });
    if ("refused" in who) return who.refused;
    // the Owner reads every report, so every sale
    const everyone = can(who.actor, "reports.view", {}).ok;
    const rows = await db
      .select({ sale: carSale, vehicle, buyer: customer, seller: login.staffDisplayName })
      .from(carSale)
      .innerJoin(listing, eq(listing.id, carSale.listingId))
      .innerJoin(vehicle, eq(vehicle.id, listing.vehicleId))
      .innerJoin(customer, eq(customer.id, carSale.buyerCustomerId))
      .leftJoin(login, eq(login.id, carSale.soldByLoginId))
      .where(everyone ? undefined : eq(carSale.soldByLoginId, who.actor.id))
      .orderBy(desc(carSale.soldAt), desc(carSale.id));
    const sales = await Promise.all(
      rows.map(async ({ sale, vehicle: v, buyer, seller }) => ({
        id: sale.id,
        soldAt: sale.soldAt.toISOString(),
        car: { listingId: sale.listingId, title: carTitle(v) },
        buyer: { id: buyer.id, name: buyer.name, phone: buyer.phone },
        netSen: sale.netSen,
        pointsGiven: sale.pointsEarned,
        status: sale.status,
        soldBy: { id: sale.soldByLoginId, name: seller ?? "" },
        refund: await raiseState(db, who.actor, { kind: "car_sale", id: sale.id }, refundSubject.carSale(sale)),
      })),
    );
    return c.json({ sales }, 200);
  });
}
