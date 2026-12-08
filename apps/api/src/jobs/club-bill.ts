import type { OpenAPIHono } from "@hono/zod-openapi";
import { jobBillRoute, jobCheckoutRoute, ONLINE_METHODS } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { checkoutTiming } from "../bookings/checkouts.js";
import { actorAudit } from "../http/actor-audit.js";
import { problem } from "../http/problem.js";
import { billView, loadBill } from "./bill.js";
import { commitOrConflict } from "./change.js";
import { priced, refusePaying, spentView, startCheckout } from "./checkout.js";
import { ownJob } from "./club.js";

export function clubBillRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock, audit } = deps;

  app.openapi(jobBillRoute, async (c) => {
    const row = await ownJob(db, c, c.req.valid("param").id, "club.view");
    if (!row) return problem(c, 404, "not-found");
    if (row.step !== "ready") return problem(c, 409, "job-not-ready");
    const { voucherId, points = 0 } = c.req.valid("query");
    const bill = await loadBill(db, row, await clock.now());
    const chosen = priced(bill, { voucherId, points });
    if ("refused" in chosen) return refusePaying(c, chosen.refused);
    return c.json(billView(bill, chosen), 200);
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
    if (refused) return refusePaying(c, refused);

    const { checkout, voucherSen } = started!;
    const spent = spentView(row.id, choice, voucherSen);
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
