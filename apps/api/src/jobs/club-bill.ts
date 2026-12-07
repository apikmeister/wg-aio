import type { OpenAPIHono } from "@hono/zod-openapi";
import { jobBillRoute, jobCheckoutRoute, ONLINE_METHODS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { checkoutTiming } from "../bookings/checkouts.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import type { ProblemSlug } from "../http/problem.js";
import { SEN_PER_POINT } from "../points.js";
import { billView, loadBill } from "./bill.js";
import { commitOrConflict } from "./change.js";
import { startCheckout } from "./checkout.js";
import { ownJob } from "./club.js";

// the rest are the Points and Voucher rules
export const NOT_NOW: ProblemSlug[] = ["job-not-ready", "nothing-due", "job-changed"];

export function clubBillRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(jobBillRoute, async (c) => {
    const row = await ownJob(db, c, c.req.valid("param").id, "club.view");
    if (!row) return problem(c, 404, "not-found");
    if (row.step !== "ready") return problem(c, 409, "job-not-ready");
    return c.json(billView(await loadBill(db, row, await clock.now())), 200);
  });

  app.openapi(jobCheckoutRoute, async (c) => {
    const choice = c.req.valid("json");
    const row = await ownJob(db, c, c.req.valid("param").id, "checkout.online");
    if (!row) return problem(c, 404, "not-found");
    if (row.step !== "ready") return problem(c, 409, "job-not-ready");
    const acting = { actorId: c.get("member").id, record: actorAudit(c, audit, row), now: await clock.now() };

    let started: Awaited<ReturnType<typeof startCheckout>> | undefined;
    const refused = await commitOrConflict(
      db,
      async (tx) => {
        started = await startCheckout(tx, row, choice, acting);
      },
      "job-changed",
    );
    if (refused) return problem(c, NOT_NOW.includes(refused) ? 409 : 422, refused);

    const { checkout, voucherSen } = started!;
    const spent = {
      jobId: row.id,
      points: choice.points,
      pointsValueSen: choice.points * SEN_PER_POINT,
      voucher: choice.voucherId ? { id: choice.voucherId, valueSen: voucherSen } : null,
    };
    if (!checkout) return c.json({ ...spent, fullyCovered: true as const }, 200);
    return c.json(
      {
        id: checkout.id,
        amountSen: checkout.amountSen,
        ...checkoutTiming(checkout, acting.now),
        methods: [...ONLINE_METHODS],
        ...spent,
      },
      201,
    );
  });
}
