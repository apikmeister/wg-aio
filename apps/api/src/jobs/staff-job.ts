import type { OpenAPIHono } from "@hono/zod-openapi";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { staffJobRoute } from "@wg/contract";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import { pinApprovers } from "../auth/pin.js";
import { branchRef } from "../club/branch-ref.js";
import { bay, branch, customer, job, jobEvent, login, photo, vehicle } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { raiseState } from "../refunds/raise-state.js";
import { refundSubject } from "../refunds/refund-of.js";
import { jobTarget } from "./access.js";
import { agreedWorkVersions } from "./agreed-work.js";
import { amountDue, loadBill, overpaidSen } from "./bill.js";
import { activeDetailers, bookingCode, customerName, jobPayments } from "./lookups.js";
import { paymentView } from "./pay.js";
import { openProblems } from "./problems.js";
import { jobPhotoLinks } from "./reads.js";

type EventData = {
  step?: (typeof job.$inferSelect)["step"];
  note?: string;
  detailerLoginId?: string;
  action?: string;
  version?: number;
  mode?: string;
  approval?: "in_app" | "in_person" | "price_down";
  steps?: number;
  to?: string;
  purpose?: (typeof photo.$inferSelect)["purpose"];
};

// Job detail for Front Desk, the Branch Manager and the Owner
export function staffJobRoutes(app: OpenAPIHono<AppEnv>, deps: Deps) {
  const { db, clock } = deps;
  const photoLinks = jobPhotoLinks(deps);

  // staff by their display name; a Customer who decided in the app by theirs
  async function namesOf(ids: string[]) {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await db
      .select({ id: login.id, staff: login.staffDisplayName, customer: customer.name })
      .from(login)
      .leftJoin(customer, eq(customer.id, login.customerId))
      .where(inArray(login.id, ids));
    return new Map(rows.map((r) => [r.id, r.staff ?? r.customer ?? ""]));
  }

  app.openapi(staffJobRoute, async (c) => {
    const [found] = await db
      .select({
        job,
        branch,
        bayCode: bay.code,
        start: sql<string>`lower(${job.occupiedRange})`,
        end: sql<string>`upper(${job.occupiedRange})`,
      })
      .from(job)
      .innerJoin(branch, eq(branch.id, job.branchId))
      .innerJoin(bay, eq(bay.id, job.bayId))
      .where(eq(job.id, c.req.valid("param").id));
    if (!found) return problem(c, 404, "not-found");
    const row = found.job;
    const actor = c.get("auth").actor;
    // the whole Job, so not the assigned Detailer's narrow view
    if (!actor || !can(actor, "job.view", { branchId: row.branchId, customerId: row.customerId }).ok) {
      return problem(c, 403, "forbidden");
    }
    const target = jobTarget(row);
    const subject = refundSubject.job(row);
    const allowed = {
      qc: can(actor, "job.qc", target).ok,
      assign: can(actor, "job.assignDetailer", target).ok,
      extend: can(actor, "job.extend", target).ok,
      handleProblem: can(actor, "job.handleProblem", target).ok,
      checkout: can(actor, "checkout.counter", target).ok,
      voidPayment: can(actor, "payment.void", target).ok,
      collect: can(actor, "job.collect", target).ok,
    };

    const [car] = await db
      .select({ id: vehicle.id, plate: vehicle.plate, make: vehicle.make, model: vehicle.model })
      .from(vehicle)
      .where(eq(vehicle.id, row.vehicleId));
    const events = await db
      .select()
      .from(jobEvent)
      .where(eq(jobEvent.jobId, row.id))
      .orderBy(asc(jobEvent.at), asc(jobEvent.id));
    const dataOf = (e: (typeof events)[number]) => (e.data ?? {}) as EventData;
    const names = await namesOf(
      [...new Set([...events.flatMap((e) => [e.byLoginId, dataOf(e).detailerLoginId]), row.assignedDetailerId])].filter(
        (id): id is string => typeof id === "string",
      ),
    );
    const person = (id: string | null | undefined) => (id ? { id, name: names.get(id) ?? "" } : null);

    // the Customer's yes at the counter, or a total that didn't go up, was never sent to them to approve
    const agreements = events.filter((e) => e.kind === "agreed_work").map(dataOf);
    const agreedInPerson = (version?: number) =>
      agreements.some((d) => d.action === "sent" && d.version === version && d.mode === "confirmed_in_person");
    const neverSent = (d: EventData) =>
      d.action === "sent" &&
      (d.mode === "confirmed_in_person" ||
        agreements.some((a) => a.action === "agree" && a.version === d.version && a.approval === "price_down"));
    const approvalOf = (d: EventData) =>
      d.action !== "agree" ? null : agreedInPerson(d.version) ? "in_person" : (d.approval ?? null);
    const problems = await openProblems(db, row.id);

    const payments = await jobPayments(db, row);
    const detailers = allowed.assign ? await activeDetailers(db, row.branchId) : [];
    const bill = row.step === "ready" || row.step === "collected" ? await loadBill(db, row, await clock.now()) : null;
    const approvers = allowed.voidPayment
      ? await pinApprovers(db, { branchId: row.branchId, customerId: row.customerId })
      : [];

    return c.json(
      {
        id: row.id,
        code: row.code,
        step: row.step,
        branch: branchRef(found.branch),
        bay: { id: row.bayId, code: found.bayCode },
        start: new Date(found.start).toISOString(),
        end: new Date(found.end).toISOString(),
        bookingCode: await bookingCode(db, row.bookingId),
        customer: await customerName(db, row.customerId),
        vehicle: car!,
        sizeClass: row.sizeClass,
        mileageKm: row.mileageKm,
        damageNotes: row.damageNotes,
        detailer: person(row.assignedDetailerId),
        steps: events
          .filter((e) => e.kind === "step" && dataOf(e).step)
          .map((e) => ({ step: dataOf(e).step!, at: e.at.toISOString() })),
        // the Bay time added; a Booking moved out of the way isn't one
        extensions: events
          .filter((e) => e.kind === "extend" && typeof dataOf(e).steps === "number")
          .map((e) => ({
            steps: dataOf(e).steps!,
            to: new Date(dataOf(e).to!).toISOString(),
            at: e.at.toISOString(),
            by: person(e.byLoginId),
          })),
        photos: await photoLinks(row.id, ["job_before", "job_progress", "job_problem", "job_after"]),
        agreedWork: (await agreedWorkVersions(db, row)).map((v) =>
          v.approval && agreedInPerson(v.version) ? { ...v, approval: "in_person" as const } : v,
        ),
        payments: payments.map(paymentView),
        amountDueSen: bill && amountDue(bill),
        overpaidSen: bill ? overpaidSen(bill) : 0,
        timeline: events
          .filter((e) => !(e.kind === "agreed_work" && neverSent(dataOf(e))))
          .map((e) => {
            const d = dataOf(e);
            return {
              kind: e.kind,
              at: e.at.toISOString(),
              by: person(e.byLoginId),
              step: e.kind === "step" ? (d.step ?? null) : null,
              note: d.note ?? null,
              detailer: e.kind === "assign" ? person(d.detailerLoginId) : null,
              agreedWork:
                e.kind === "agreed_work" && d.action && d.version !== undefined
                  ? { action: d.action, version: d.version, approval: approvalOf(d) }
                  : null,
              extendedTo: e.kind === "extend" && d.to ? new Date(d.to).toISOString() : null,
              photo: e.kind === "photo" ? (d.purpose ?? null) : null,
            };
          }),
        openProblems: problems.map((p) => ({
          id: p.id,
          note: (p.data as EventData).note ?? "",
          at: p.at.toISOString(),
          by: person(p.byLoginId),
        })),
        detailers,
        approvers,
        can: allowed,
        // nothing to refund until it's collected
        refund: subject.refundable ? await raiseState(db, actor, { kind: "job", id: row.id }, subject) : null,
      },
      200,
    );
  });
}
