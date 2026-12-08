import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, sql } from "drizzle-orm";
import type { z } from "zod";
import { adminBranchesRoute } from "@wg/contract";
import type { Translated } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can, holdsPermission } from "../auth/permissions.js";
import type { Db } from "../db/client.js";
import { branch } from "../db/schema/index.js";
import { problem } from "../http/problem.js";

export const branchName = { id: branch.id, code: branch.code, name: branch.name, doesFilm: branch.doesFilm };

export async function branchesByName<T extends typeof branchName>(db: Db, fields: T) {
  const rows = await db
    .select(fields)
    .from(branch)
    .orderBy(asc(sql`${branch.name}->>'en'`), asc(branch.code));
  return rows.map((b) => ({ ...b, name: b.name as z.infer<typeof Translated> }));
}

export const memberBranches = (db: Db) =>
  branchesByName(db, {
    ...branchName,
    appointmentRecommended: branch.appointmentRecommended,
  });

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
