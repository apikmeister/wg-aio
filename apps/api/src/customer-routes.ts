import type { OpenAPIHono } from "@hono/zod-openapi";
import { customerCreateRoute } from "@wg/contract";
import type { AppEnv, Deps } from "./app.js";
import { can } from "./auth/permissions.js";
import { newCustomerRow } from "./customers.js";
import { customer } from "./db/schema/index.js";
import { problem } from "./http/problem.js";

// a staff screen behind a role, so saying the phone is taken gives nothing away
export function customerRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(customerCreateRoute, async (c) => {
    const actor = c.get("auth").actor;
    if (!actor || !can(actor, "customer.create", {}).ok) return problem(c, 403, "forbidden");
    const { phone, name, messageLanguage } = c.req.valid("json");
    const now = await clock.now();
    const made = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(customer)
        .values(newCustomerRow({ phone, name, messageLanguage }, now))
        .onConflictDoNothing({ target: customer.phone })
        .returning();
      if (!row) return undefined;
      await audit.write(
        {
          action: "customer.create",
          actorLoginId: actor.id,
          branchId: actor.branchId,
          customerId: row.id,
          targetType: "customer",
          targetId: row.id,
          after: { via: "admin", messageLanguage },
        },
        { clientIp: c.get("clientIp") },
        tx,
      );
      return row;
    });
    if (!made) return problem(c, 409, "customer-exists");
    const { id, tier } = made;
    return c.json({ id, name: made.name, phone: made.phone, messageLanguage: made.messageLanguage, tier }, 201);
  });
}
