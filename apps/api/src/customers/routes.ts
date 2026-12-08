import type { OpenAPIHono } from "@hono/zod-openapi";
import { customerCreateRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import type { Config } from "../config.js";
import { newCustomerRow } from "../customers.js";
import { customer } from "../db/schema/index.js";
import { actorAudit } from "../http/actor-audit.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { blackInviteRoutes } from "./black-invite.js";
import { mergeRoutes } from "./merge-routes.js";
import { customerReadRoutes } from "./reads.js";

// a staff screen behind a role, so saying the phone is taken gives nothing away
export function customerRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit } = deps;
  blackInviteRoutes(app, deps);
  mergeRoutes(app, config, deps);
  customerReadRoutes(app, deps);

  app.openapi(customerCreateRoute, async (c) => {
    const who = permittedActor(c, "customer.create");
    if ("refused" in who) return who.refused;
    const { phone, name, messageLanguage } = c.req.valid("json");
    const now = await clock.now();
    const made = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(customer)
        .values(newCustomerRow({ phone, name, messageLanguage }, now))
        .onConflictDoNothing({ target: customer.phone })
        .returning();
      if (!row) return undefined;
      await actorAudit(c, audit, { branchId: who.actor.branchId, customerId: row.id })(
        {
          action: "customer.create",
          targetType: "customer",
          targetId: row.id,
          after: { via: "admin", messageLanguage },
        },
        tx,
      );
      return row;
    });
    if (!made) return problem(c, 409, "customer-exists");
    const { id, tier } = made;
    return c.json({ id, name: made.name, phone: made.phone, messageLanguage: made.messageLanguage, tier }, 201);
  });
}
