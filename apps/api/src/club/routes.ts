import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import {
  clubBookingQrRoute,
  clubBranchesRoute,
  clubHomeRoute,
  clubPreferencesRoute,
  clubVehicleRoute,
  clubVehiclesRoute,
  PREFERENCE_FIELDS,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { meFor } from "../auth/logins.js";
import { can } from "../auth/permissions.js";
import { memberBranches } from "../branches/routes.js";
import type { Config } from "../config.js";
import { customer, login } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { checkInQr } from "./check-in-qr.js";
import { memberCustomerId } from "./member.js";
import { listGarage, vehicleDetail } from "./garage.js";
import { nextVisit } from "./next-visit.js";
import { pointsSummary } from "./points.js";

export function clubRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(clubHomeRoute, async (c) => {
    const customerId = memberCustomerId(c);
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

  app.openapi(clubVehiclesRoute, async (c) => c.json({ vehicles: await listGarage(db, memberCustomerId(c)) }, 200));

  app.openapi(clubBookingQrRoute, async (c) => {
    const qr = await checkInQr(db, config.authSecret, memberCustomerId(c), c.req.valid("param").bookingId);
    if (!qr.ok) return qr.reason === "not-found" ? problem(c, 404, qr.reason) : problem(c, 409, qr.reason);
    return c.body(qr.svg, 200, { "Content-Type": "image/svg+xml; charset=utf-8" });
  });

  // someone else's car gets the same 404 as one that isn't there
  app.openapi(clubVehicleRoute, async (c) => {
    const found = await vehicleDetail(db, memberCustomerId(c), c.req.valid("param").vehicleId);
    return found ? c.json(found, 200) : problem(c, 404, "not-found");
  });

  app.openapi(clubBranchesRoute, async (c) => c.json({ branches: await memberBranches(db) }, 200));

  app.openapi(clubPreferencesRoute, async (c) => {
    const signedIn = c.get("auth").login;
    if (!can(c.get("member"), "profile.edit", { customerId: memberCustomerId(c) }).ok) {
      return problem(c, 404, "not-found");
    }
    const body = c.req.valid("json");
    const changed = PREFERENCE_FIELDS.filter((k) => body[k] !== undefined && body[k] !== signedIn[k]);
    if (!changed.length) return c.json(meFor(signedIn, "club"), 200);
    const pick = (from: typeof body | typeof signedIn) => Object.fromEntries(changed.map((k) => [k, from[k]]));
    const row = await db.transaction(async (tx) => {
      const [updated] = await tx.update(login).set(pick(body)).where(eq(login.id, signedIn.id)).returning();
      await audit.write(
        {
          action: "profile.update",
          actorLoginId: signedIn.id,
          customerId: signedIn.customerId,
          targetType: "login",
          targetId: signedIn.id,
          before: pick(signedIn),
          after: pick(body),
        },
        { clientIp: c.get("clientIp") },
        tx,
      );
      return updated!;
    });
    return c.json(meFor(row, "club"), 200);
  });
}
