import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { salePreviewRoute, saleRecordRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse, Conflict } from "../jobs/change.js";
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
          { outbox, audit, clubOrigin: config.origins.club },
          { ...choice, payments, actorId, now, record },
        ),
      "listing-not-available",
    );
    if ("refused" in result) return problem(c, 422, result.refused);
    await cache.refresh(["listings"]);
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
}
