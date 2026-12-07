import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, inArray } from "drizzle-orm";
import { jobCollectRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { job, jobEvent, quotation, quotationLine, quotationRequest, service, warranty } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { addMonths, mytDay } from "../time.js";
import { jobLookup, refuseAtStep } from "./access.js";
import { coveredSen, loadBill } from "./bill.js";
import type { Bill } from "./bill.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import type { Writer } from "./change.js";
import { adminJobView } from "./view.js";

const WARRANTY_MONTHS = 60;

// a PPF or window film line, from the catalogue or a Quotation, carries a Warranty on the Vehicle
async function warrantiesFor(tx: Writer, bill: Bill, now: Date) {
  const quotedIds = bill.lines.flatMap((l) => (l.quotationLineId ? [l.quotationLineId] : []));
  const quoted = quotedIds.length
    ? await tx
        .select({ id: quotationLine.id, serviceId: quotationLine.serviceId, coverage: quotationRequest.coverage })
        .from(quotationLine)
        .innerJoin(quotation, eq(quotation.id, quotationLine.quotationId))
        .innerJoin(quotationRequest, eq(quotationRequest.id, quotation.requestId))
        .where(inArray(quotationLine.id, quotedIds))
    : [];
  const serviceOf = (l: Bill["lines"][number]) =>
    l.serviceId ?? quoted.find((q) => q.id === l.quotationLineId)?.serviceId;
  const serviceIds = bill.lines.flatMap((l) => serviceOf(l) ?? []);
  const covered = serviceIds.length
    ? await tx
        .select({ id: service.id, name: service.name, givesWarranty: service.givesWarranty })
        .from(service)
        .where(inArray(service.id, serviceIds))
    : [];

  const startsOn = mytDay(now);
  const endsOn = mytDay(addMonths(now, WARRANTY_MONTHS));
  return bill.lines.flatMap((l) => {
    const found = covered.find((s) => s.id === serviceOf(l));
    if (!found?.givesWarranty) return [];
    const product = (l.name ?? (found.name as { en: string })).en;
    const coverage = quoted.find((q) => q.id === l.quotationLineId)?.coverage ?? product;
    return [{ vehicleId: bill.job.vehicleId, jobId: bill.job.id, product, coverage, startsOn, endsOn }];
  });
}

// the car goes home once the bill is paid exactly
export function collectRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db } = deps;
  const jobFor = jobLookup(deps);

  app.openapi(jobCollectRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "job.collect");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["ready"] });
    if (notNow) return notNow;
    const { now } = acting;

    const refused = await commitOrConflict(
      db,
      async (tx) => {
        const [current] = await tx.select().from(job).where(eq(job.id, row.id)).for("update");
        if (current!.step !== "ready") throw new Conflict("job-changed");
        const bill = await loadBill(tx, current!, now);
        if (coveredSen(bill) !== bill.afterDiscountSen) throw new Conflict("not-fully-paid");

        await tx.update(job).set({ step: "collected", collectedAt: now }).where(eq(job.id, row.id));
        await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "step", data: { step: "collected" } }));
        const warranties = await warrantiesFor(tx, bill, now);
        if (warranties.length) await tx.insert(warranty).values(warranties);
        await acting.record(
          {
            action: "job.collect",
            targetType: "job",
            targetId: row.id,
            before: { step: "ready" },
            after: {
              step: "collected",
              billSen: bill.afterDiscountSen,
              warranties: warranties.map((w) => w.product),
            },
          },
          tx,
        );
      },
      "job-changed",
    );
    if (refused) return problem(c, 409, refused);
    const [collected] = await db.select().from(job).where(eq(job.id, row.id));
    return c.json(await adminJobView(db, collected!), 200);
  });
}
