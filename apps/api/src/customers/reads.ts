import type { OpenAPIHono } from "@hono/zod-openapi";
import { and, asc, eq, ilike, isNotNull, like, ne, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { customerProfileRoute, customerSearchRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { customer, vehicle } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { malaysianMobile, maskPhone } from "../phone.js";
import { normalisePlate } from "../plate.js";
import { customerProfile } from "./profile.js";

const SEARCH_LIMIT = 20;
const survivor = alias(customer, "survivor");

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (ch) => `\\${ch}`);

// a name anywhere in it, a phone in full or by its digits, or the start of a plate
function matching(q: string) {
  const ways: SQL[] = [ilike(customer.name, `%${escapeLike(q)}%`)];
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
