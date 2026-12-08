import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, asc, eq, ilike, isNotNull, like, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customerProfileRoute, customerSearchRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Target } from "../auth/permissions.js";
import { customer, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { malaysianMobile, maskPhone } from "../phone.js";
import { normalisePlate } from "../plate.js";
import { customerProfile } from "./profile.js";

const SEARCH_LIMIT = 20;
const survivor = alias(customer, "survivor");

// Owner, Branch Manager and Front Desk; Sales has its own narrower view elsewhere
export function fullViewer(c: Context<AppEnv>, target: Target = {}) {
  const actor = c.get("auth").actor;
  const decision = actor && can(actor, "customer.view", target);
  return decision?.ok && decision.view === "full" ? actor : undefined;
}

const likeText = (text: string) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// a name anywhere in it, a phone in full or by its digits, or the start of a plate
function matching(q: string) {
  const ways: SQL[] = [ilike(customer.name, `%${likeText(q)}%`)];
  const phone = malaysianMobile(q);
  const digits = q.replace(/[\s\-().+]/g, "");
  if (phone) ways.push(eq(customer.phone, phone));
  else if (/^\d{4,}$/.test(digits)) ways.push(like(customer.phone, `%${digits}%`));
  const plate = normalisePlate(q);
  if (plate.length >= 2) {
    ways.push(
      sql`EXISTS (SELECT 1 FROM ${vehicle} WHERE ${vehicle.ownerCustomerId} = ${customer.id}
        AND ${vehicle.plateNormalised} LIKE ${`${plate}%`})`,
    );
  }
  return or(...ways);
}

export function customerReadRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(customerSearchRoute, async (c) => {
    const actor = fullViewer(c);
    if (!actor) return problem(c, 403, "forbidden");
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

  // registered after any other /customers/<word> route, so those win
  app.openapi(customerProfileRoute, async (c) => {
    const { id } = c.req.valid("param");
    const actor = fullViewer(c, { customerId: id });
    if (!actor) return problem(c, 403, "forbidden");
    const [me] = await db.select().from(customer).where(eq(customer.id, id));
    if (!me) return problem(c, 404, "not-found");
    await actorAudit(c, audit, { branchId: actor.branchId, customerId: me.id })(
      { action: "customer.view", targetType: "customer", targetId: me.id, after: { via: "profile" } },
      db,
    );
    return c.json(await customerProfile(db, actor, me, await clock.now()), 200);
  });
}
