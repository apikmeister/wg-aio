import type { OpenAPIHono } from "@hono/zod-openapi";
import { eq, inArray } from "drizzle-orm";
import { jobCollectRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { serviceSummary } from "../catalogue.js";
import { earnOnCollect } from "../club/earn.js";
import type { EarnDeps } from "../club/earn.js";
import { lockCustomer } from "../customers.js";
import {
  careReminder,
  job,
  jobEvent,
  quotation,
  quotationLine,
  quotationRequest,
  service,
  warranty,
} from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { numberSettings } from "../settings.js";
import { addMonths, mytDay } from "../time.js";
import { jobLookup, refuseAtStep } from "./access.js";
import { leftBeforePoints, loadBill } from "./bill.js";
import type { Bill } from "./bill.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";
import { adminJobView } from "./view.js";

const WARRANTY_MONTHS = 60;

// each line's Service, whether it came from the catalogue or a Quotation
async function lineServices(tx: Writer, bill: Bill) {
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
  const services = serviceIds.length ? await tx.select().from(service).where(inArray(service.id, serviceIds)) : [];
  return bill.lines.flatMap((line) => {
    const found = services.find((s) => s.id === serviceOf(line));
    return found
      ? [{ line, service: found, coverage: quoted.find((q) => q.id === line.quotationLineId)?.coverage }]
      : [];
  });
}

type Lined = Awaited<ReturnType<typeof lineServices>>;

// a PPF or window film line, from the catalogue or a Quotation, carries a Warranty on the Vehicle
function warrantiesFor(bill: Bill, lined: Lined, now: Date) {
  const startsOn = mytDay(now);
  const endsOn = mytDay(addMonths(now, WARRANTY_MONTHS));
  return lined.flatMap(({ line, service: s, coverage }) => {
    if (!s.givesWarranty) return [];
    const product = (line.name ?? serviceSummary(s).name).en;
    return [
      { vehicleId: bill.job.vehicleId, jobId: bill.job.id, product, coverage: coverage ?? product, startsOn, endsOn },
    ];
  });
}

// a coating starts the Care Reminder count; a Premium Car Wash restarts it on a coated Vehicle
async function setCareReminder(tx: Writer, bill: Bill, lined: Lined, now: Date) {
  const coated = lined.some((l) => l.service.startsCareReminder);
  const washed = lined.some((l) => l.service.isWash);
  if (!coated && !washed) return;
  const { "care_reminder.months": months } = await numberSettings(tx, ["care_reminder.months"]);
  const next = { dueOn: mytDay(addMonths(now, months)), lastSentAt: null };
  const { vehicleId } = bill.job;
  if (coated) {
    await tx
      .insert(careReminder)
      .values({ vehicleId, ...next })
      .onConflictDoUpdate({ target: careReminder.vehicleId, set: next });
  } else {
    await tx.update(careReminder).set(next).where(eq(careReminder.vehicleId, vehicleId));
  }
}

// the Customer first, as every Points change does, then the Job, which must still be Ready and paid in full
export async function collectJob(
  tx: Writer,
  deps: EarnDeps,
  found: { id: string; customerId: string },
  acting: Acting,
) {
  const { now } = acting;
  await lockCustomer(tx, found.customerId);
  const [current] = await tx.select().from(job).where(eq(job.id, found.id)).for("update");
  if (current!.step !== "ready") throw new Conflict("job-changed");
  const bill = await loadBill(tx, current!, now);
  // a Deposit above the bill still counts as paid; the rest goes back by Refund Request
  if (leftBeforePoints(bill) > 0) throw new Conflict("not-fully-paid");

  await tx.update(job).set({ step: "collected", collectedAt: now }).where(eq(job.id, found.id));
  await tx.insert(jobEvent).values(timelineRow(found.id, acting, { kind: "step", data: { step: "collected" } }));
  const lined = await lineServices(tx, bill);
  const warranties = warrantiesFor(bill, lined, now);
  if (warranties.length) await tx.insert(warranty).values(warranties);
  await setCareReminder(tx, bill, lined, now);
  await acting.record(
    {
      action: "job.collect",
      targetType: "job",
      targetId: found.id,
      before: { step: "ready" },
      after: { step: "collected", billSen: bill.afterDiscountSen, warranties: warranties.map((w) => w.product) },
    },
    tx,
  );
  await earnOnCollect(tx, deps, { bill, now, actorId: acting.actorId });
}

// the car goes home once the bill is paid in full
export function collectRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db } = deps;
  const jobFor = jobLookup(deps);

  app.openapi(jobCollectRoute, async (c) => {
    const lookup = await jobFor(c, c.req.valid("param").id, "job.collect");
    if ("refused" in lookup) return lookup.refused;
    const { row, acting } = lookup;
    const notNow = refuseAtStep(c, row.step, { at: ["ready"] });
    if (notNow) return notNow;

    const refused = await commitOrConflict(db, (tx) => collectJob(tx, deps, row, acting), "job-changed");
    if (refused) return problem(c, 409, refused);
    const [collected] = await db.select().from(job).where(eq(job.id, row.id));
    return c.json(await adminJobView(db, collected!), 200);
  });
}
