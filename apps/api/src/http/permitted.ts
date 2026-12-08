import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission, Target } from "../auth/permissions.js";
import { problem } from "./problem.js";

// the signed-in Staff member, or a 403 for the wrong role or for acting on their own Customer
export function permittedActor(c: Context<AppEnv>, permission: Permission, target: Target = {}) {
  const actor = c.get("auth").actor;
  if (!actor || !can(actor, permission, target).ok) return { refused: problem(c, 403, "forbidden") };
  return { actor };
}
