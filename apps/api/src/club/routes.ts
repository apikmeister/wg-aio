import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import { clubBookingQrRoute, clubHomeRoute, clubVehicleRoute, clubVehiclesRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { customer } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { checkInQr } from "./check-in-qr.js";
import { listGarage, vehicleDetail } from "./garage.js";
import { nextVisit } from "./next-visit.js";
import { pointsSummary } from "./points.js";

// a club session always has a Customer; everything here is read through it
const sessionCustomer = (c: Context<AppEnv>) => c.get("auth").login.customerId!;

export function clubRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock } = deps;

  app.openapi(clubHomeRoute, async (c) => {
    const customerId = sessionCustomer(c);
    const [me] = await db.select().from(customer).where(eq(customer.id, customerId));
    return c.json(
      {
        tier: me!.tier,
        points: await pointsSummary(db, customerId, me!),
        nextVisit: await nextVisit(db, customerId, await clock.now()),
        vehicles: await listGarage(db, customerId),
      },
      200,
    );
  });

  app.openapi(clubVehiclesRoute, async (c) => c.json({ vehicles: await listGarage(db, sessionCustomer(c)) }, 200));

  app.openapi(clubBookingQrRoute, async (c) => {
    const qr = await checkInQr(db, config.authSecret, sessionCustomer(c), c.req.valid("param").bookingId);
    if (!qr.ok) return qr.reason === "not-found" ? problem(c, 404, qr.reason) : problem(c, 409, qr.reason);
    return c.body(qr.svg, 200, { "Content-Type": "image/svg+xml; charset=utf-8" });
  });

  // someone else's car gets the same 404 as one that isn't there
  app.openapi(clubVehicleRoute, async (c) => {
    const found = await vehicleDetail(db, sessionCustomer(c), c.req.valid("param").vehicleId);
    return found ? c.json(found, 200) : problem(c, 404, "not-found");
  });
}
