import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, sql } from "drizzle-orm";
import type { z } from "zod";
import { adminBranchesRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { branch } from "../db/schema/index.js";
import { problem } from "../http/problem.js";

export function branchRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db">) {
  app.openapi(adminBranchesRoute, async (c) => {
    const { actor } = c.get("auth");
    if (!actor || !holdsPermission(actor, "branches.view")) return problem(c, 403, "forbidden");
    const rows = await deps.db
      .select({ id: branch.id, code: branch.code, name: branch.name })
      .from(branch)
      .orderBy(asc(sql`${branch.name}->>'en'`), asc(branch.code));
    const branches = rows
      .filter((b) => can(actor, "branches.view", { branchId: b.id }).ok)
      .map((b) => ({ ...b, name: b.name as z.infer<typeof Translated> }));
    return c.json({ branches }, 200);
  });
}
