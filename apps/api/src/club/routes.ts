import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, eq, sql } from "drizzle-orm";
import { clubBookingQrRoute, clubHomeRoute, clubVehicleRoute, clubVehiclesRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { booking, branch, customer, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { issueCheckInQr } from "./check-in-qr.js";
import { iso, listGarage, vehicleDetail } from "./garage.js";
import type { LocalText } from "./garage.js";
import { pointsSummary } from "./points.js";

// a club session always has a Customer; everything here is read through it
const sessionCustomer = (c: Context<AppEnv>) => c.get("auth").login.customerId!;

export function clubRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;

  async function nextVisit(customerId: string) {
    const [row] = await db
      .select({
        b: booking,
        start: sql<string>`lower(${booking.timeRange})`,
        end: sql<string>`upper(${booking.timeRange})`,
        branch: { id: branch.id, code: branch.code, name: branch.name },
        vehicle: { id: vehicle.id, plate: vehicle.plate, make: vehicle.make, model: vehicle.model },
      })
      .from(booking)
      .innerJoin(branch, eq(branch.id, booking.branchId))
      .innerJoin(vehicle, eq(vehicle.id, booking.vehicleId))
      .where(
        and(
          eq(booking.customerId, customerId),
          eq(booking.status, "confirmed"),
          sql`upper(${booking.timeRange}) > ${(await clock.now()).toISOString()}`,
        ),
      )
      .orderBy(asc(sql`lower(${booking.timeRange})`), asc(booking.id))
      .limit(1);
    if (!row) return null;
    return {
      id: row.b.id,
      code: row.b.code,
      status: row.b.status,
      start: iso(row.start),
      end: iso(row.end),
      branch: { ...row.branch, name: row.branch.name as LocalText },
      vehicle: row.vehicle,
    };
  }

  app.openapi(clubHomeRoute, async (c) => {
    const customerId = sessionCustomer(c);
    const [me] = await db.select().from(customer).where(eq(customer.id, customerId));
    return c.json(
      {
        tier: me!.tier,
        points: await pointsSummary(db, customerId, me!),
        nextVisit: await nextVisit(customerId),
        vehicles: await listGarage(db, customerId),
      },
      200,
    );
  });

  app.openapi(clubVehiclesRoute, async (c) => c.json({ vehicles: await listGarage(db, sessionCustomer(c)) }, 200));

  app.openapi(clubBookingQrRoute, async (c) => {
    const { bookingId } = c.req.valid("param");
    const svg = await db.transaction(async (tx) => {
      const [row] = await tx
        .select({ status: booking.status })
        .from(booking)
        .where(and(eq(booking.id, bookingId), eq(booking.customerId, sessionCustomer(c))))
        .for("update");
      if (!row) return 404 as const;
      if (row.status !== "confirmed") return 409 as const;
      return issueCheckInQr(tx, bookingId);
    });
    if (svg === 404) return problem(c, 404, "not-found");
    if (svg === 409) return problem(c, 409, "conflict");
    return c.body(svg, 200, { "Content-Type": "image/svg+xml; charset=utf-8" });
  });

  // someone else's car gets the same 404 as one that isn't there
  app.openapi(clubVehicleRoute, async (c) => {
    const found = await vehicleDetail(db, sessionCustomer(c), c.req.valid("param").vehicleId);
    return found ? c.json(found, 200) : problem(c, 404, "not-found");
  });
}
