import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import {
  agreedWorkEditRoute,
  agreedWorkRevertRoute,
  agreedWorkSendRoute,
  jobAssignRoute,
  jobCancelRoute,
  jobExtendRoute,
} from "@wg/contract";
import type { AgreedWorkBody } from "@wg/contract";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { menuFor, pickServices } from "../bookings/menu.js";
import type { Config } from "../config.js";
import { isDeadlock, isExclusionViolation } from "../db/errors.js";
import { agreedWork, bayClaim, booking, job, jobEvent, login, payment, photo } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { jobLookup, refuseAtStep } from "./access.js";
import {
  addVersion,
  bookedLines,
  latestVersion,
  lockVersion,
  replaceLines,
  repriced,
  totalOf,
  wasSent,
} from "./agreed-work.js";
import type { WorkLine } from "./agreed-work.js";
import { fitBayTime } from "./bay-time.js";
import { commitOrConflict, Conflict, timelineRow } from "./change.js";
import type { Acting, Writer } from "./change.js";
import { sendAgreedWorkChanged } from "./messages.js";
import { extendJob } from "./overrun.js";
import type { Extension } from "./overrun.js";
import { adminJobView } from "./view.js";

type Ctx = Context<AppEnv>;
type JobRow = typeof job.$inferSelect;
type VersionStatus = (typeof agreedWork.$inferSelect)["status"];

export function jobRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, outbox } = deps;
  const jobFor = jobLookup(deps);

  // a checked-in Job whose latest Agreed Work version is in the given status
  async function workAt(c: Ctx, id: string, status: VersionStatus) {
    const found = await jobFor(c, id, "checkin.perform");
    if ("refused" in found) return { refused: found.refused };
    const notNow = refuseAtStep(c, found.row.step, { at: ["checked_in"] });
    if (notNow) return { refused: notNow };
    const latest = await latestVersion(db, found.row.id);
    if (latest?.status !== status) return { refused: problem(c, 409, "agreed-work-closed") };
    return { ...found, latest };
  }

  // runs the change and answers with the Job as it now is
  async function commitAndShow(c: Ctx, id: string, change: (tx: Writer) => Promise<void>) {
    const conflict = await commitOrConflict(db, change);
    if (conflict) return problem(c, 409, conflict);
    const [row] = await db.select().from(job).where(eq(job.id, id));
    return c.json(await adminJobView(db, row!), 200);
  }

  // catalogue lines priced by the server at the Job's Size Class; Quotation lines as booked
  async function priceLines(row: JobRow, input: z.infer<typeof AgreedWorkBody>["lines"]) {
    const menu = await menuFor(db, row.branchId, row.sizeClass, { onlineOnly: false });
    const serviceIds = input.flatMap((l) => ("serviceId" in l ? [l.serviceId] : []));
    const picked = pickServices(menu, serviceIds);
    if (!picked.ok) return { slug: picked.slug, message: picked.message };
    const booked = await bookedLines(db, row.bookingId);
    const lines: WorkLine[] = [];
    for (const l of input) {
      if ("serviceId" in l) {
        const item = picked.items.find((i) => i.id === l.serviceId)!;
        lines.push({
          serviceId: item.id,
          quotationLineId: null,
          customDescription: null,
          priceSen: item.priceSen,
          durationMin: item.durationMin,
          tierDiscountable: true,
        });
      } else if ("quotationLineId" in l) {
        const quoted = booked.find((b) => b.quotationLineId === l.quotationLineId);
        if (!quoted) return { slug: "service-not-offered" as const, message: "That Quotation line isn't on this Job" };
        lines.push(quoted);
      } else {
        lines.push({ ...l, serviceId: null, quotationLineId: null, tierDiscountable: false });
      }
    }
    return { lines };
  }

  app.openapi(agreedWorkEditRoute, async (c) => {
    const found = await workAt(c, c.req.valid("param").id, "proposed");
    if ("refused" in found) return found.refused;
    const { row, acting, latest } = found;
    const priced = await priceLines(row, c.req.valid("json").lines);
    if (!priced.lines) {
      return problem(c, 422, priced.slug, { errors: [{ path: "lines", message: priced.message }] });
    }
    const { lines } = priced;

    return commitAndShow(c, row.id, async (tx) => {
      const open = await lockVersion(tx, latest.id, "proposed");
      if (!open) throw new Conflict("agreed-work-closed");
      // what the Customer was sent stays as it was; the edit becomes the next version
      let version = open.version;
      if (await wasSent(tx, row.id, open.version)) {
        await tx.update(agreedWork).set({ status: "superseded" }).where(eq(agreedWork.id, open.id));
        version = (await addVersion(tx, row.id, open.version + 1, lines)).version;
      } else {
        await replaceLines(tx, open.id, lines);
      }
      await tx.insert(jobEvent).values(
        timelineRow(row.id, acting, {
          kind: "agreed_work",
          data: { action: "edit", version, totalSen: totalOf(lines) },
        }),
      );
    });
  });

  async function agree(
    tx: Writer,
    row: JobRow,
    acting: Acting,
    version: { id: string; version: number; totalSen: number },
    approval: "in_person" | "price_down",
  ) {
    await tx
      .update(agreedWork)
      .set({ status: "agreed", approval, decidedAt: acting.now })
      .where(eq(agreedWork.id, version.id));
    await tx.insert(jobEvent).values(
      timelineRow(row.id, acting, {
        kind: "agreed_work",
        data: { action: "agree", version: version.version, approval },
      }),
    );
    await acting.record(
      {
        action: "agreed_work.agree",
        targetType: "job",
        targetId: row.id,
        before: { version: version.version, status: "proposed" },
        after: { version: version.version, status: "agreed", approval, totalSen: version.totalSen },
      },
      tx,
    );
    await fitBayTime(tx, row, version.id, acting);
  }

  app.openapi(agreedWorkSendRoute, async (c) => {
    const { mode } = c.req.valid("json");
    const found = await workAt(c, c.req.valid("param").id, "proposed");
    if ("refused" in found) return found.refused;
    const { row, acting, latest } = found;
    const [before] = await db
      .select({ id: photo.id })
      .from(photo)
      .where(and(eq(photo.ownerId, row.id), eq(photo.purpose, "job_before")))
      .limit(1);
    if (!before) return problem(c, 422, "before-photo-needed");
    const bookedTotalSen = totalOf(await bookedLines(db, row.bookingId));

    return commitAndShow(c, row.id, async (tx) => {
      const open = await lockVersion(tx, latest.id, "proposed");
      if (!open) throw new Conflict("agreed-work-closed");
      // already with the Customer: sending again changes nothing, but a yes at the counter still counts
      if (await wasSent(tx, row.id, open.version)) {
        if (mode === "confirmed_in_person") await agree(tx, row, acting, open, "in_person");
        return;
      }
      const { version, totalSen } = open;
      await tx.insert(jobEvent).values(
        timelineRow(row.id, acting, {
          kind: "agreed_work",
          data: { action: "sent", version, mode, totalSen },
        }),
      );
      await acting.record(
        {
          action: "agreed_work.send",
          targetType: "job",
          targetId: row.id,
          after: { version, mode, totalSen, bookedTotalSen },
        },
        tx,
      );
      const change = { job: row, version, totalSen, bookedTotalSen };
      if (totalSen <= bookedTotalSen) {
        await agree(tx, row, acting, open, "price_down");
        if (totalSen < bookedTotalSen) await sendAgreedWorkChanged(tx, outbox, change);
      } else if (mode === "confirmed_in_person") {
        await agree(tx, row, acting, open, "in_person");
      } else {
        const link = `${config.origins.club}/jobs/${row.id}/agreed-work`;
        await sendAgreedWorkChanged(tx, outbox, { ...change, link });
      }
    });
  });

  app.openapi(agreedWorkRevertRoute, async (c) => {
    const found = await workAt(c, c.req.valid("param").id, "declined");
    if ("refused" in found) return found.refused;
    const { row, acting, latest } = found;
    // priced like v1, at the Size Class found at check-in
    const lines = await repriced(db, await bookedLines(db, row.bookingId), row.sizeClass);

    return commitAndShow(c, row.id, async (tx) => {
      // a cancel takes the same lock, so only one of them goes ahead
      const declined = await lockVersion(tx, latest.id, "declined");
      const [newer] = await tx
        .select({ id: agreedWork.id })
        .from(agreedWork)
        .where(and(eq(agreedWork.jobId, row.id), eq(agreedWork.version, latest.version + 1)));
      if (!declined || newer) throw new Conflict("agreed-work-closed");
      const [open] = await tx
        .update(job)
        .set({ step: "checked_in" })
        .where(and(eq(job.id, row.id), eq(job.step, "checked_in")))
        .returning({ id: job.id });
      if (!open) throw new Conflict("job-closed");
      const proposed = await addVersion(tx, row.id, latest.version + 1, lines);
      await agree(tx, row, acting, proposed, "price_down");
    });
  });

  app.openapi(jobCancelRoute, async (c) => {
    const { reason } = c.req.valid("json");
    const found = await workAt(c, c.req.valid("param").id, "declined");
    if ("refused" in found) return found.refused;
    const { row, acting, latest } = found;

    return commitAndShow(c, row.id, async (tx) => {
      const declined = await lockVersion(tx, latest.id, "declined");
      const [newer] = await tx
        .select({ id: agreedWork.id })
        .from(agreedWork)
        .where(and(eq(agreedWork.jobId, row.id), eq(agreedWork.version, latest.version + 1)));
      if (!declined || newer) throw new Conflict("agreed-work-closed");
      const [cancelled] = await tx
        .update(job)
        .set({ step: "cancelled" })
        .where(and(eq(job.id, row.id), eq(job.step, "checked_in")))
        .returning();
      if (!cancelled) throw new Conflict("job-closed");
      await tx.delete(bayClaim).where(eq(bayClaim.jobId, row.id));
      await tx
        .insert(jobEvent)
        .values(timelineRow(row.id, acting, { kind: "step", data: { step: "cancelled", reason } }));
      await acting.record(
        {
          action: "job.cancel",
          targetType: "job",
          targetId: row.id,
          before: { step: "checked_in" },
          after: { step: "cancelled" },
          reason,
        },
        tx,
      );
      if (row.bookingId) await refundDeposit(tx, row, row.bookingId, acting);
    });
  });

  // a declined Agreed Work refunds the Deposit in full, whatever the Booking Terms say
  async function refundDeposit(tx: Writer, row: JobRow, bookingId: string, { actorId, record, now }: Acting) {
    const deposits = await tx
      .select()
      .from(payment)
      .where(and(eq(payment.bookingId, bookingId), eq(payment.kind, "deposit"), eq(payment.status, "succeeded")));
    if (deposits.length === 0) return;
    for (const deposit of deposits) {
      const [refund] = await tx
        .insert(payment)
        .values({
          jobId: row.id,
          companyId: deposit.companyId,
          branchId: deposit.branchId,
          kind: "refund",
          channel: deposit.channel,
          method: deposit.method,
          amountSen: deposit.amountSen,
          refundsPaymentId: deposit.id,
          status: "succeeded",
          recordedByLoginId: actorId,
          paidAt: now,
          sourceKey: `refund:${deposit.id}`,
        })
        .returning();
      await record(
        {
          action: "payment.refund",
          targetType: "payment",
          targetId: refund!.id,
          after: {
            kind: "refund",
            method: refund!.method,
            amountSen: refund!.amountSen,
            refundsPaymentId: deposit.id,
            jobId: row.id,
          },
          reason: "agreed_work_declined",
        },
        tx,
      );
    }
    await tx.update(booking).set({ depositOutcome: "refunded" }).where(eq(booking.id, bookingId));
  }

  app.openapi(jobExtendRoute, async (c) => {
    const { steps } = c.req.valid("json");
    const found = await jobFor(c, c.req.valid("param").id, "job.extend");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    if (row.step !== "in_progress") return problem(c, 409, "job-not-in-progress");
    const extending = { ...acting, auditFor: (s: { branchId: string; customerId: string }) => actorAudit(c, audit, s) };

    // a write that took the target Bay first fails the constraint; one more try sees it
    let extension: Extension | undefined;
    for (let attempt = 1; !extension; attempt++) {
      try {
        extension = await db.transaction((tx) => extendJob(tx, outbox, row.id, steps, extending));
      } catch (e) {
        if (e instanceof Conflict) return problem(c, 409, e.slug);
        if (!isExclusionViolation(e) && !isDeadlock(e)) throw e;
        if (attempt === 2) return problem(c, 409, "bay-time-clash");
      }
    }
    return c.json(extension, 200);
  });

  app.openapi(jobAssignRoute, async (c) => {
    const { detailerLoginId } = c.req.valid("json");
    const found = await jobFor(c, c.req.valid("param").id, "job.assignDetailer");
    if ("refused" in found) return found.refused;
    const { row, acting } = found;
    const notNow = refuseAtStep(c, row.step, { at: ["checked_in", "in_progress"] });
    if (notNow) return notNow;
    const latest = await latestVersion(db, row.id);
    if (latest?.status !== "agreed") return problem(c, 409, "agreed-work-not-agreed");
    const [detailer] = await db
      .select({ id: login.id })
      .from(login)
      .where(
        and(
          eq(login.id, detailerLoginId),
          eq(login.staffRole, "detailer"),
          eq(login.staffActive, true),
          eq(login.staffBranchId, row.branchId),
          isNull(login.disabledAt),
        ),
      );
    if (!detailer) return problem(c, 422, "not-a-detailer");

    return commitAndShow(c, row.id, async (tx) => {
      const [assigned] = await tx
        .update(job)
        .set({ assignedDetailerId: detailer.id, step: "in_progress" })
        .where(and(eq(job.id, row.id), eq(job.step, row.step)))
        .returning();
      if (!assigned) throw new Conflict("job-changed");
      await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "assign", data: { detailerLoginId } }));
      if (row.step === "checked_in") {
        await tx.insert(jobEvent).values(timelineRow(row.id, acting, { kind: "step", data: { step: "in_progress" } }));
      }
      await acting.record(
        {
          action: "job.assign",
          targetType: "job",
          targetId: row.id,
          before: { step: row.step, assignedDetailerId: row.assignedDetailerId },
          after: { step: "in_progress", assignedDetailerId: detailer.id },
        },
        tx,
      );
    });
  });
}
