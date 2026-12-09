import type { Context } from "hono";
import type { AppEnv } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission, Target } from "../auth/permissions.js";
import { problem } from "./problem.js";

type Needs = { view?: "full" };

// the signed-in Staff member, or a 403 for the wrong role or for acting on their own Customer
export function permittedActor(
  c: Context<AppEnv>,
  permission: Permission,
  targets: Target | Target[] = {},
  needs: Needs = {},
) {
  const actor = c.get("auth").actor;
  const allowed =
    actor &&
    [targets].flat().every((target) => {
      const decision = can(actor, permission, target);
      return decision.ok && (!needs.view || decision.view === needs.view);
    });
  if (!allowed) return { refused: problem(c, 403, "forbidden") };
  return { actor };
}
