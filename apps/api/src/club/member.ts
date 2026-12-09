import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import { can } from "../auth/permissions.js";
import { memberFor } from "../auth/sessions.js";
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
