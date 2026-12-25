import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq } from "drizzle-orm";
import {
  clubBookingQrRoute,
  clubBranchesRoute,
  clubHomeRoute,
  clubPreferencesRoute,
  clubVehicleCreateRoute,
  clubVehicleJobsRoute,
  clubVehicleRoute,
  clubVehiclesRoute,
} from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { meFor } from "../auth/logins.js";
import { can } from "../auth/permissions.js";
import { savePreferences } from "../auth/preferences.js";
import { memberBranches } from "../branches/lookups.js";
import type { Config } from "../config.js";
import { customer } from "../db/schema/index.js";
import { badCursor, decodeCursor, UUID } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { addVehicle } from "./add-vehicle.js";
import { checkInQr } from "./check-in-qr.js";
import { unreadClaim } from "./claim.js";
import { memberCustomerId } from "./member.js";
import { listGarage, vehicleDetail, vehicleJobsPage } from "./garage.js";
import { nextVisit } from "./next-visit.js";
import { pointsSummary } from "./points.js";

export function clubRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(clubHomeRoute, async (c) => {
    const customerId = memberCustomerId(c);
    const [me] = await db.select().from(customer).where(eq(customer.id, customerId));
    const now = await clock.now();
    return c.json(
      {
        tier: me!.tier,
        points: await pointsSummary(db, customerId, me!, now),
        nextVisit: await nextVisit(db, customerId, now),
        vehicles: await listGarage(db, customerId, now),
        claim: await unreadClaim(db, customerId),
      },
      200,
    );
  });

  app.openapi(clubVehiclesRoute, async (c) =>
    c.json({ vehicles: await listGarage(db, memberCustomerId(c), await clock.now()) }, 200),
  );

  // a plate in someone else's Garage comes back held, with nothing about its owner
  app.openapi(clubVehicleCreateRoute, async (c) => {
    const customerId = memberCustomerId(c);
    if (!can(c.get("member"), "profile.edit", { customerId }).ok) return problem(c, 404, "not-found");
    const actor = { loginId: c.get("auth").login.id, customerId, clientIp: c.get("clientIp") };
    const added = await addVehicle(db, audit, actor, c.req.valid("json"));
    if (added.ok) return c.json(added.vehicle, 201);
    return added.reason === "already-in-garage" ? problem(c, 409, added.reason) : problem(c, 422, added.reason);
  });

  app.openapi(clubBookingQrRoute, async (c) => {
    const qr = await checkInQr(db, config.authSecret, memberCustomerId(c), c.req.valid("param").bookingId);
    if (!qr.ok) return qr.reason === "not-found" ? problem(c, 404, qr.reason) : problem(c, 409, qr.reason);
    return c.body(qr.svg, 200, { "Content-Type": "image/svg+xml; charset=utf-8" });
  });

  // someone else's car gets the same 404 as one that isn't there
  app.openapi(clubVehicleRoute, async (c) => {
    const found = await vehicleDetail(db, memberCustomerId(c), c.req.valid("param").vehicleId, await clock.now());
    return found ? c.json(found, 200) : problem(c, 404, "not-found");
  });

  app.openapi(clubVehicleJobsRoute, async (c) => {
    const { cursor } = c.req.valid("query");
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);
    const page = await vehicleJobsPage(db, memberCustomerId(c), c.req.valid("param").vehicleId, after);
    return page ? c.json(page, 200) : problem(c, 404, "not-found");
  });

  app.openapi(clubBranchesRoute, async (c) => c.json({ branches: await memberBranches(db) }, 200));

  app.openapi(clubPreferencesRoute, async (c) => {
    const signedIn = c.get("auth").login;
    if (!can(c.get("member"), "profile.edit", { customerId: memberCustomerId(c) }).ok) {
      return problem(c, 404, "not-found");
    }
    const row = await savePreferences(deps, c, signedIn, c.req.valid("json"), { customerId: signedIn.customerId });
    return c.json(meFor(row, "club"), 200);
  });
}
