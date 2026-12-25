import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customerJobsRoute, customerPastVouchersRoute, customerProfileRoute, customerSearchRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Login } from "../auth/permissions.js";
import { customer, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { badCursor, decodeCursor, UUID } from "../http/cursor.js";
import type { After } from "../http/cursor.js";
import { problem } from "../http/problem.js";
import { maskPhone } from "../phone.js";
import { customerMatching } from "./matching.js";
import { customerJobs, customerProfile, pastVouchers } from "./profile.js";

const SEARCH_LIMIT = 20;
const survivor = alias(customer, "survivor");

// any plate in their Garage counts
const matching = (q: string) =>
  customerMatching(q, {
    name: customer.name,
    phone: customer.phone,
    plateStartsWith: (plate) =>
      sql`EXISTS (SELECT 1 FROM ${vehicle} WHERE ${vehicle.ownerCustomerId} = ${customer.id}
        AND ${vehicle.plateNormalised} LIKE ${`${plate}%`})`,
  });

export function customerReadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(customerSearchRoute, async (c) => {
    // Owner, Branch Manager and Front Desk; Sales has its own narrower view elsewhere
    const who = permittedActor(c, "customer.view", {}, { view: "full" });
    if ("refused" in who) return who.refused;
    const { actor } = who;
    const { q, limit = SEARCH_LIMIT } = c.req.valid("query");
    const rows = await db
      .select({
        id: customer.id,
        name: customer.name,
        phone: customer.phone,
        tier: customer.tier,
        plates: sql<string[]>`ARRAY(SELECT ${vehicle.plate} FROM ${vehicle}
          WHERE ${vehicle.ownerCustomerId} = ${customer.id} AND ${isNotNull(vehicle.plate)}
          ORDER BY ${vehicle.createdAt}, ${vehicle.id})`,
        survivorId: survivor.id,
        survivorName: survivor.name,
      })
      .from(customer)
      .leftJoin(survivor, eq(survivor.id, customer.mergedIntoId))
      .where(and(matching(q), actor.customerId ? ne(customer.id, actor.customerId) : undefined))
      .orderBy(sql`similarity(${customer.name}, ${q}) DESC`, asc(customer.name), asc(customer.id))
      .limit(limit);
    return c.json(
      {
        customers: rows.map((r) => ({
          id: r.id,
          name: r.name,
          phone: maskPhone(r.phone),
          tier: r.tier,
          plates: r.plates,
          mergedInto: r.survivorId ? { id: r.survivorId, name: r.survivorName ?? "" } : null,
        })),
      },
      200,
    );
  });

  // older pages of what the profile lists; opening the profile is what gets audited
  const olderPage = async <T>(
    c: Context<AppEnv>,
    id: string,
    cursor: string | undefined,
    read: (actor: Login, after: After) => Promise<T>,
  ) => {
    const after = cursor === undefined ? undefined : decodeCursor(cursor, UUID);
    if (cursor !== undefined && !after) return badCursor(c);
    const who = permittedActor(c, "customer.view", { customerId: id }, { view: "full" });
    if ("refused" in who) return who.refused;
    const [me] = await db.select({ id: customer.id }).from(customer).where(eq(customer.id, id));
    if (!me) return problem(c, 404, "not-found");
    return c.json(await read(who.actor, after), 200);
  };

  app.openapi(customerJobsRoute, async (c) =>
    olderPage(c, c.req.valid("param").id, c.req.valid("query").cursor, (actor, after) =>
      customerJobs(db, actor, c.req.valid("param").id, after),
    ),
  );

  app.openapi(customerPastVouchersRoute, async (c) =>
    olderPage(c, c.req.valid("param").id, c.req.valid("query").cursor, async (_actor, after) =>
      pastVouchers(db, c.req.valid("param").id, await clock.now(), after),
    ),
  );

  // registered after any other /customers/<word> route, so those win
  app.openapi(customerProfileRoute, async (c) => {
    const { id } = c.req.valid("param");
    const who = permittedActor(c, "customer.view", { customerId: id }, { view: "full" });
    if ("refused" in who) return who.refused;
    const { actor } = who;
    const [me] = await db.select().from(customer).where(eq(customer.id, id));
    if (!me) return problem(c, 404, "not-found");
    await actorAudit(c, audit, { branchId: actor.branchId, customerId: me.id })(
      { action: "customer.view", targetType: "customer", targetId: me.id, after: { via: "profile" } },
      db,
    );
    return c.json(await customerProfile(db, actor, me, await clock.now()), 200);
  });
}
