import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { inArray } from "drizzle-orm";
import type { z } from "zod";
import { mergePreviewRoute, mergeRoute } from "@wg/contract";
import type { MergePreviewQuery } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { createAuthKit } from "../auth/kit.js";
import { refusePassword } from "../auth/password-check.js";
import type { Config } from "../config.js";
import { customer } from "../db/schema/index.js";
import { permittedActor } from "../http/permitted.js";
import { problem } from "../http/problem.js";
import { commitOrRefuse } from "../jobs/change.js";
import { mergeInto } from "./merge-apply.js";
import { mergeBlockers, mergeMoves, mergeSide } from "./merge.js";

type Pair = z.infer<typeof MergePreviewQuery>;

// a Branch Manager or the Owner, and neither record their own
const merger = (c: Context<AppEnv>, { survivorId, otherId }: Pair) =>
  permittedActor(c, "customer.merge", [{ customerId: survivorId }, { customerId: otherId }]);

export function mergeRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock } = deps;
  const kit = createAuthKit(config, deps);

  const bothOf = async ({ survivorId, otherId }: Pair) => {
    const rows = await db
      .select()
      .from(customer)
      .where(inArray(customer.id, [survivorId, otherId]));
    const survivor = rows.find((r) => r.id === survivorId);
    const other = rows.find((r) => r.id === otherId);
    return survivor && other ? { survivor, other } : undefined;
  };

  app.openapi(mergePreviewRoute, async (c) => {
    const pair = c.req.valid("query");
    const who = merger(c, pair);
    if ("refused" in who) return who.refused;
    const both = await bothOf(pair);
    if (!both) return problem(c, 404, "not-found");
    const { survivor, other } = both;
    return c.json(
      {
        survivor: mergeSide(survivor),
        other: mergeSide(other),
        moves: await mergeMoves(db, survivor, other),
        blockers: await mergeBlockers(db, survivor, other, await clock.now()),
      },
      200,
    );
  });

  app.openapi(mergeRoute, async (c) => {
    const body = c.req.valid("json");
    const who = merger(c, body);
    if ("refused" in who) return who.refused;
    const { actor } = who;
    const both = await bothOf(body);
    if (!both) return problem(c, 404, "not-found");
    const wrong = await refusePassword(kit, c, body.password, { branchId: actor.branchId });
    if (wrong) return wrong;

    const now = await clock.now();
    const blocked = async () => {
      const fresh = (await bothOf(body))!;
      const blockers = await mergeBlockers(db, fresh.survivor, fresh.other, now);
      return problem(c, 409, "merge-blocked", { blockers });
    };
    if ((await mergeBlockers(db, both.survivor, both.other, now)).length) return blocked();
    const result = await commitOrRefuse(
      db,
      (tx) =>
        mergeInto(tx, deps, {
          survivorId: body.survivorId,
          otherId: body.otherId,
          actor,
          now,
          realNow: clock.realNow(),
          clientIp: c.get("clientIp"),
        }),
      "merge-blocked",
    );
    if ("refused" in result) return blocked();
    return c.json({ survivorId: body.survivorId, otherId: body.otherId, moved: result.done }, 200);
  });
}
