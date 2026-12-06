import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, sql } from "drizzle-orm";
import type { z } from "zod";
import { adminBranchesRoute, clubBranchesRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import { memberCustomerId } from "../club/member.js";
import type { Db } from "../db/client.js";
import { branch } from "../db/schema/index.js";
import { problem } from "../http/problem.js";

const allBranches = async (db: Db) => {
  const rows = await db
    .select({
      id: branch.id,
      code: branch.code,
      name: branch.name,
      appointmentRecommended: branch.appointmentRecommended,
      doesFilm: branch.doesFilm,
    })
    .from(branch)
    .orderBy(asc(sql`${branch.name}->>'en'`), asc(branch.code));
  return rows.map((b) => ({ ...b, name: b.name as z.infer<typeof Translated> }));
};

export function branchRoutes(app: OpenAPIHono<AppEnv>, deps: Pick<Deps, "db">) {
  app.openapi(adminBranchesRoute, async (c) => {
    const { actor } = c.get("auth");
    if (!actor || !holdsPermission(actor, "branches.view")) return problem(c, 403, "forbidden");
    const branches = (await allBranches(deps.db))
      .filter((b) => can(actor, "branches.view", { branchId: b.id }).ok)
      .map(({ id, code, name }) => ({ id, code, name }));
    return c.json({ branches }, 200);
  });

  app.openapi(clubBranchesRoute, async (c) => {
    if (!can(c.get("member"), "club.branches", { customerId: memberCustomerId(c) }).ok) {
      return problem(c, 404, "not-found");
    }
    return c.json({ branches: await allBranches(deps.db) }, 200);
  });
}
