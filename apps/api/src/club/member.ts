import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { eq } from "drizzle-orm";
import type { AppEnv } from "../app.js";
import type { CustomerLogin } from "../auth/logins.js";
import { can } from "../auth/permissions.js";
import { memberFor } from "../auth/sessions.js";
import type { Db } from "../db/client.js";
import { customer } from "../db/schema/index.js";
import { problem } from "../http/problem.js";

// every signed-in club route acts as the Customer, never as their Staff login
export function memberRoutes(app: OpenAPIHono<AppEnv>) {
  app.use("/api/club/*", async (c, next) => {
    if (c.req.path.startsWith("/api/club/auth/")) return next();
    const member = memberFor(c.get("auth").login);
    if (!member?.customerId || !can(member, "club.view", { customerId: member.customerId }).ok) {
      return problem(c, 404, "not-found");
    }
    c.set("member", member);
    await next();
  });
}

export const memberCustomerId = (c: Context<AppEnv>) => c.get("member").customerId!;

// changes go only to the caller's own records
export const mayEdit = (c: Context<AppEnv>) =>
  can(c.get("member"), "profile.edit", { customerId: memberCustomerId(c) }).ok;

export const customerLogin = (c: Context<AppEnv>): CustomerLogin => ({
  loginId: c.get("auth").login.id,
  customerId: memberCustomerId(c),
});

// the caller's own Customer row
export async function ownCustomer(db: Pick<Db, "select">, c: Context<AppEnv>) {
  const [row] = await db
    .select()
    .from(customer)
    .where(eq(customer.id, memberCustomerId(c)));
  return row!;
}
