import type { OpenAPIHono } from "@hono/zod-openapi";
import { adminBranchesRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { problem } from "../http/problem.js";
import { branchesByName, branchName } from "./lookups.js";

export function branchRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db">) {
  app.openapi(adminBranchesRoute, async (c) => {
    const { actor } = c.get("auth");
    if (!actor || !holdsPermission(actor, "branches.view")) return problem(c, 403, "forbidden");
    const branches = (await branchesByName(deps.db, branchName)).filter(
      (b) => can(actor, "branches.view", { branchId: b.id }).ok,
    );
    return c.json({ branches }, 200);
  });
}
