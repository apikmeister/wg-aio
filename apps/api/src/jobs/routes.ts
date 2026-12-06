import type { OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import {
  agreedWorkEditRoute,
  agreedWorkRevertRoute,
  agreedWorkSendRoute,
  jobAssignRoute,
  jobCancelRoute,
} from "@wg/contract";
import type { AgreedWorkBody } from "@wg/contract";
import type { z } from "zod";
import type { AppEnv, Deps } from "../app.js";
import { can } from "../auth/permissions.js";
import type { Permission, Target } from "../auth/permissions.js";
import { bookingAudit } from "../bookings/audit.js";
import type { BookingAudit } from "../bookings/audit.js";
import { menuFor, pickServices } from "../bookings/menu.js";
import type { Config } from "../config.js";
import type { Db } from "../db/client.js";
import { agreedWork, bayClaim, booking, job, jobEvent, login, payment, photo } from "../db/schema/index.js";
import { problem } from "../http/problem.js";
import { addVersion, bookedLines, latestVersion, lockVersion, replaceLines, totalOf, wasSent } from "./agreed-work.js";
import type { WorkLine } from "./agreed-work.js";
import { sendAgreedWorkChanged } from "./messages.js";
import { adminJobView } from "./view.js";

type Ctx = Context<AppEnv>;
type Tx = Pick<Db, "select" | "insert" | "update" | "delete">;
type JobRow = typeof job.$inferSelect;
type Step = JobRow["step"];

// thrown inside a transaction when another request changed the Job first
class Moved extends Error {}

const STAGE: Partial<Record<Step, NonNullable<Target["jobStage"]>>> = {
  checked_in: "checkIn",
  in_progress: "inProgress",
  qc: "qc",
  ready: "ready",
  collected: "collected",
};

const event = (row: JobRow, byLoginId: string, at: Date) => ({ jobId: row.id, byLoginId, at });

export function jobRoutes(app: OpenAPIHono<AppEnv>, config: Config, deps: Deps) {
  const { db, clock, audit, outbox } = deps;

  async function jobFor(c: Ctx, id: string, permission: Permission) {
    const [row] = await db.select().from(job).where(eq(job.id, id));
    if (!row) return { refused: problem(c, 404, "not-found") };
    const actor = c.get("auth").actor;
    const stage = STAGE[row.step];
    const target = { branchId: row.branchId, customerId: row.customerId, ...(stage ? { jobStage: stage } : {}) };
    if (!actor || !can(actor, permission, target).ok) return { refused: problem(c, 403, "forbidden") };
    return { row, actor, record: bookingAudit(c, audit, row) };
  }

  // runs the change and answers with the Job as it now is
  async function settle(c: Ctx, id: string, change: (tx: Tx) => Promise<void>) {
    const moved = await db
      .transaction(change)
      .then(() => false)
      .catch((e: unknown) => {
        if (e instanceof Moved) return true;
        throw e;
      });
    if (moved) return problem(c, 409, "agreed-work-closed");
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
    const { id } = c.req.valid("param");
    const found = await jobFor(c, id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, actor } = found;
    if (row.step !== "checked_in") return problem(c, 409, "job-closed");
    const latest = await latestVersion(db, row.id);
    if (latest?.status !== "proposed") return problem(c, 409, "agreed-work-closed");
    const priced = await priceLines(row, c.req.valid("json").lines);
    if (!priced.lines) {
      return problem(c, 422, priced.slug, { errors: [{ path: "lines", message: priced.message }] });
    }
    const { lines } = priced;
    const now = await clock.now();

    return settle(c, row.id, async (tx) => {
      const open = await lockVersion(tx, latest.id, "proposed");
      if (!open) throw new Moved();
      // what the Customer was sent stays as it was; the edit becomes the next version
      let version = open.version;
      if (await wasSent(tx, row.id, open.version)) {
        await tx.update(agreedWork).set({ status: "superseded" }).where(eq(agreedWork.id, open.id));
        version = (await addVersion(tx, row.id, open.version + 1, lines)).version;
      } else {
        await replaceLines(tx, open.id, lines);
      }
      await tx.insert(jobEvent).values({
        ...event(row, actor.id, now),
        kind: "agreed_work",
        data: { action: "edit", version, totalSen: totalOf(lines) },
      });
    });
  });

  async function agree(
    tx: Tx,
    { row, actorId, record, now }: { row: JobRow; actorId: string; record: BookingAudit; now: Date },
    version: { id: string; version: number; totalSen: number },
    approval: "in_person" | "price_down",
  ) {
    await tx
      .update(agreedWork)
      .set({ status: "agreed", approval, decidedAt: now })
      .where(eq(agreedWork.id, version.id));
    await tx.insert(jobEvent).values({
      ...event(row, actorId, now),
      kind: "agreed_work",
      data: { action: "agree", version: version.version, approval },
    });
    await record(
      {
        action: "agreed_work.agree",
        targetType: "job",
        targetId: row.id,
        before: { version: version.version, status: "proposed" },
        after: { version: version.version, status: "agreed", approval, totalSen: version.totalSen },
      },
      tx,
    );
  }

  app.openapi(agreedWorkSendRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { mode } = c.req.valid("json");
    const found = await jobFor(c, id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, actor, record } = found;
    if (row.step !== "checked_in") return problem(c, 409, "job-closed");
    const latest = await latestVersion(db, row.id);
    if (latest?.status !== "proposed") return problem(c, 409, "agreed-work-closed");
    const [before] = await db
      .select({ id: photo.id })
      .from(photo)
      .where(and(eq(photo.ownerId, row.id), eq(photo.purpose, "job_before")))
      .limit(1);
    if (!before) return problem(c, 422, "before-photo-needed");
    const bookedTotalSen = totalOf(await bookedLines(db, row.bookingId));
    const now = await clock.now();
    const doing = { row, actorId: actor.id, record, now };

    return settle(c, row.id, async (tx) => {
      const open = await lockVersion(tx, latest.id, "proposed");
      if (!open) throw new Moved();
      const { version, totalSen } = open;
      await tx.insert(jobEvent).values({
        ...event(row, actor.id, now),
        kind: "agreed_work",
        data: { action: "sent", version, mode, totalSen },
      });
      await record(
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
        await agree(tx, doing, open, "price_down");
        if (totalSen < bookedTotalSen) await sendAgreedWorkChanged(tx, outbox, change);
      } else if (mode === "confirmed_in_person") {
        await agree(tx, doing, open, "in_person");
      } else {
        const link = `${config.origins.club}/jobs/${row.id}/agreed-work`;
        await sendAgreedWorkChanged(tx, outbox, { ...change, link });
      }
    });
  });

  app.openapi(agreedWorkRevertRoute, async (c) => {
    const { id } = c.req.valid("param");
    const found = await jobFor(c, id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, actor, record } = found;
    if (row.step !== "checked_in") return problem(c, 409, "job-closed");
    const latest = await latestVersion(db, row.id);
    if (latest?.status !== "declined") return problem(c, 409, "agreed-work-closed");
    const lines = await bookedLines(db, row.bookingId);
    const now = await clock.now();

    return settle(c, row.id, async (tx) => {
      const declined = await lockVersion(tx, latest.id, "declined");
      const [newer] = await tx
        .select({ id: agreedWork.id })
        .from(agreedWork)
        .where(and(eq(agreedWork.jobId, row.id), eq(agreedWork.version, latest.version + 1)));
      if (!declined || newer) throw new Moved();
      const proposed = await addVersion(tx, row.id, latest.version + 1, lines);
      await agree(tx, { row, actorId: actor.id, record, now }, proposed, "price_down");
    });
  });

  app.openapi(jobCancelRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { reason } = c.req.valid("json");
    const found = await jobFor(c, id, "checkin.perform");
    if ("refused" in found) return found.refused;
    const { row, actor, record } = found;
    if (row.step !== "checked_in") return problem(c, 409, "job-closed");
    const latest = await latestVersion(db, row.id);
    if (latest?.status !== "declined") return problem(c, 409, "agreed-work-closed");
    const now = await clock.now();

    return settle(c, row.id, async (tx) => {
      const [cancelled] = await tx
        .update(job)
        .set({ step: "cancelled" })
        .where(and(eq(job.id, row.id), eq(job.step, "checked_in")))
        .returning();
      // a revert racing this one may have agreed a newer version
      const still = await latestVersion(tx, row.id);
      if (!cancelled || still?.id !== latest.id || still.status !== "declined") throw new Moved();
      await tx.delete(bayClaim).where(eq(bayClaim.jobId, row.id));
      await tx
        .insert(jobEvent)
        .values({ ...event(row, actor.id, now), kind: "step", data: { step: "cancelled", reason } });
      await record(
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
      if (row.bookingId) await refundDeposit(tx, row, row.bookingId, { actorId: actor.id, record, now });
    });
  });

  // a declined Agreed Work refunds the Deposit in full, whatever the Booking Terms say
  async function refundDeposit(
    tx: Tx,
    row: JobRow,
    bookingId: string,
    { actorId, record, now }: { actorId: string; record: BookingAudit; now: Date },
  ) {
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

  app.openapi(jobAssignRoute, async (c) => {
    const { id } = c.req.valid("param");
    const { detailerLoginId } = c.req.valid("json");
    const found = await jobFor(c, id, "job.assignDetailer");
    if ("refused" in found) return found.refused;
    const { row, actor, record } = found;
    if (row.step !== "checked_in" && row.step !== "in_progress") return problem(c, 409, "job-closed");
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
    const now = await clock.now();

    return settle(c, row.id, async (tx) => {
      const [assigned] = await tx
        .update(job)
        .set({ assignedDetailerId: detailer.id, step: "in_progress" })
        .where(and(eq(job.id, row.id), eq(job.step, row.step)))
        .returning();
      if (!assigned) throw new Moved();
      await tx.insert(jobEvent).values({ ...event(row, actor.id, now), kind: "assign", data: { detailerLoginId } });
      if (row.step === "checked_in") {
        await tx.insert(jobEvent).values({ ...event(row, actor.id, now), kind: "step", data: { step: "in_progress" } });
      }
      await record(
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
